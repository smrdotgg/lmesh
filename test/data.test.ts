import { describe, expect, test } from "bun:test";
import { binRangeNs, type Dist, loadSnapshot, pickSeries, sampleRtt, tailOf } from "../src/data.ts";
import { REGIONS } from "../src/regions.ts";

describe("binRangeNs", () => {
  test("below 128 ns every nanosecond is its own bin", () => {
    expect(binRangeNs(0)).toEqual([0, 1]);
    expect(binRangeNs(127)).toEqual([127, 128]);
  });

  test("each doubling from 128 ns is cut into 64 bins", () => {
    expect(binRangeNs(128)).toEqual([128, 130]);
    expect(binRangeNs(191)).toEqual([254, 256]);
    expect(binRangeNs(192)).toEqual([256, 260]);
  });

  test("matches LedgerMath's pooled histogram around 135 ms", () => {
    // From series e5dff16a9f5e: p50_ns 135266304 falls in bin 1408.
    const [lo, hi] = binRangeNs(1408);
    expect(lo).toBe(2 ** 27);
    expect(hi).toBe(2 ** 27 + 2 ** 21);
    expect(135266304).toBeGreaterThanOrEqual(lo);
    expect(135266304).toBeLessThan(hi);
  });
});

describe("pickSeries", () => {
  const row = (az: string, to: string, instance: string, runs: number) => ({
    id: `${az}-${to}-${instance}`,
    url: "",
    params: { target_region: to },
    target: { instance_type: instance, availability_zone_id: az },
    runs,
    oldest_run_started_at: "",
    newest_run_started_at: "",
    derivations: { ops_v1: { counted_runs: runs } },
  });

  test("prefers c8i.2xlarge, then the most runs, per directed pair", () => {
    const picked = pickSeries([
      row("use2-az3", "us-east-1", "m5.large", 14),
      row("use2-az3", "us-east-1", "c8i.2xlarge", 13),
      row("use2-az3", "us-west-2", "m5.large", 14),
      row("use2-az3", "us-west-2", "c8g.2xlarge", 20),
    ]);
    expect(picked.get("us-east-2>us-east-1")?.target.instance_type).toBe("c8i.2xlarge");
    expect(picked.get("us-east-2>us-west-2")?.target.instance_type).toBe("c8g.2xlarge");
  });

  test("skips unknown AZs and Series with no counted runs", () => {
    const picked = pickSeries([row("xyz1-az1", "us-east-1", "c8i.2xlarge", 3), row("use1-az1", "us-east-2", "c8i.2xlarge", 0)]);
    expect(picked.size).toBe(0);
  });
});

describe("sampleRtt", () => {
  const dist: Dist = {
    count: 4,
    min: 10,
    max: 21,
    mean: 15,
    p50: 12,
    p90: 20,
    p99: null,
    bins: [
      { lo: 10, hi: 12, count: 3 },
      { lo: 20, hi: 22, count: 1 },
    ],
  };

  test("draws from bins by their counts and stays within min and max", () => {
    expect(sampleRtt(dist, () => 0)).toBe(10);
    expect(sampleRtt(dist, () => 0.5)).toBeGreaterThanOrEqual(10);
    expect(sampleRtt(dist, () => 0.5)).toBeLessThan(12);
    // The last quarter of the counts is the tail bin, clamped to the observed max.
    expect(sampleRtt(dist, () => 0.99)).toBe(21);
  });

  test("tailOf falls back to max when there's no p99", () => {
    expect(tailOf(dist)).toEqual({ value: 21, exact: false });
    expect(tailOf({ ...dist, p99: 20.5 })).toEqual({ value: 20.5, exact: true });
  });
});

describe("snapshot", () => {
  test("has every directed pair of the seven Regions, with histograms", async () => {
    const mesh = await loadSnapshot();
    expect(mesh.source).toBe("snapshot");
    expect(mesh.pairs.length).toBe(REGIONS.length * REGIONS.length);
    for (const pair of mesh.pairs) {
      expect(pair.tcp_rtt?.bins.length).toBeGreaterThan(0);
      const total = pair.tcp_rtt!.bins.reduce((sum, bin) => sum + bin.count, 0);
      expect(total).toBe(pair.tcp_rtt!.count);
    }
  });

  test("in-region round trips are fast and cross-ocean ones slow", async () => {
    const mesh = await loadSnapshot();
    const find = (from: string, to: string) => mesh.pairs.find((p) => p.from === from && p.to === to)!;
    expect(find("us-east-1", "us-east-1").tcp_rtt!.p50).toBeLessThan(5);
    expect(find("eu-central-1", "ap-northeast-1").tcp_rtt!.p50).toBeGreaterThan(150);
  });
});
