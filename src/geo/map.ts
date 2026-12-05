/**
 * The world on a Miller cylindrical projection, rasterized once per size into a land mask, and
 * drawn at any central longitude by shifting that mask: panning the map is a column offset.
 */
import { LAND } from "./land.ts";

const TO_RAD = Math.PI / 180;
const TO_DEG = 180 / Math.PI;

export const LAT_TOP = 78;
export const LAT_BOTTOM = -56;

/** Miller's y for a latitude, in degree-like units. */
export function millerY(lat: number): number {
  return 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * TO_RAD)) * TO_DEG;
}

export function millerLat(y: number): number {
  return (2.5 * Math.atan(Math.exp((0.8 * y) * TO_RAD)) - 0.625 * Math.PI) * TO_DEG;
}

const Y_TOP = millerY(LAT_TOP);
const Y_BOTTOM = millerY(LAT_BOTTOM);

export class WorldMap {
  /** Pixels per degree of longitude. */
  scale = 1;
  /** The map's size in pixels: `width` covers all 360°. */
  width = 0;
  height = 0;
  /** 1 for land, 2 for coast, 0 for sea, at central longitude 0 (column 0 is 180°W). */
  mask: Uint8Array<ArrayBuffer> = new Uint8Array(0);

  /** The rows of cells the world takes when fit into `columns` by `rows` (braille: 2×4 a cell). */
  static rowsFor(columns: number, rows: number): number {
    const scale = Math.max(0.05, Math.min((columns * 2) / 360, (rows * 4) / (Y_TOP - Y_BOTTOM)));
    return Math.ceil(Math.floor((Y_TOP - Y_BOTTOM) * scale) / 4);
  }

  /** Fits the whole world into `pxWidth` by `pxHeight` pixels. */
  fit(pxWidth: number, pxHeight: number) {
    const scale = Math.max(0.05, Math.min(pxWidth / 360, pxHeight / (Y_TOP - Y_BOTTOM)));
    const width = Math.max(1, Math.floor(360 * scale));
    const height = Math.max(1, Math.floor((Y_TOP - Y_BOTTOM) * scale));
    if (width === this.width && height === this.height) return;
    this.scale = width / 360;
    this.width = width;
    this.height = height;
    this.mask = rasterize(width, height, this.scale);
  }

  /** The pixel of a point, with the map centered on `centerLon`; x is not wrapped. */
  project(lon: number, lat: number, centerLon: number): { x: number; y: number } {
    return {
      x: (lon - centerLon + 180) * this.scale,
      y: (Y_TOP - millerY(lat)) * this.scale,
    };
  }

  /** A map column wrapped into [0, width). */
  wrap(x: number): number {
    const w = this.width;
    return ((x % w) + w) % w;
  }

  /** The mask's column under screen column `x` of a map centered on `centerLon`. */
  maskColumn(x: number, centerLon: number): number {
    return this.wrap(Math.floor(x) + Math.round(centerLon * this.scale));
  }

  latOfRow(y: number): number {
    return millerLat(Y_TOP - y / this.scale);
  }
}

/**
 * A ring's longitudes made continuous: a ring that crosses the antimeridian (Chukotka, Fiji)
 * jumps from 180 to −180, which would wreck the scanline fill, so it's carried past 180 instead.
 */
function unwrapRing(ring: readonly number[]): number[] {
  const out = ring.slice();
  for (let i = 2; i < out.length; i += 2) {
    let lon = out[i]!;
    const previous = out[i - 2]!;
    while (lon - previous > 180) lon -= 360;
    while (lon - previous < -180) lon += 360;
    out[i] = lon;
  }
  return out;
}

/**
 * Fills each ring by scanlines, toggling pixels so holes (the Caspian) stay sea and a ring
 * carried past 180° wraps around, then marks the land pixels that touch the sea.
 */
function rasterize(width: number, height: number, scale: number): Uint8Array<ArrayBuffer> {
  const mask = new Uint8Array(width * height);
  const crossings: number[] = [];
  const rings = LAND.map(unwrapRing);
  for (let row = 0; row < height; row++) {
    const lat = millerLat(Y_TOP - (row + 0.5) / scale);
    for (const ring of rings) {
      crossings.length = 0;
      const n = ring.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const lon1 = ring[i * 2]!;
        const lat1 = ring[i * 2 + 1]!;
        const lon2 = ring[j * 2]!;
        const lat2 = ring[j * 2 + 1]!;
        if (lat1 > lat !== lat2 > lat) {
          const lon = lon1 + ((lat - lat1) / (lat2 - lat1)) * (lon2 - lon1);
          crossings.push((lon + 180) * scale);
        }
      }
      if (crossings.length < 2) continue;
      crossings.sort((a, b) => a - b);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const from = Math.round(crossings[k]!);
        const to = Math.round(crossings[k + 1]!);
        for (let x = from; x < to; x++) {
          const at = row * width + (((x % width) + width) % width);
          mask[at] = mask[at]! ^ 1;
        }
      }
    }
  }
  // Coast: land with sea on any side (wrapping east-west).
  const coast = new Uint8Array(mask);
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) {
      const at = row * width + x;
      if (!mask[at]) continue;
      const west = mask[row * width + ((x + width - 1) % width)];
      const east = mask[row * width + ((x + 1) % width)];
      const north = row > 0 ? mask[at - width] : 1;
      const south = row < height - 1 ? mask[at + width] : 1;
      if (!west || !east || !north || !south) coast[at] = 2;
    }
  }
  return coast;
}
