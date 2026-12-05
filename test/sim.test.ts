import { describe, expect, test } from "bun:test";
import { loadSnapshot } from "../src/data.ts";
import { REGIONS } from "../src/regions.ts";
import { centerFor, HOLD_MS, INTRO_MS, normalizeLon, PAN_MS, pingPosition, Sim } from "../src/sim.ts";

async function ready(options: ConstructorParameters<typeof Sim>[0] = {}) {
  const sim = new Sim({ random: () => 0.5, ...options });
  sim.load(await loadSnapshot());
  return sim;
}

function run(sim: Sim, ms: number) {
  for (let t = 0; t < ms; t += 16) sim.update(16);
}

describe("Sim", () => {
  test("fires a wave to every Region after the intro", async () => {
    const sim = await ready({ origin: "eu-west-1" });
    expect(sim.phase).toBe("intro");
    run(sim, INTRO_MS + 16);
    expect(sim.phase).toBe("flight");
    expect(sim.wave?.pings.length).toBe(REGIONS.length);
    expect(sim.wave?.pings.filter((ping) => ping.local).length).toBe(1);
  });

  test("pings land in round-trip order, at slow-mo speed", async () => {
    const sim = await ready({ origin: "us-east-1", slowmo: 10, autoplay: false });
    run(sim, INTRO_MS + 16);
    const wave = sim.wave!;
    const order: string[] = [];
    while (sim.phase === "flight") {
      sim.update(16);
      for (const ping of wave.pings) if (ping.landed && !order.includes(ping.to.code)) order.push(ping.to.code);
    }
    const byRtt = [...wave.pings].sort((a, b) => a.rtt - b.rtt).map((ping) => ping.to.code);
    expect(order).toEqual(byRtt);
    // The slowest round trip took about slowmo × its RTT in real time.
    const realMs = sim.now - wave.firedAt;
    expect(realMs).toBeGreaterThan(wave.maxRtt * 10 - 20);
    expect(realMs).toBeLessThan(wave.maxRtt * 10 + 40);
    expect(sim.landed.size).toBe(REGIONS.length);
  });

  test("autoplay pans to the next Region, then fires from it", async () => {
    const sim = await ready({ origin: "us-east-1", autoplay: true });
    run(sim, INTRO_MS + 16);
    run(sim, sim.wave!.maxRtt * sim.slowmo + HOLD_MS + 50);
    expect(sim.phase).toBe("pan");
    expect(sim.origin.code).toBe("eu-west-1");
    run(sim, PAN_MS + 32);
    expect(sim.phase).toBe("flight");
    expect(sim.wave?.origin.code).toBe("eu-west-1");
    expect(sim.centerLon).toBeCloseTo(centerFor(sim.origin), 5);
  });

  test("without autoplay it pings the same Region again", async () => {
    const sim = await ready({ origin: "ap-northeast-1", autoplay: false });
    run(sim, INTRO_MS + 16);
    run(sim, sim.wave!.maxRtt * sim.slowmo + HOLD_MS + 50);
    expect(sim.phase).toBe("flight");
    expect(sim.origin.code).toBe("ap-northeast-1");
  });

  test("pausing freezes everything", async () => {
    const sim = await ready();
    run(sim, INTRO_MS + 100);
    const elapsed = sim.wave!.elapsed;
    sim.paused = true;
    run(sim, 1000);
    expect(sim.wave!.elapsed).toBe(elapsed);
  });

  test("slow-mo steps clamp at both ends", async () => {
    const sim = await ready({ slowmo: 10 });
    sim.nudgeSlowmo(-1);
    expect(sim.slowmo).toBe(5);
    for (let i = 0; i < 10; i++) sim.nudgeSlowmo(-1);
    expect(sim.slowmo).toBe(1);
    for (let i = 0; i < 10; i++) sim.nudgeSlowmo(1);
    expect(sim.slowmo).toBe(50);
  });
});

describe("centerFor", () => {
  test("keeps every Region clear of the map's edges", () => {
    for (const origin of REGIONS) {
      const center = centerFor(origin);
      for (const region of REGIONS) {
        expect(Math.abs(normalizeLon(region.lon - center))).toBeLessThanOrEqual(165);
      }
    }
  });
});

describe("pingPosition", () => {
  const ping = { rtt: 100 } as Parameters<typeof pingPosition>[0];
  test("goes out for half the round trip and back for the other half", () => {
    expect(pingPosition(ping, 25)).toEqual({ f: 0.5, leg: "out" });
    expect(pingPosition(ping, 75)).toEqual({ f: 0.5, leg: "back" });
    expect(pingPosition(ping, 100).leg).toBe("done");
  });
});
