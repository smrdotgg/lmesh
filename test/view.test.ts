import { describe, expect, test } from "bun:test";
import { createTestApp } from "tui";
import { createMesh, DEFAULTS } from "../src/app.ts";
import { WorldMap } from "../src/geo/map.ts";
import { density } from "../src/view/panel.ts";
import { axisMax } from "../src/view/timeline.ts";

describe("WorldMap", () => {
  const map = new WorldMap();
  map.fit(720, 400);
  const at = (lon: number, lat: number) => {
    const p = map.project(lon, lat, 0);
    return map.mask[Math.floor(p.y) * map.width + map.wrap(Math.floor(p.x))]!;
  };

  test("finds land where land is and sea where sea is", () => {
    expect(at(10, 50)).toBeGreaterThan(0); // Germany
    expect(at(-100, 40)).toBeGreaterThan(0); // Kansas
    expect(at(100, 60)).toBeGreaterThan(0); // Siberia
    expect(at(-40, 30)).toBe(0); // Atlantic
    expect(at(-150, 0)).toBe(0); // Pacific
  });

  test("fills land across the antimeridian without smearing the sea", () => {
    expect(at(178, 66)).toBeGreaterThan(0); // Chukotka, west of 180°
    expect(at(-178, 66)).toBeGreaterThan(0); // and east of it
    expect(at(-170, 40)).toBe(0); // the open Pacific at the same longitudes
  });
});

test("density spreads a bin across the cells it overlaps", () => {
  const cells = density(
    { count: 4, min: 0, max: 4, mean: 2, p50: 2, p90: 3, p99: null, bins: [{ lo: 0, hi: 4, count: 4 }] },
    0,
    4,
    4,
  );
  expect(cells).toEqual([1, 1, 1, 1]);
});

test("axisMax rounds up to a tidy number", () => {
  expect(axisMax(3.2)).toBe(5);
  expect(axisMax(42)).toBe(50);
  expect(axisMax(219)).toBe(250);
  expect(axisMax(251)).toBe(300);
});

describe("app", () => {
  async function start(columns: number, rows: number) {
    const mesh = createMesh({ ...DEFAULTS, offline: true }, () => {});
    const app = createTestApp({ columns, rows, fps: 30, view: mesh.view, keys: mesh.keys });
    await mesh.start();
    return { app, mesh };
  }

  test("draws the map, the panel and the timeline, then lands pings", async () => {
    const { app } = await start(160, 45);
    for (let t = 0; t < 3600; t += 33) app.advance(33);
    const screen = app.screen().join("\n");
    expect(screen).toContain("LEDGERMATH");
    expect(screen).toContain("N. VIRGINIA");
    expect(screen).toContain("p99");
    expect(screen).toMatch(/✓ \d/);
    expect(screen).toContain("fiber floor");
  });

  test("arrow keys move the origin", async () => {
    const { app, mesh } = await start(160, 45);
    app.advance(500);
    app.press("right");
    for (let t = 0; t < 2000; t += 33) app.advance(33);
    expect(mesh.sim.origin.code).toBe("eu-west-1");
    expect(mesh.sim.autoplay).toBe(false);
    expect(app.screen().join("\n")).toContain("IRELAND");
  });

  test("falls back to a ticker on narrow terminals and a note on tiny ones", async () => {
    const narrow = await start(90, 28);
    for (let t = 0; t < 3600; t += 33) narrow.app.advance(33);
    expect(narrow.app.screen().join("\n")).toMatch(/Ohio \d+ms/);
    const tiny = await start(50, 15);
    tiny.app.advance(100);
    expect(tiny.app.screen().join("\n")).toContain("needs at least");
  });
});
