/** The world map: land, the arcs from the origin, the pings flying along them, and the labels. */
import type { Frame, Rect } from "tui";
import { WorldMap } from "../geo/map.ts";
import { type Region, REGIONS } from "../regions.ts";
import {
  ACCENT,
  BG,
  COAST,
  dim,
  GRID,
  INK,
  LAND,
  latencyColor,
  mix,
  MUTED,
  WHITE,
} from "../render/color.ts";
import { Raster } from "../render/raster.ts";
import { INTRO_MS, type Ping, pingPosition, type Sim } from "../sim.ts";
import { bigText, bigWidth, ms, putOver } from "./text.ts";

// Layer priorities: what wins a braille cell's color.
const P_GRID = 1;
const P_LAND = 2;
const P_COAST = 3;
const P_ARC = 4;
const P_ARC_LIT = 5;
const P_TRAIL = 6;
const P_HEAD = 8;
const P_MARKER = 9;
const P_RING = 10;
const P_CLOCK = 11;

interface Point {
  x: number;
  y: number;
}

export interface MapViewOptions {
  /** The Region picked in the panel, whose arc is drawn brighter. */
  focus: string | null;
  /** Draws the sim clock in big digits in the map's corner. */
  clock: boolean;
  /** Puts the map at the top of its rect instead of the middle. */
  top?: boolean;
}

export class MapView {
  readonly map = new WorldMap();
  readonly raster = new Raster();
  private ox = 0;
  private oy = 0;
  private center = 0;

  /** A lon/lat's pixel in the raster, wrapped onto the map. */
  private px(lon: number, lat: number): Point {
    const p = this.map.project(lon, lat, this.center);
    return { x: this.ox + this.map.wrap(p.x), y: this.oy + p.y };
  }

  draw(frame: Frame, rect: Rect, sim: Sim, options: MapViewOptions) {
    const raster = this.raster;
    raster.resize(rect.columns, rect.rows);
    this.map.fit(raster.width, raster.height);
    this.ox = Math.floor((raster.width - this.map.width) / 2);
    this.oy = options.top ? 0 : Math.floor((raster.height - this.map.height) / 2);
    this.center = sim.centerLon;

    const reveal = sim.phase === "loading" ? 0 : sim.phase === "intro" ? Math.min(1, sim.phaseElapsed / (INTRO_MS * 0.7)) : 1;
    this.drawGraticule(reveal);
    this.drawLand(reveal);

    const wave = sim.phase === "flight" || sim.phase === "hold" ? sim.wave : null;
    if (wave) {
      const arcs = wave.pings.map((ping) => (ping.local ? [] : this.arcOf(ping, wave.origin)));
      wave.pings.forEach((ping, i) => {
        if (ping.local) return;
        const focused = options.focus === ping.to.code;
        this.drawArc(arcs[i]!, ping, wave.elapsed, focused, options.focus != null && !focused);
      });
      wave.pings.forEach((ping, i) => {
        if (!ping.local) this.drawPulse(arcs[i]!, ping, wave.elapsed);
      });
    }
    this.drawMarkers(sim, reveal);
    this.drawEffects(sim);
    if (options.clock && wave) this.drawClock(sim);

    raster.draw(frame, rect);
    if (reveal > 0.6) this.drawLabels(frame, rect, sim);
  }

  private drawGraticule(reveal: number) {
    const { map, raster } = this;
    const color = dim(GRID, 0.4 + 0.6 * reveal, BG);
    for (let lon = -180; lon < 180; lon += 30) {
      const x = this.px(lon, 0).x;
      for (let y = this.oy; y < this.oy + map.height; y += 3) raster.plot(x, y, color, P_GRID);
    }
    for (const lat of [-30, 0, 30, 60]) {
      const y = this.px(0, lat).y;
      for (let x = this.ox; x < this.ox + map.width; x += 3) raster.plot(x, y, color, P_GRID);
    }
  }

  private drawLand(reveal: number) {
    const { map, raster } = this;
    const edge = reveal * (map.width + 24) - 12;
    for (let my = 0; my < map.height; my++) {
      const rowAt = my * map.width;
      for (let mx = 0; mx < map.width; mx++) {
        if (mx > edge) break;
        const column = map.maskColumn(mx, this.center);
        const value = map.mask[rowAt + column]!;
        if (!value) continue;
        // Halftone the interior on the mask's own grid, so the dots travel with the map.
        const coast = value === 2;
        if (!coast && ((column & 1) !== 0 || (my & 1) !== 0)) continue;
        let color = coast ? COAST : LAND;
        // The reveal's leading edge burns bright.
        const behind = edge - mx;
        if (behind < 10) color = mix(color, ACCENT, 1 - behind / 10);
        raster.plot(this.ox + mx, this.oy + my, color, coast ? P_COAST : P_LAND);
      }
    }
  }

  /**
   * A ping's arc in pixels: a quadratic curve from the origin to the target that bows away from
   * the chord, upward, by a share of its length, so every arc stays on the map. Points come at
   * even arc length, so `f` along the list is `f` of the distance.
   */
  private arcOf(ping: Ping, origin: Region): Point[] {
    const a = this.px(origin.lon, origin.lat);
    const b = this.px(ping.to.lon, ping.to.lat);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    let nx = -dy / length;
    let ny = dx / length;
    if (ny > 0 || (ny === 0 && nx > 0)) {
      nx = -nx;
      ny = -ny;
    }
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let lift = Math.min(length * 0.32, this.map.height * 0.42);
    // Keep the peak below the top of the map.
    const peakY = mid.y + ny * lift;
    const top = this.oy + 2;
    if (peakY < top && ny < 0) lift = Math.max(0, (mid.y - top) / -ny);
    const c = { x: mid.x + nx * lift * 2, y: mid.y + ny * lift * 2 };

    const samples = 96;
    const raw: Point[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const u = 1 - t;
      raw.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y });
    }
    const cumulative = [0];
    for (let i = 1; i < raw.length; i++) {
      cumulative.push(cumulative[i - 1]! + Math.hypot(raw[i]!.x - raw[i - 1]!.x, raw[i]!.y - raw[i - 1]!.y));
    }
    const total = cumulative.at(-1)! || 1;
    const out: Point[] = [];
    let j = 0;
    for (let i = 0; i <= samples; i++) {
      const want = (total * i) / samples;
      while (j < samples - 1 && cumulative[j + 1]! < want) j++;
      const span = cumulative[j + 1]! - cumulative[j]! || 1;
      const t = Math.min(1, Math.max(0, (want - cumulative[j]!) / span));
      out.push({ x: raw[j]!.x + (raw[j + 1]!.x - raw[j]!.x) * t, y: raw[j]!.y + (raw[j + 1]!.y - raw[j]!.y) * t });
    }
    return out;
  }

  /** The pixel `f` of the way along an arc. */
  private pointAt(arc: Point[], f: number): Point {
    const n = arc.length - 1;
    const at = Math.max(0, Math.min(n, f * n));
    const i = Math.min(n - 1, Math.floor(at));
    const t = at - i;
    const a = arc[i]!;
    const b = arc[i + 1]!;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  /** Visits points from `from` to `to` along an arc about `spacing` pixels apart. */
  private walk(arc: Point[], from: number, to: number, spacing: number, visit: (p: Point, t: number) => void) {
    const start = Math.max(0, Math.min(1, from));
    const end = Math.max(0, Math.min(1, to));
    if (end <= start) return;
    let total = 0;
    for (let i = 1; i < arc.length; i++) total += Math.hypot(arc[i]!.x - arc[i - 1]!.x, arc[i]!.y - arc[i - 1]!.y);
    const count = Math.max(1, Math.round((total * (end - start)) / spacing));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      visit(this.pointAt(arc, start + (end - start) * t), t);
    }
  }

  private drawArc(arc: Point[], ping: Ping, elapsed: number, focused: boolean, muted: boolean) {
    const color = latencyColor(ping.dist.p50);
    const { f, leg } = pingPosition(ping, elapsed);
    const lit = leg === "out" ? f : 1;
    const base = muted ? 0.1 : focused ? 0.45 : 0.22;
    const bright = muted ? 0.2 : focused ? 0.95 : ping.landed ? 0.62 : 0.5;
    this.walk(arc, 0, 1, 2, (p) => this.raster.plot(p.x, p.y, dim(color, base), P_ARC));
    if (lit > 0) {
      this.walk(arc, 0, lit, focused ? 1 : 2, (p) => this.raster.plot(p.x, p.y, dim(color, bright), P_ARC_LIT));
    }
  }

  private drawPulse(arc: Point[], ping: Ping, elapsed: number) {
    const { f, leg } = pingPosition(ping, elapsed);
    if (leg === "done") return;
    const color = latencyColor(ping.rtt);
    const trail = 0.24;
    // The trail runs behind the head: toward the origin going out, toward the target coming back.
    const from = leg === "out" ? f - trail : f;
    const to = leg === "out" ? f : f + trail;
    this.walk(arc, from, to, 1, (p, t) => {
      const k = leg === "out" ? t : 1 - t;
      this.raster.plot(p.x, p.y, dim(color, 0.1 + 0.9 * k ** 1.5), P_TRAIL);
    });
    const head = this.pointAt(arc, f);
    this.raster.disk(head.x, head.y, leg === "out" ? 1.4 : 1.05, mix(color, WHITE, 0.6), P_HEAD);
    this.raster.bloom(head.x, head.y, color, leg === "out" ? 0.16 : 0.1, 1.8);
  }

  private drawMarkers(sim: Sim, reveal: number) {
    const raster = this.raster;
    const wave = sim.phase === "flight" || sim.phase === "hold" ? sim.wave : null;
    for (const region of REGIONS) {
      const p = this.px(region.lon, region.lat);
      if (region === sim.origin) {
        const pulse = 0.5 + 0.5 * Math.sin(sim.now / 260);
        raster.disk(p.x, p.y, 1.8, mix(ACCENT, WHITE, 0.4 + 0.3 * pulse), P_MARKER);
        raster.bloom(p.x, p.y, ACCENT, (0.08 + 0.06 * pulse) * reveal, 2.2);
        // Idle sonar.
        const t = (sim.now % 1500) / 1500;
        raster.ring(p.x, p.y, 2 + t * 8, dim(ACCENT, 0.5 * (1 - t)), P_RING - 1, 0);
        continue;
      }
      const ping = wave?.pings.find((candidate) => candidate.to === region);
      if (ping?.arrived) {
        const color = latencyColor(ping.rtt);
        raster.disk(p.x, p.y, 1.4, mix(color, WHITE, 0.35), P_MARKER);
        raster.bloom(p.x, p.y, color, 0.08, 1.5);
      } else {
        const color = ping ? latencyColor(ping.dist.p50) : MUTED;
        raster.disk(p.x, p.y, 1.1, dim(color, 0.55 * reveal), P_MARKER);
      }
    }
  }

  private drawEffects(sim: Sim) {
    const raster = this.raster;
    for (const effect of sim.effects) {
      const age = sim.now - effect.at;
      const p = this.px(effect.region.lon, effect.region.lat);
      if (effect.kind === "fire") {
        for (const [delay, reach] of [
          [0, 22],
          [140, 14],
        ] as const) {
          const t = (age - delay) / 1000;
          if (t < 0 || t > 1) continue;
          const eased = 1 - (1 - t) ** 3;
          raster.ring(p.x, p.y, 2 + eased * reach, dim(ACCENT, 0.9 * (1 - t)), P_RING, 0);
        }
        if (age < 500) raster.bloom(p.x, p.y, ACCENT, 0.35 * (1 - age / 500), 3.2);
      } else if (effect.kind === "arrive") {
        const t = age / 700;
        if (t > 1) continue;
        raster.ring(p.x, p.y, 1.5 + (1 - (1 - t) ** 2) * 7, dim(mix(effect.color, WHITE, 0.3), 1 - t), P_RING, 0);
        raster.bloom(p.x, p.y, effect.color, 0.18 * (1 - t), 2);
      } else if (effect.kind === "land") {
        const t = age / 450;
        if (t > 1) continue;
        raster.ring(p.x, p.y, 2 + t * 4, dim(effect.color, 0.9 * (1 - t)), P_RING, 0);
      }
    }
  }

  private drawClock(sim: Sim) {
    const wave = sim.wave!;
    const value = `+${wave.elapsed.toFixed(1)}`;
    const scale = this.raster.height >= 120 ? 2 : 1;
    const x = this.ox + 4;
    const height = 5 * scale;
    const y = this.oy + this.map.height - height - 4;
    const color = sim.phase === "hold" ? INK : mix(ACCENT, WHITE, 0.3);
    bigText(this.raster, x, y, value, color, P_CLOCK, scale);
    this.clockAt = { x: x + bigWidth(value, scale) + 2, y: y + height - 1 };
  }

  private clockAt: Point | null = null;

  private drawLabels(frame: Frame, rect: Rect, sim: Sim) {
    const wave = sim.phase === "flight" || sim.phase === "hold" ? sim.wave : null;
    for (const region of REGIONS) {
      const p = this.px(region.lon, region.lat);
      const col = rect.x + Math.floor(p.x / 2);
      const row = rect.y + Math.floor(p.y / 4);
      const isOrigin = region === sim.origin;
      const ping = wave?.pings.find((candidate) => candidate.to === region);
      const parts: { text: string; color: number; bold?: boolean }[] = [];
      if (isOrigin) {
        parts.push({ text: region.city.toUpperCase(), color: WHITE, bold: true });
      } else if (ping?.landed) {
        const color = latencyColor(ping.rtt);
        parts.push({ text: region.city, color: INK });
        parts.push({ text: " " + ms(ping.rtt) + "ms", color, bold: true });
      } else if (ping?.arrived) {
        parts.push({ text: region.city, color: INK });
      } else {
        parts.push({ text: region.city, color: MUTED });
      }
      this.placeLabel(frame, rect, region, col, row, parts);
    }
    if (this.clockAt && wave) {
      const x = rect.x + Math.ceil(this.clockAt.x / 2);
      const y = rect.y + Math.floor(this.clockAt.y / 4);
      putOver(frame, this.raster, rect, x, y, "ms", MUTED);
    }
    this.clockAt = null;
  }

  private placeLabel(
    frame: Frame,
    rect: Rect,
    region: Region,
    col: number,
    row: number,
    parts: { text: string; color: number; bold?: boolean }[],
  ) {
    const width = parts.reduce((sum, part) => sum + [...part.text].length, 0);
    let x = region.label.align === "left" ? col + region.label.dx : col + region.label.dx - width + 1;
    const y = Math.max(rect.y, Math.min(rect.y + rect.rows - 1, row + region.label.dy));
    x = Math.max(rect.x, Math.min(rect.x + rect.columns - width, x));
    for (const part of parts) x = putOver(frame, this.raster, rect, x, y, part.text, part.color, { bold: part.bold });
  }
}
