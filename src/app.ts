/** `ledgermath mesh`: the app, its keys, and getting the data. */
import { type Frame, type Key, paint } from "tui";
import { fetchMesh, loadSnapshot, type Mesh, type Metric, readCache, writeCache } from "./data.ts";
import { REGIONS } from "./regions.ts";
import { ACCENT, BG, dim, FAINT, hex, INK, latencyColor, mix, MUTED, WHITE } from "./render/color.ts";
import { Sim } from "./sim.ts";
import { WorldMap } from "./geo/map.ts";
import { MapView } from "./view/map-view.ts";
import { METRIC_LABEL, PanelView, rowsOf } from "./view/panel.ts";
import { TimelineView } from "./view/timeline.ts";
import { fit, put } from "./view/text.ts";

export interface Options {
  origin?: string;
  slowmo: number;
  metric: Metric;
  autoplay: boolean;
  offline: boolean;
  refresh: boolean;
  fps: number;
  clock: boolean;
}

export const DEFAULTS: Options = {
  slowmo: 10,
  metric: "tcp_rtt",
  autoplay: true,
  offline: false,
  refresh: false,
  fps: 30,
  clock: true,
};

interface LoadState {
  done: number;
  total: number;
  label: string;
}

/** Gets the mesh: the cache if it's fresh, else LedgerMath's API, else the bundled snapshot. */
export async function loadMesh(options: Options, progress: (state: LoadState) => void): Promise<Mesh> {
  if (options.offline) return loadSnapshot();
  if (!options.refresh) {
    const cached = await readCache();
    if (cached) return cached;
  }
  try {
    const mesh = await fetchMesh((done, total, label) => progress({ done, total, label }));
    await writeCache(mesh);
    return mesh;
  } catch {
    return (await readCache(Infinity)) ?? (await loadSnapshot());
  }
}

/** The mesh's view and keys, for `runApp` (or `createTestApp`). `quit` ends the app. */
export function createMesh(options: Options, quit: () => void) {
  const sim = new Sim({
    slowmo: options.slowmo,
    autoplay: options.autoplay,
    metric: options.metric,
    origin: options.origin,
    colorOf: latencyColor,
  });
  const mapView = new MapView();
  const panel = new PanelView();
  const timeline = new TimelineView();
  const state = { focus: null as string | null, load: { done: 0, total: 0, label: "" } as LoadState };

  function view(frame: Frame) {
    sim.update(frame.delta);
    const { columns: W, rows: H } = frame.rect;
    paint(frame, frame.rect, { bg: hex(BG) });
    if (W < 60 || H < 18) {
      put(frame, 1, 1, "ledgermath mesh needs at least 60×18 cells", INK);
      put(frame, 1, 2, `this terminal is ${W}×${H}`, MUTED);
      return;
    }

    const panelWidth = W >= 104 ? Math.max(42, Math.min(54, Math.round(W * 0.32))) : 0;
    const area = { x: 1, y: 2, columns: W - panelWidth - 2, rows: H - 4 };
    // The world is wider than tall: when it leaves room below, the race timeline takes it.
    const mapRows = WorldMap.rowsFor(area.columns, area.rows);
    const spare = area.rows - mapRows;
    const withTimeline = spare >= 6;
    const timelineRows = Math.min(spare - 1, 6);
    // Map and timeline sit together, centered in what's left.
    const top = withTimeline ? area.y + Math.max(0, Math.floor((spare - 1 - timelineRows) / 2)) : area.y;
    const mapRect = withTimeline ? { ...area, y: top, rows: mapRows } : area;
    drawHeader(frame, W);
    mapView.draw(frame, mapRect, sim, { focus: state.focus, clock: options.clock && !withTimeline, top: withTimeline });
    if (withTimeline) {
      timeline.draw(frame, { x: area.x, y: top + mapRows + 1, columns: area.columns, rows: timelineRows }, sim, options.clock);
    }
    if (panelWidth) {
      panel.draw(frame, { x: W - panelWidth, y: 2, columns: panelWidth - 1, rows: H - 4 }, sim, state.focus);
    } else {
      drawTicker(frame, H - 2, W);
    }
    if (sim.phase === "loading") drawLoading(frame, mapRect);
    drawFooter(frame, W, H);
  }

  function drawHeader(frame: Frame, W: number) {
    let x = put(frame, 1, 0, "◆ ", ACCENT);
    x = put(frame, x, 0, "LEDGERMATH", WHITE, BG, { bold: true });
    x = put(frame, x, 0, " MESH", ACCENT, BG, { bold: true });
    put(frame, x + 3, 0, fit("AWS inter-region round trips, measured on real EC2 boxes", Math.max(0, W - x - 44)), MUTED);
    const speed = sim.slowmo === 1 ? "real time" : `${sim.slowmo}× slow-mo`;
    const right = `${METRIC_LABEL[sim.metric]} · ${speed}${sim.paused ? " · paused" : ""}`;
    put(frame, W - right.length - 1, 0, right, sim.paused ? mix(ACCENT, WHITE, 0.3) : INK);
    put(frame, 1, 1, "─".repeat(W - 2), dim(FAINT, 0.6));
  }

  function drawFooter(frame: Frame, W: number, H: number) {
    const y = H - 1;
    const keys: [string, string][] = [
      ["←→", "origin"],
      ["↑↓", "focus"],
      ["space", "pause"],
      ["+-", "speed"],
      ["t", sim.metric === "tcp_rtt" ? "tls" : "tcp"],
      ["a", sim.autoplay ? "autoplay on" : "autoplay off"],
      ["q", "quit"],
    ];
    let x = 1;
    for (const [key, label] of keys) {
      if (x + key.length + label.length + 3 > W - 2) break;
      x = put(frame, x, y, key, INK);
      x = put(frame, x + 1, y, label, MUTED) + 2;
    }
    const mesh = sim.mesh;
    if (!mesh) return;
    const source =
      mesh.source === "live" ? "● live" : mesh.source === "cache" ? `● cached ${ago(mesh.fetchedAt)}` : "○ offline snapshot";
    const span = `${mesh.oldestRunAt.slice(5, 10)}→${mesh.newestRunAt.slice(5, 10)}`;
    const right = `ledgermath.com · net_region_mesh · ${mesh.pairs.length} pairs · runs ${span} · ${source}`;
    if (x + right.length < W - 1) {
      put(frame, W - right.length - 1, y, right, dim(MUTED, 0.9));
      const at = W - source.length - 1;
      put(frame, at, y, source, mesh.source === "snapshot" ? MUTED : latencyColor(10));
    }
  }

  function drawTicker(frame: Frame, y: number, W: number) {
    let x = 1;
    for (const row of rowsOf(sim)) {
      if (row.region === sim.origin) continue;
      const value = row.ping?.landed ? row.ping.rtt : row.dist.p50;
      const text = `${row.region.city} ${value.toFixed(0)}ms`;
      if (x + text.length + 2 > W) break;
      x = put(frame, x, y, text, row.ping?.landed ? latencyColor(value) : MUTED) + 2;
    }
  }

  function drawLoading(frame: Frame, rect: { x: number; y: number; columns: number; rows: number }) {
    const { done, total, label } = state.load;
    const cy = rect.y + Math.floor(rect.rows / 2) - 1;
    const width = Math.min(44, rect.columns - 4);
    const x = rect.x + Math.floor((rect.columns - width) / 2);
    const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"[Math.floor(frame.time / 80) % 10]!;
    put(frame, x, cy, fit(`${spinner} probing api.ledgermath.com`, width), INK);
    const filled = total ? Math.round((done / total) * width) : Math.floor(frame.time / 60) % width;
    for (let i = 0; i < width; i++) {
      const on = total ? i < filled : Math.abs(i - filled) < 4;
      put(frame, x + i, cy + 1, on ? "━" : "─", on ? latencyColor((i / width) * 240) : FAINT);
    }
    put(frame, x, cy + 2, fit(total ? `${done}/${total} region pairs · ${label}` : "reading the series list…", width), MUTED);
  }

  function keys(key: Key): boolean {
    const char = key.name === "char" ? key.text : "";
    if (char === "q" || (key.name === "escape" && !state.focus)) {
      quit();
      return true;
    }
    if (key.name === "escape") {
      state.focus = null;
      return true;
    }
    if (key.name === "left" || char === "h") {
      sim.autoplay = false;
      sim.step(-1);
      state.focus = null;
      return true;
    }
    if (key.name === "right" || char === "l") {
      sim.autoplay = false;
      sim.step(1);
      state.focus = null;
      return true;
    }
    if (char >= "1" && char <= String(REGIONS.length)) {
      sim.autoplay = false;
      sim.selectOrigin(Number(char) - 1);
      state.focus = null;
      return true;
    }
    if (key.name === "up" || key.name === "down" || char === "j" || char === "k") {
      const rows = rowsOf(sim).filter((row) => row.region !== sim.origin);
      if (!rows.length) return true;
      const at = rows.findIndex((row) => row.region.code === state.focus);
      const by = key.name === "up" || char === "k" ? -1 : 1;
      const next = at < 0 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length;
      state.focus = rows[next]!.region.code;
      return true;
    }
    if (char === " ") {
      sim.paused = !sim.paused;
      return true;
    }
    if (char === "+" || char === "=") {
      sim.nudgeSlowmo(-1);
      return true;
    }
    if (char === "-" || char === "_") {
      sim.nudgeSlowmo(1);
      return true;
    }
    if (char === "t") {
      sim.setMetric(sim.metric === "tcp_rtt" ? "tls_rtt" : "tcp_rtt");
      return true;
    }
    if (char === "a") {
      sim.autoplay = !sim.autoplay;
      return true;
    }
    if (char === "r" || key.name === "enter") {
      sim.fire();
      return true;
    }
    return false;
  }

  return {
    view,
    keys,
    sim,
    state,
    start: async () => {
      const mesh = await loadMesh(options, (load) => {
        state.load = load;
      });
      sim.load(mesh);
    },
  };
}

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

