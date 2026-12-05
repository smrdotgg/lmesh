/**
 * A braille compositor: 2×4 dots a cell, with layers by priority, plus a per-cell glow that's
 * painted into each cell's background, so bright things bloom onto what's around them.
 *
 * tui's own canvas keeps one color per pixel and takes the first pixel's color for a cell; here
 * the cell takes the color of its highest-priority pixel, so a pulse crossing a coastline wins
 * the cell instead of losing it to the land.
 */
import { type Frame, type Rect, setCell } from "tui";
import { BG, rgbOf } from "./color.ts";

const BRAILLE = 0x2800;
// The dot bit of each pixel in a cell, by row (0–3) then column (0–1).
const DOTS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];

export class Raster {
  columns = 0;
  rows = 0;
  /** Pixels across and down. */
  width = 0;
  height = 0;
  private color = new Int32Array(0);
  private prio = new Uint8Array(0);
  /** Per-cell glow, r g b, 0–255 added over the background. */
  private glow = new Float32Array(0);

  resize(columns: number, rows: number) {
    this.columns = Math.max(0, columns | 0);
    this.rows = Math.max(0, rows | 0);
    this.width = this.columns * 2;
    this.height = this.rows * 4;
    const n = this.width * this.height;
    if (this.color.length !== n) {
      this.color = new Int32Array(n);
      this.prio = new Uint8Array(n);
    }
    if (this.glow.length !== this.columns * this.rows * 3) {
      this.glow = new Float32Array(this.columns * this.rows * 3);
    }
    this.clear();
  }

  clear() {
    this.color.fill(-1);
    this.prio.fill(0);
    this.glow.fill(0);
  }

  /** Sets a pixel when `prio` is at least what's there. */
  plot(x: number, y: number, color: number, prio: number) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    const at = py * this.width + px;
    if (prio < this.prio[at]!) return;
    this.prio[at] = prio;
    this.color[at] = color;
  }

  has(x: number, y: number): boolean {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return false;
    return this.color[py * this.width + px]! >= 0;
  }

  line(x0: number, y0: number, x1: number, y1: number, color: number, prio: number, dash = 0) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= steps; i++) {
      if (dash && i % dash !== 0) continue;
      const t = i / steps;
      this.plot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, color, prio);
    }
  }

  disk(cx: number, cy: number, radius: number, color: number, prio: number) {
    const r = Math.max(0.5, radius);
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r * r) this.plot(x, y, color, prio);
      }
    }
  }

  ring(cx: number, cy: number, radius: number, color: number, prio: number, gaps = 0) {
    if (radius < 0.5) {
      this.plot(cx, cy, color, prio);
      return;
    }
    const steps = Math.max(12, Math.ceil(radius * 2 * Math.PI));
    for (let i = 0; i < steps; i++) {
      if (gaps && i % gaps === 0) continue;
      const a = (i / steps) * Math.PI * 2;
      this.plot(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, color, prio);
    }
  }

  /**
   * Adds light around a pixel: `strength` of `color` at the center cell, falling off over
   * `radius` cells (cells are about twice as tall as wide, which the falloff accounts for).
   */
  bloom(px: number, py: number, color: number, strength: number, radius = 2) {
    const cx = px / 2;
    const cy = py / 4;
    const [r, g, b] = rgbOf(color);
    const reachX = Math.ceil(radius * 2);
    const reachY = Math.ceil(radius);
    const col0 = Math.floor(cx);
    const row0 = Math.floor(cy);
    for (let row = row0 - reachY; row <= row0 + reachY; row++) {
      if (row < 0 || row >= this.rows) continue;
      for (let col = col0 - reachX; col <= col0 + reachX; col++) {
        if (col < 0 || col >= this.columns) continue;
        const dx = (col + 0.5 - cx) / 2;
        const dy = row + 0.5 - cy;
        const d = Math.sqrt(dx * dx + dy * dy) / radius;
        if (d >= 1) continue;
        const k = strength * (1 - d) * (1 - d);
        const at = (row * this.columns + col) * 3;
        this.glow[at] = this.glow[at]! + r * k;
        this.glow[at + 1] = this.glow[at + 1]! + g * k;
        this.glow[at + 2] = this.glow[at + 2]! + b * k;
      }
    }
  }

  /** The background of a cell: the base plus its glow. */
  backgroundAt(col: number, row: number, base = BG): number {
    if (col < 0 || row < 0 || col >= this.columns || row >= this.rows) return base;
    const at = (row * this.columns + col) * 3;
    const [r, g, b] = rgbOf(base);
    const cap = (v: number) => (v > 255 ? 255 : v < 0 ? 0 : v);
    return (cap(r + this.glow[at]!) << 16) | (cap(g + this.glow[at + 1]!) << 8) | cap(b + this.glow[at + 2]!);
  }

  /** Puts the raster on the screen at `rect`'s top left, every cell of it. */
  draw(frame: Frame, rect: Rect, base = BG) {
    const styles = frame.styles;
    const cols = Math.min(this.columns, rect.columns);
    const rows = Math.min(this.rows, rect.rows);
    const width = this.width;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        let dots = 0;
        let best = -1;
        let bestPrio = -1;
        for (let dot = 0; dot < 8; dot++) {
          const at = (row * 4 + (dot >> 1)) * width + col * 2 + (dot & 1);
          const c = this.color[at]!;
          if (c < 0) continue;
          dots |= DOTS[dot]!;
          const p = this.prio[at]!;
          if (p > bestPrio) {
            bestPrio = p;
            best = c;
          }
        }
        const bg = this.backgroundAt(col, row, base);
        const fg = best < 0 ? bg : best;
        setCell(frame.cells, rect.x + col, rect.y + row, dots ? BRAILLE + dots : 0x20, styles.rgb(fg, bg));
      }
    }
  }
}
