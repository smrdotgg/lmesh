/** Writing text onto the frame in packed colors, and a small dot-matrix font for big numbers. */
import { type Frame, type Rect, write } from "tui";
import { BG, hex } from "../render/color.ts";
import type { Raster } from "../render/raster.ts";

/** Writes `value` at x, y in `fg` over `bg`. Returns the column after it. */
export function put(
  frame: Frame,
  x: number,
  y: number,
  value: string,
  fg: number,
  bg: number = BG,
  options: { bold?: boolean; right?: number } = {},
): number {
  const style = options.bold
    ? frame.styles.style({ fg: hex(fg), bg: hex(bg), bold: true })
    : frame.styles.rgb(fg, bg);
  return write(frame.cells, x, y, value, style, options.right);
}

/** Writes over a raster drawn at `rect`, keeping each cell's glow as its background. */
export function putOver(
  frame: Frame,
  raster: Raster,
  rect: Rect,
  x: number,
  y: number,
  value: string,
  fg: number,
  options: { bold?: boolean } = {},
): number {
  let col = x;
  for (const char of value) {
    if (col >= rect.x && col < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows) {
      const bg = raster.backgroundAt(col - rect.x, y - rect.y);
      put(frame, col, y, char, fg, bg, options);
    }
    col++;
  }
  return col;
}

/** Fits text to `width` cells, padding or cutting with an ellipsis. */
export function fit(value: string, width: number, align: "left" | "right" = "left"): string {
  if (width <= 0) return "";
  const chars = [...value];
  if (chars.length > width) return chars.slice(0, Math.max(0, width - 1)).join("") + "…";
  const pad = " ".repeat(width - chars.length);
  return align === "left" ? value + pad : pad + value;
}

/** Milliseconds as people read them: 0.98, 12.4, 135. */
export function ms(value: number): string {
  if (value < 10) return value.toFixed(2);
  if (value < 100) return value.toFixed(1);
  return value.toFixed(0);
}

// 3×5 glyphs, rows top to bottom, bits left to right.
const GLYPHS: Record<string, number[]> = {
  "0": [0b111, 0b101, 0b101, 0b101, 0b111],
  "1": [0b010, 0b110, 0b010, 0b010, 0b111],
  "2": [0b111, 0b001, 0b111, 0b100, 0b111],
  "3": [0b111, 0b001, 0b011, 0b001, 0b111],
  "4": [0b101, 0b101, 0b111, 0b001, 0b001],
  "5": [0b111, 0b100, 0b111, 0b001, 0b111],
  "6": [0b111, 0b100, 0b111, 0b101, 0b111],
  "7": [0b111, 0b001, 0b010, 0b010, 0b010],
  "8": [0b111, 0b101, 0b111, 0b101, 0b111],
  "9": [0b111, 0b101, 0b111, 0b001, 0b111],
  ".": [0b000, 0b000, 0b000, 0b000, 0b010],
  "+": [0b000, 0b010, 0b111, 0b010, 0b000],
  " ": [0, 0, 0, 0, 0],
};

/** The width in pixels of `value` in the dot font at `scale`. */
export function bigWidth(value: string, scale: number): number {
  let width = 0;
  for (const char of value) width += (char === "." ? 2 : 4) * scale;
  return Math.max(0, width - scale);
}

/** Draws `value` in the dot font into a raster, each font pixel `scale`×`scale` dots. */
export function bigText(raster: Raster, x: number, y: number, value: string, color: number, prio: number, scale = 2) {
  let cx = x;
  for (const char of value) {
    const glyph = GLYPHS[char];
    if (!glyph) continue;
    const narrow = char === ".";
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (!((glyph[row]! >> (2 - col)) & 1)) continue;
        const gx = narrow ? col - 1 : col;
        if (gx < 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            raster.plot(cx + gx * scale + sx, y + row * scale + sy, color, prio);
          }
        }
      }
    }
    cx += (narrow ? 2 : 4) * scale;
  }
}
