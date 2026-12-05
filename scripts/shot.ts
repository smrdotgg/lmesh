#!/usr/bin/env bun
/**
 * Renders the app without a terminal and saves a frame as SVG (and PNG with ImageMagick), for
 * checking the look and for README images:
 *
 *   bun scripts/shot.ts --size 160x45 --at 3200 --out shot.svg [--origin eu-west-1] [--keys down,down]
 */
import { createTestApp } from "tui";
import { createMesh, DEFAULTS } from "../src/app.ts";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
};
const [columns, rows] = flag("--size", "160x45").split("x").map(Number) as [number, number];
const times = flag("--at", "3000").split(",").map(Number);
const out = flag("--out", "shot.svg");
const keys = flag("--keys", "").split(",").filter(Boolean);
const origin = flag("--origin", "");

const mesh = createMesh({ ...DEFAULTS, offline: true, origin: origin || undefined }, () => {});
const app = createTestApp({ columns, rows, fps: 30, view: mesh.view, keys: mesh.keys });
await mesh.start();

const CW = 10;
const CH = 20;
// Braille dot centers in a cell, by bit.
const DOT_POS: [number, number][] = [
  [0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3],
];

function colorOf(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.startsWith("#")) return value;
  return fallback;
}

function escape(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function render(): string {
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${columns * CW}" height="${rows * CH}" viewBox="0 0 ${columns * CW} ${rows * CH}">`);
  parts.push(`<rect width="100%" height="100%" fill="#05070c"/>`);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const cell = app.cell(x, y);
      const bg = colorOf(cell.bg, "#05070c");
      const fg = colorOf(cell.fg, "#e6edf3");
      if (bg !== "#05070c") parts.push(`<rect x="${x * CW}" y="${y * CH}" width="${CW}" height="${CH}" fill="${bg}"/>`);
      const code = cell.text.codePointAt(0) ?? 32;
      if (code >= 0x2800 && code <= 0x28ff) {
        const bits = code - 0x2800;
        for (let bit = 0; bit < 8; bit++) {
          if (!(bits & (1 << bit))) continue;
          const [dx, dy] = DOT_POS[bit]!;
          parts.push(`<circle cx="${x * CW + 3 + dx * 4.5}" cy="${y * CH + 3 + dy * 4.6}" r="1.6" fill="${fg}"/>`);
        }
      } else if (code >= 0x2581 && code <= 0x2588) {
        const h = ((code - 0x2580) / 8) * CH;
        parts.push(`<rect x="${x * CW}" y="${y * CH + CH - h}" width="${CW}" height="${h}" fill="${fg}"/>`);
      } else if (cell.text.trim()) {
        parts.push(
          `<text x="${x * CW + 1}" y="${y * CH + 15}" font-family="DejaVu Sans Mono" font-size="15" fill="${fg}"${cell.bold ? ' font-weight="bold"' : ""}>${escape(cell.text)}</text>`,
        );
      }
    }
  }
  parts.push("</svg>");
  return parts.join("\n");
}

let elapsed = 0;
for (const key of keys) app.press(key);
for (const [index, at] of times.entries()) {
  // Advance in frame-sized steps so the sim moves as it would live.
  while (elapsed < at) {
    const step = Math.min(33, at - elapsed);
    app.advance(step);
    elapsed += step;
  }
  const file = times.length > 1 ? out.replace(/(\.\w+)?$/, `-${index}$1`) : out;
  await Bun.write(file, render());
  const png = file.replace(/\.svg$/, ".png");
  await Bun.$`convert ${file} ${png}`.quiet().nothrow();
  console.log(`${file} (+png) at ${at}ms`);
}
process.exit(0);
