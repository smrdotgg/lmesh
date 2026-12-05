/**
 * The side panel: the origin, then one row per target Region, fastest first, each with this
 * wave's live round trip and the pair's measured distribution as a histogram, p50 and p99 marked.
 */
import type { Frame, Rect } from "tui";
import { type Dist, type Metric, type Pair, pairOf, tailOf } from "../data.ts";
import { distanceKm, fiberFloorMs, type Region, REGIONS } from "../regions.ts";
import { ACCENT, BG, dim, FAINT, INK, latencyColor, mix, MUTED, TAIL, WHITE } from "../render/color.ts";
import { Raster } from "../render/raster.ts";
import type { Ping, Sim } from "../sim.ts";
import { fit, ms, put } from "./text.ts";

const BARS = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

export const METRIC_LABEL: Record<Metric, string> = {
  tcp_rtt: "TCP handshake",
  tls_rtt: "TLS handshake",
};

export interface Row {
  region: Region;
  pair: Pair;
  dist: Dist;
  ping: Ping | null;
}

/** The origin's targets, fastest first. */
export function rowsOf(sim: Sim): Row[] {
  const mesh = sim.mesh;
  if (!mesh) return [];
  const rows: Row[] = [];
  for (const region of REGIONS) {
    const pair = pairOf(mesh, sim.origin.code, region.code);
    const dist = pair?.[sim.metric];
    if (!pair || !dist) continue;
    const ping =
      sim.wave && sim.wave.origin === sim.origin && (sim.phase === "flight" || sim.phase === "hold")
        ? (sim.wave.pings.find((candidate) => candidate.to === region) ?? null)
        : null;
    rows.push({ region, pair, dist, ping });
  }
  return rows.sort((a, b) => a.dist.p50 - b.dist.p50);
}

/**
 * Each cell's share of a distribution across [lo, hi): the histogram's bins spread over the
 * cells they overlap, so a bin wider than a cell fills each evenly.
 */
export function density(dist: Dist, lo: number, hi: number, cells: number): number[] {
  const out = new Array<number>(cells).fill(0);
  const span = hi - lo;
  if (span <= 0 || cells <= 0) return out;
  for (const bin of dist.bins) {
    const width = bin.hi - bin.lo;
    if (width <= 0) continue;
    const first = Math.max(0, Math.floor(((bin.lo - lo) / span) * cells));
    const last = Math.min(cells - 1, Math.floor(((bin.hi - lo) / span) * cells));
    for (let cell = first; cell <= last; cell++) {
      const cellLo = lo + (span * cell) / cells;
      const cellHi = lo + (span * (cell + 1)) / cells;
      const overlap = Math.min(cellHi, bin.hi) - Math.max(cellLo, bin.lo);
      if (overlap > 0) out[cell] = out[cell]! + (bin.count * overlap) / width;
    }
  }
  return out;
}

/** The value range a pair's histogram is drawn over: its observed min to max, padded. */
export function domainOf(dist: Dist): [number, number] {
  const lo = Math.min(dist.min, dist.bins[0]?.lo ?? dist.min);
  const hi = Math.max(dist.max, dist.bins.at(-1)?.hi ?? dist.max);
  const pad = (hi - lo) * 0.04 || Math.max(0.05, lo * 0.02);
  return [Math.max(0, lo - pad), hi + pad];
}

/** The color of a histogram cell centered at `value`: the body, the p50–p99 shoulder, the tail. */
function bandColor(dist: Dist, value: number): number {
  const base = latencyColor(dist.p50);
  const p99 = tailOf(dist).value;
  if (value <= dist.p50) return base;
  if (value <= p99) return mix(base, WHITE, 0.25);
  return TAIL;
}

export class PanelView {
  private detail = new Raster();

  draw(frame: Frame, rect: Rect, sim: Sim, focus: string | null) {
    const x = rect.x + 1;
    const width = rect.columns - 2;
    let y = rect.y;
    const bottom = rect.y + rect.rows;
    const origin = sim.origin;
    const rows = rowsOf(sim);
    if (width < 20) return;

    // The origin.
    put(frame, x, y, "FROM", MUTED);
    put(frame, x + width - 11, y, fit("◂ ▸ origin", 11, "right"), dim(MUTED, 0.7));
    y++;
    const name = `◉ ${origin.city.toUpperCase()}`;
    put(frame, x, y, name, mix(ACCENT, WHITE, 0.35), BG, { bold: true });
    put(frame, x + width - origin.code.length, y, origin.code, INK);
    y++;
    const local = rows.find((row) => row.region === origin);
    const runs = local?.pair.runs ?? rows[0]?.pair.runs ?? 0;
    const instance = local?.pair.instanceType ?? rows[0]?.pair.instanceType ?? "";
    put(frame, x, y, fit(`${METRIC_LABEL[sim.metric]} RTT · ${instance} · ${runs} runs`, width), MUTED);
    y += 2;

    // Column heads.
    put(frame, x, y, fit("TO", width - 22), dim(MUTED, 0.8));
    put(frame, x + width - 22, y, fit("distribution  p50/p99", 22, "right"), dim(MUTED, 0.8));
    y++;
    put(frame, x, y, "─".repeat(width), FAINT);
    y++;

    const rowHeight = bottom - y >= rows.length * 3 + 10 ? 3 : bottom - y >= rows.length * 3 ? 3 : 2;
    const histRows = rowHeight - 1;
    for (const row of rows) {
      if (y + rowHeight > bottom) break;
      this.drawRow(frame, x, y, width, row, histRows, sim, focus === row.region.code);
      y += rowHeight;
    }

    // The focused pair, up close.
    const room = bottom - y - 1;
    if (room >= 9) {
      const target = rows.find((row) => row.region.code === focus) ?? widestTail(rows);
      if (target) this.drawDetail(frame, { x, y: y + 1, columns: width, rows: Math.min(room, 14) }, target, sim);
    }
  }

  private drawRow(frame: Frame, x: number, y: number, width: number, row: Row, histRows: number, sim: Sim, focused: boolean) {
    const { region, dist, ping } = row;
    const isLocal = region === sim.origin;
    const color = latencyColor(dist.p50);
    const rowBg = focused ? mix(BG, ACCENT, 0.08) : BG;
    if (focused) {
      for (let r = 0; r < histRows + 1; r++) put(frame, x - 1, y + r, " ".repeat(width + 2), INK, rowBg);
    }

    // Name line, with this wave's ping on the right.
    const mark = focused ? "▶" : isLocal ? "↺" : "●";
    put(frame, x, y, mark, isLocal ? MUTED : color, rowBg);
    let cx = put(frame, x + 2, y, region.city, ping?.landed ? WHITE : INK, rowBg, { bold: !!ping?.landed });
    put(frame, cx + 1, y, isLocal ? `${region.code} · in-region` : region.code, dim(MUTED, 0.8), rowBg);
    const status = statusOf(ping, sim);
    if (status) put(frame, x + width - [...status.text].length, y, status.text, status.color, rowBg, { bold: status.bold });

    // The distribution: bars over the pair's own range, colored body / shoulder / tail.
    const labelWidth = 10;
    const histWidth = Math.max(8, width - labelWidth - 3);
    const [lo, hi] = domainOf(dist);
    const values = density(dist, lo, hi, histWidth);
    const peak = Math.max(...values, 1e-9);
    const levels = histRows * 8;
    const flash = landedFlash(sim, region);
    const flashCell = flash ? Math.floor(((flash.rtt - lo) / (hi - lo)) * histWidth) : -1;
    for (let cell = 0; cell < histWidth; cell++) {
      const raw = values[cell]!;
      // Every non-empty cell shows at least a sliver: the tail is the point.
      let level = raw > 0 ? Math.max(1, Math.round((raw / peak) * levels)) : 0;
      const center = lo + ((cell + 0.5) / histWidth) * (hi - lo);
      let fg = bandColor(dist, center);
      if (cell === flashCell && flash) {
        fg = mix(fg, WHITE, 1 - flash.age);
        level = Math.max(level, Math.round(levels * 0.5 * (1 - flash.age)) || level);
      }
      for (let r = 0; r < histRows; r++) {
        const fromBottom = histRows - 1 - r;
        const here = Math.max(0, Math.min(8, level - fromBottom * 8));
        const char = here > 0 ? BARS[here]! : fromBottom === 0 ? "·" : " ";
        put(frame, x + 2 + cell, y + 1 + r, char, here > 0 ? fg : dim(FAINT, 0.7), rowBg);
      }
    }

    // p50 / p99 to the right of the bars.
    const tail = tailOf(dist);
    const lx = x + width - labelWidth;
    put(frame, lx, y + 1, fit(`p50 ${ms(dist.p50)}`, labelWidth, "right"), color, rowBg);
    const tailLabel = `${tail.exact ? "p99" : "max"} ${ms(tail.value)}`;
    if (histRows > 1) put(frame, lx, y + 2, fit(tailLabel, labelWidth, "right"), mix(color, TAIL, 0.6), rowBg);
    else put(frame, x + 2 + histWidth + 1, y + 1, "", MUTED, rowBg);
  }

  private drawDetail(frame: Frame, rect: Rect, row: Row, sim: Sim) {
    const { x, columns: width } = rect;
    let y = rect.y;
    const { dist, pair, region } = row;
    const color = latencyColor(dist.p50);
    put(frame, x, y, "─".repeat(width), FAINT);
    y++;
    const title = `${sim.origin.city} → ${region.city}`;
    put(frame, x, y, title, INK, BG, { bold: true });
    put(frame, x + width - 14, y, fit(`${dist.count} probes`, 14, "right"), MUTED);
    y++;

    const chartRows = Math.max(3, Math.min(6, rect.rows - 6));
    const raster = this.detail;
    raster.resize(width, chartRows);
    const [lo, hi] = domainOf(dist);
    const values = density(dist, lo, hi, raster.width);
    const peak = Math.max(...values, 1e-9);
    const toX = (v: number) => ((v - lo) / (hi - lo)) * raster.width;
    for (let px = 0; px < raster.width; px++) {
      const value = values[px]!;
      if (value <= 0) continue;
      const h = Math.max(1, Math.round((value / peak) * (raster.height - 1)));
      const center = lo + ((px + 0.5) / raster.width) * (hi - lo);
      const fg = bandColor(dist, center);
      for (let py = raster.height - h; py < raster.height; py++) raster.plot(px, py, fg, 2);
    }
    // p50 and p99 rules.
    const tail = tailOf(dist);
    for (const [value, ruleColor] of [
      [dist.p50, WHITE],
      [tail.value, TAIL],
    ] as const) {
      const px = Math.min(raster.width - 1, Math.floor(toX(value)));
      for (let py = 0; py < raster.height; py += 2) raster.plot(px, py, ruleColor, 3);
    }
    // This session's pings, as ticks along the floor.
    for (const rtt of sim.landed.get(`${sim.origin.code}>${region.code}`) ?? []) {
      raster.plot(toX(rtt), raster.height - 1, WHITE, 4);
    }
    raster.draw(frame, { x, y, columns: width, rows: chartRows });
    y += chartRows;

    // Axis: min, p50, p99, max, placed under where they fall.
    const marks: { value: number; text: string; color: number }[] = [
      { value: dist.min, text: ms(dist.min), color: MUTED },
      { value: dist.p50, text: `p50 ${ms(dist.p50)}`, color: WHITE },
      { value: tail.value, text: `${tail.exact ? "p99" : "max"} ${ms(tail.value)}`, color: TAIL },
    ];
    let free = x;
    for (const mark of marks) {
      const at = Math.round(x + toX(mark.value) / 2 - [...mark.text].length / 2);
      const cx = Math.max(free, Math.min(x + width - [...mark.text].length, at));
      if (cx + [...mark.text].length > x + width) continue;
      free = put(frame, cx, y, mark.text, mark.color) + 1;
    }
    y++;
    if (y < rect.y + rect.rows) {
      const floor = fiberFloorMs(sim.origin, region);
      const km = Math.round(distanceKm(sim.origin, region)).toLocaleString("en-US");
      const line = `fiber floor ${ms(floor)}ms (${km} km) · p50 is ${(dist.p50 / floor).toFixed(1)}×`;
      put(frame, x, y, fit(line, width), mix(MUTED, ACCENT, 0.35));
      y++;
    }
    if (y < rect.y + rect.rows) {
      const spread = tail.value - dist.p50;
      const line = `tail +${ms(spread)}ms over p50 (${((spread / dist.p50) * 100).toFixed(1)}%)`;
      put(frame, x, y, fit(line, width), mix(MUTED, TAIL, 0.35));
      y++;
    }
    // Each run's median, oldest first.
    if (y < rect.y + rect.rows && pair.history.length > 1) {
      const label = "p50 by run ";
      put(frame, x, y, label, MUTED);
      const points = pair.history.map((point) => point.p50);
      // At least ±5% of the mean, so bin-sized wobbles stay small.
      const mean = points.reduce((sum, v) => sum + v, 0) / points.length;
      const min = Math.min(...points, mean * 0.95);
      const max = Math.max(...points, mean * 1.05);
      const room = Math.min(points.length, width - label.length - 16);
      const shown = points.slice(-room);
      let cx = x + label.length;
      for (const value of shown) {
        const level = max > min ? Math.round(((value - min) / (max - min)) * 7) + 1 : 4;
        cx = put(frame, cx, y, BARS[level]!, color);
      }
      const first = pair.history[pair.history.length - shown.length]!.at.slice(5, 10);
      const last = pair.history.at(-1)!.at.slice(5, 10);
      put(frame, cx + 1, y, fit(`${first}→${last}`, x + width - cx - 1, "right"), dim(MUTED, 0.8));
    }
  }
}

function statusOf(ping: Ping | null, sim: Sim): { text: string; color: number; bold?: boolean } | null {
  if (!ping || !sim.wave) return null;
  const elapsed = sim.wave.elapsed;
  if (ping.landed) return { text: `✓ ${ms(ping.rtt)} ms`, color: latencyColor(ping.rtt), bold: true };
  const arrow = ping.arrived ? "←" : "→";
  return { text: `${arrow} ${ms(elapsed)} ms`, color: dim(INK, 0.55) };
}

function landedFlash(sim: Sim, region: Region): { rtt: number; age: number } | null {
  for (let i = sim.effects.length - 1; i >= 0; i--) {
    const effect = sim.effects[i]!;
    if (effect.kind === "land" && effect.to === region && effect.rtt != null) {
      const age = (sim.now - effect.at) / 1400;
      return age <= 1 ? { rtt: effect.rtt, age } : null;
    }
  }
  return null;
}

/** The pair whose p99 sits furthest past its p50, relative to it: the one worth a closer look. */
export function widestTail(rows: Row[]): Row | undefined {
  let best: Row | undefined;
  let bestSpread = -1;
  for (const row of rows) {
    if (row.ping?.local || row.dist.p50 < 5) continue;
    const spread = (tailOf(row.dist).value - row.dist.p50) / row.dist.p50;
    if (spread > bestSpread) {
      best = row;
      bestSpread = spread;
    }
  }
  return best;
}
