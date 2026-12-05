/** Colors as 0xrrggbb numbers, and the latency ramp the mesh paints with. */

// The background is one of the packed colors' exact levels (5 bits a channel), so cells drawn
// in packed styles match cells painted with the full-precision style.
export const BG = 0x080810;
export const INK = 0xe6edf3;
export const MUTED = 0x6b7785;
export const FAINT = 0x2a323c;
export const LAND = 0x3a4656;
export const COAST = 0x5b6b7e;
export const GRID = 0x10161e;
export const ACCENT = 0x7cf7ff;
export const TAIL = 0xff3d7f;
export const WHITE = 0xffffff;

export function rgbOf(color: number): [number, number, number] {
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255];
}

export function pack(r: number, g: number, b: number): number {
  const c = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
  return (c(r) << 16) | (c(g) << 8) | c(b);
}

/** `a` toward `b` by `t` (0 = a, 1 = b). */
export function mix(a: number, b: number, t: number): number {
  const k = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const [ar, ag, ab] = rgbOf(a);
  const [br, bg, bb] = rgbOf(b);
  return pack(ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k);
}

/** A color at `k` of its brightness over the background. */
export function dim(color: number, k: number, over: number = BG): number {
  return mix(over, color, k);
}

/** The ramp from fast to slow round trips, in ms. */
const RAMP: [number, number][] = [
  [0, 0x5ff8ff],
  [15, 0x3ee6c8],
  [60, 0x8af266],
  [100, 0xf7e05a],
  [150, 0xffa047],
  [200, 0xff5b6e],
  [240, 0xff3dbb],
];

/** The color of a round trip of `ms`. */
export function latencyColor(ms: number): number {
  if (ms <= RAMP[0]![0]) return RAMP[0]![1];
  for (let i = 1; i < RAMP.length; i++) {
    const [hiMs, hiColor] = RAMP[i]!;
    if (ms <= hiMs) {
      const [loMs, loColor] = RAMP[i - 1]!;
      return mix(loColor, hiColor, (ms - loMs) / (hiMs - loMs));
    }
  }
  return RAMP.at(-1)![1];
}

export function hex(color: number): `#${string}` {
  return `#${color.toString(16).padStart(6, "0")}`;
}
