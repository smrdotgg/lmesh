/**
 * The mesh's clockwork, apart from drawing: which Region pings, the map's pan toward it, and a
 * wave of pings to every Region whose round trips are drawn from LedgerMath's measured
 * distributions. Sim time runs slower than real time by `slowmo`, so a 227 ms round trip takes
 * 2.27 s on screen at 10×.
 */
import { type Dist, type Mesh, type Metric, pairOf, sampleRtt } from "./data.ts";
import { type Region, REGIONS } from "./regions.ts";

export const SLOWMO_STEPS = [1, 2, 5, 10, 20, 50] as const;

export const INTRO_MS = 1700;
export const PAN_MS = 1100;
export const HOLD_MS = 1600;
/** How far from the map's edge, in degrees of longitude, every Region should sit. */
const EDGE_MARGIN = 16;

export interface Ping {
  to: Region;
  dist: Dist;
  /** This ping's round trip, ms: drawn from the pair's distribution. */
  rtt: number;
  /** A ping within the origin's own Region: no arc to fly. */
  local: boolean;
  /** Whether it has reached `to`, and whether it has got back. */
  arrived: boolean;
  landed: boolean;
}

export interface Wave {
  origin: Region;
  /** Sim ms since the wave fired. */
  elapsed: number;
  pings: Ping[];
  maxRtt: number;
  /** Real ms (sim clock) when it fired. */
  firedAt: number;
}

export type EffectKind = "fire" | "arrive" | "land";

export interface Effect {
  kind: EffectKind;
  region: Region;
  color: number;
  /** Real ms it started. */
  at: number;
  /** The ping's round trip, for "land". */
  rtt?: number;
  to?: Region;
}

export type Phase = "loading" | "intro" | "pan" | "flight" | "hold";

export interface SimOptions {
  slowmo?: number;
  autoplay?: boolean;
  metric?: Metric;
  origin?: string;
  random?: () => number;
  /** Colors effects by round trip. */
  colorOf?: (ms: number) => number;
}

export class Sim {
  mesh: Mesh | null = null;
  phase: Phase = "loading";
  /** Real ms since the sim started, frozen while paused. */
  now = 0;
  phaseAt = 0;
  paused = false;
  autoplay: boolean;
  slowmo: number;
  metric: Metric;
  originIndex: number;
  centerLon: number;
  private panFrom = 0;
  private panTo = 0;
  wave: Wave | null = null;
  effects: Effect[] = [];
  /** The round trips that landed this session, by `from>to`, newest last. */
  landed = new Map<string, number[]>();
  /** Every ping that has landed this session. */
  pingCount = 0;
  private random: () => number;
  private colorOf: (ms: number) => number;

  constructor(options: SimOptions = {}) {
    this.slowmo = options.slowmo ?? 10;
    this.autoplay = options.autoplay ?? true;
    this.metric = options.metric ?? "tcp_rtt";
    const start = REGIONS.findIndex((region) => region.code === options.origin);
    this.originIndex = start >= 0 ? start : REGIONS.findIndex((region) => region.code === "us-east-1");
    this.centerLon = centerFor(REGIONS[this.originIndex]!);
    this.random = options.random ?? Math.random;
    this.colorOf = options.colorOf ?? (() => 0xffffff);
  }

  get origin(): Region {
    return REGIONS[this.originIndex]!;
  }

  /** Real ms since the current phase began. */
  get phaseElapsed(): number {
    return this.now - this.phaseAt;
  }

  load(mesh: Mesh) {
    this.mesh = mesh;
    this.setPhase("intro");
  }

  private setPhase(phase: Phase) {
    this.phase = phase;
    this.phaseAt = this.now;
  }

  /** Points the mesh at another origin: the map pans there, then a wave fires. */
  selectOrigin(index: number) {
    const count = REGIONS.length;
    this.originIndex = ((index % count) + count) % count;
    this.wave = null;
    if (this.phase === "loading" || this.phase === "intro") {
      this.centerLon = centerFor(this.origin);
      return;
    }
    this.panFrom = this.centerLon;
    // The short way round.
    let delta = centerFor(this.origin) - this.centerLon;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    this.panTo = this.centerLon + delta;
    this.setPhase("pan");
  }

  step(by: number) {
    this.selectOrigin(this.originIndex + by);
  }

  setSlowmo(slowmo: number) {
    this.slowmo = Math.max(0.1, slowmo);
  }

  /** One step up or down `SLOWMO_STEPS`. */
  nudgeSlowmo(direction: 1 | -1) {
    const steps: readonly number[] = SLOWMO_STEPS;
    const at = steps.findIndex((s) => s >= this.slowmo);
    const index = Math.max(0, Math.min(steps.length - 1, (at < 0 ? steps.length - 1 : at) + direction));
    this.slowmo = steps[index]!;
  }

  setMetric(metric: Metric) {
    this.metric = metric;
    if (this.phase === "flight" || this.phase === "hold") this.fire();
  }

  /** Sends a ping from the origin to every Region, each with a round trip drawn from its pair. */
  fire() {
    const mesh = this.mesh;
    if (!mesh) return;
    const origin = this.origin;
    const pings: Ping[] = [];
    for (const region of REGIONS) {
      const dist = pairOf(mesh, origin.code, region.code)?.[this.metric];
      if (!dist) continue;
      pings.push({
        to: region,
        dist,
        rtt: sampleRtt(dist, this.random),
        local: region === origin,
        arrived: false,
        landed: false,
      });
    }
    this.wave = {
      origin,
      elapsed: 0,
      pings,
      maxRtt: pings.reduce((max, ping) => Math.max(max, ping.rtt), 0),
      firedAt: this.now,
    };
    this.effects.push({ kind: "fire", region: origin, color: 0xffffff, at: this.now });
    this.setPhase("flight");
  }

  /** Moves everything on by `dt` real ms. */
  update(dt: number) {
    if (this.paused) return;
    // A stalled frame shouldn't teleport the pulses.
    const delta = Math.min(Math.max(0, dt), 100);
    this.now += delta;
    this.effects = this.effects.filter((effect) => this.now - effect.at < 2500);

    switch (this.phase) {
      case "loading":
        return;
      case "intro":
        if (this.phaseElapsed >= INTRO_MS) this.fire();
        return;
      case "pan": {
        const t = Math.min(1, this.phaseElapsed / PAN_MS);
        const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        this.centerLon = this.panFrom + (this.panTo - this.panFrom) * eased;
        if (t >= 1) {
          this.centerLon = normalizeLon(this.panTo);
          this.fire();
        }
        return;
      }
      case "flight": {
        const wave = this.wave!;
        wave.elapsed += delta / this.slowmo;
        for (const ping of wave.pings) {
          const color = this.colorOf(ping.rtt);
          if (!ping.arrived && wave.elapsed >= ping.rtt / 2) {
            ping.arrived = true;
            this.effects.push({ kind: "arrive", region: ping.to, color, at: this.now, rtt: ping.rtt });
          }
          if (!ping.landed && wave.elapsed >= ping.rtt) {
            ping.landed = true;
            this.pingCount++;
            const key = `${wave.origin.code}>${ping.to.code}`;
            const list = this.landed.get(key) ?? [];
            list.push(ping.rtt);
            if (list.length > 64) list.shift();
            this.landed.set(key, list);
            this.effects.push({ kind: "land", region: wave.origin, color, at: this.now, rtt: ping.rtt, to: ping.to });
          }
        }
        if (wave.elapsed >= wave.maxRtt) {
          wave.elapsed = wave.maxRtt;
          this.setPhase("hold");
        }
        return;
      }
      case "hold":
        if (this.phaseElapsed >= HOLD_MS) {
          if (this.autoplay) this.step(1);
          else this.fire();
        }
        return;
    }
  }
}

/**
 * Where to center the map for an origin: on the origin itself, so every arc fans out from the
 * middle, nudged as little as needed to keep every Region clear of the edges.
 */
export function centerFor(origin: Region): number {
  let best = origin.lon;
  let bestMargin = -Infinity;
  for (let shift = 0; shift <= 60; shift++) {
    for (const sign of shift ? [1, -1] : [1]) {
      const center = origin.lon + shift * sign;
      const margin = Math.min(...REGIONS.map((region) => 180 - Math.abs(normalizeLon(region.lon - center))));
      if (margin >= EDGE_MARGIN) return normalizeLon(center);
      if (margin > bestMargin) {
        bestMargin = margin;
        best = center;
      }
    }
  }
  return normalizeLon(best);
}

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Where a ping is along its path, 0 at the origin and 1 at its target, and which way it's going. */
export function pingPosition(ping: Ping, elapsed: number): { f: number; leg: "out" | "back" | "done" } {
  const half = ping.rtt / 2;
  if (elapsed >= ping.rtt) return { f: 0, leg: "done" };
  if (elapsed < half) return { f: elapsed / half, leg: "out" };
  return { f: 1 - (elapsed - half) / half, leg: "back" };
}

