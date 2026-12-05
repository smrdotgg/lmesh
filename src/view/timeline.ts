/**
 * The race under the map: the wave's clock in big digits, and a time axis a cursor sweeps along
 * while each Region's ping lands at its round trip, beside where its p50 says it should.
 */
import type { Frame, Rect } from "tui";
import { ACCENT, BG, dim, FAINT, INK, latencyColor, mix, MUTED, WHITE } from "../render/color.ts";
import { Raster } from "../render/raster.ts";
import type { Sim } from "../sim.ts";
import { rowsOf } from "./panel.ts";
import { bigText, bigWidth, put } from "./text.ts";

/** A round number at or above `value` to end the axis on. */
export function axisMax(value: number): number {
  for (const step of [5, 10, 25, 50]) {
    if (value <= step * 6) return Math.max(step, Math.ceil(value / step) * step);
  }
  return Math.ceil(value / 50) * 50;
}

export class TimelineView {
  private clock = new Raster();

  draw(frame: Frame, rect: Rect, sim: Sim, clock = true) {
    if (rect.rows < 5 || rect.columns < 40) return;
    const clockCols = clock ? 22 : 0;
    if (clock) this.drawClock(frame, rect, sim, clockCols);

    this.drawAxis(frame, rect, sim, rect.x + clockCols + (clock ? 3 : 1));
  }

  private drawClock(frame: Frame, rect: Rect, sim: Sim, clockCols: number) {
    const wave = sim.phase === "flight" || sim.phase === "hold" ? sim.wave : null;
    const scale = 2;
    const value = wave ? `+${wave.elapsed.toFixed(1)}` : "+0.0";
    this.clock.resize(clockCols, 3);
    const color = !wave ? dim(MUTED, 0.6) : sim.phase === "hold" ? INK : mix(ACCENT, WHITE, 0.3);
    const textWidth = bigWidth(value, scale);
    const cx = Math.max(0, clockCols * 2 - textWidth - 6);
    bigText(this.clock, cx, 1, value, color, 5, scale);
    const clockY = rect.y + 1;
    this.clock.draw(frame, { x: rect.x, y: clockY, columns: clockCols, rows: 3 });
    put(frame, rect.x + clockCols - 2, clockY + 2, "ms", MUTED);
    put(frame, rect.x + 1, clockY + 3, wave ? `t since ${sim.origin.city} pinged` : "", dim(MUTED, 0.8));
  }

  private drawAxis(frame: Frame, rect: Rect, sim: Sim, left: number) {
    const wave = sim.phase === "flight" || sim.phase === "hold" ? sim.wave : null;
    const rows = rowsOf(sim).filter((row) => row.region !== sim.origin);
    const right = rect.x + rect.columns - 2;
    const width = right - left;
    if (width < 20) return;
    const tails = rows.map((row) => row.dist.max);
    const max = axisMax(Math.max(10, ...tails));
    const toX = (ms: number) => left + Math.round((Math.min(ms, max) / max) * width);
    const axisY = rect.y + 2;
    const elapsed = wave?.elapsed ?? 0;
    const cursor = toX(elapsed);

    for (let x = left; x <= right; x++) {
      const ms = ((x - left) / width) * max;
      const done = wave && x <= cursor;
      put(frame, x, axisY, done ? "━" : "─", done ? latencyColor(ms) : dim(FAINT, 0.9));
    }
    // Ticks.
    const step = max / 5;
    for (let i = 0; i <= 5; i++) {
      const ms = step * i;
      const x = toX(ms);
      const label = i === 5 ? `${ms.toFixed(0)}ms` : ms.toFixed(0);
      put(frame, Math.min(right - label.length + 1, x - (i ? Math.floor(label.length / 2) : 0)), axisY + 1, label, dim(MUTED, 0.75));
    }

    // Where each pair's p50 says the ping should land, then where it did.
    for (const row of rows) {
      const x = toX(row.dist.p50);
      put(frame, x, axisY, "┼", dim(latencyColor(row.dist.p50), 0.55));
    }
    if (wave) put(frame, cursor, axisY, "●", WHITE, BG, { bold: true });

    const taken: [number, number][][] = [[], []];
    const landed = wave ? wave.pings.filter((ping) => !ping.local && ping.landed).sort((a, b) => a.rtt - b.rtt) : [];
    for (const ping of landed) {
      const x = toX(ping.rtt);
      const color = latencyColor(ping.rtt);
      put(frame, x, axisY, "◆", color, BG, { bold: true });
      const label = ping.to.city;
      const start = Math.max(left, Math.min(right - label.length + 1, x - Math.floor(label.length / 2)));
      const end = start + label.length;
      // Two label rows above the axis; take the first with room.
      const lane = taken.findIndex((spans) => spans.every(([a, b]) => end + 1 <= a || start >= b + 1));
      const at = lane < 0 ? 0 : lane;
      taken[at]!.push([start, end]);
      const y = axisY - 1 - at;
      put(frame, start, y, label, color);
      if (at === 1) put(frame, x, axisY - 1, "│", dim(color, 0.5));
    }

    // Legend: the ramp from fast to slow.
    const legendY = axisY + 3;
    if (legendY < rect.y + rect.rows) {
      let x = put(frame, left, legendY, "fast ", dim(MUTED, 0.8));
      for (let i = 0; i < 16; i++) x = put(frame, x, legendY, "█", latencyColor((i / 15) * 240));
      x = put(frame, x, legendY, " slow", dim(MUTED, 0.8));
      const note = "┼ p50   ◆ this ping";
      if (x + note.length + 4 < right) put(frame, right - note.length + 1, legendY, note, dim(MUTED, 0.8));
    }
  }
}
