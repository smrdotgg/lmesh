/**
 * LedgerMath's `net_region_mesh` benchmark, read from its static JSON API and boiled down to what
 * the mesh draws: for each directed Region pair, the pooled distribution of TCP and TLS handshake
 * round trips (percentiles plus the full histogram) and the median of each Run.
 *
 * API docs: https://ledgermath.com/docs/api/index.md
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { REGIONS, regionOfAz } from "./regions.ts";

const API = "https://api.ledgermath.com/v1";
export const BENCHMARK_URL = `${API}/benchmarks/net_region_mesh.json`;
export const SITE_URL = "https://ledgermath.com/docs/benchmarks/net_region_mesh";

export type Metric = "tcp_rtt" | "tls_rtt";

export interface Bin {
  /** Lower edge, ms. */
  lo: number;
  /** Upper edge, ms. */
  hi: number;
  count: number;
}

/** One pooled latency distribution, in milliseconds. */
export interface Dist {
  count: number;
  min: number;
  max: number;
  mean: number;
  p50: number;
  p90: number;
  /** Null when the pool has fewer than 100 samples (LedgerMath's least count for p99). */
  p99: number | null;
  bins: Bin[];
}

export interface RunPoint {
  at: string;
  p50: number;
}

export interface Pair {
  from: string;
  to: string;
  seriesId: string;
  instanceType: string;
  runs: number;
  tcp_rtt: Dist | null;
  tls_rtt: Dist | null;
  /** Each recent Run's TCP median, oldest first. */
  history: RunPoint[];
}

export interface Mesh {
  source: "live" | "cache" | "snapshot";
  fetchedAt: string;
  oldestRunAt: string;
  newestRunAt: string;
  pairs: Pair[];
}

/**
 * The time range a LedgerMath op_histogram bin covers, in ns: below 128 ns every nanosecond is a
 * bin; from there each doubling [2^e, 2^(e+1)) is cut into 64 bins of width 2^(e−6).
 */
export function binRangeNs(bin: number): [number, number] {
  if (bin < 128) return [bin, bin + 1];
  const e = Math.floor(bin / 64) + 5;
  const width = 2 ** (e - 6);
  const lo = (bin - 64 * (e - 6)) * width;
  return [lo, lo + width];
}

const NS_PER_MS = 1e6;

interface RawMetric {
  count: number;
  min_ns: number;
  max_ns: number;
  mean_ns: number;
  p50_ns: number | null;
  p90_ns: number | null;
  p99_ns: number | null;
  histogram?: [number, number][];
}

function distOf(raw: RawMetric | undefined | null): Dist | null {
  if (!raw || !raw.count || raw.p50_ns == null) return null;
  const bins = (raw.histogram ?? []).map(([bin, count]) => {
    const [lo, hi] = binRangeNs(bin);
    return { lo: lo / NS_PER_MS, hi: hi / NS_PER_MS, count };
  });
  return {
    count: raw.count,
    min: raw.min_ns / NS_PER_MS,
    max: raw.max_ns / NS_PER_MS,
    mean: raw.mean_ns / NS_PER_MS,
    p50: raw.p50_ns / NS_PER_MS,
    p90: (raw.p90_ns ?? raw.p50_ns) / NS_PER_MS,
    p99: raw.p99_ns == null ? null : raw.p99_ns / NS_PER_MS,
    bins,
  };
}

interface RawSeriesRow {
  id: string;
  url: string;
  params: { target_region?: string };
  target: { instance_type: string; availability_zone_id: string };
  runs: number;
  oldest_run_started_at: string;
  newest_run_started_at: string;
  derivations: { ops_v1?: { counted_runs: number } };
}

interface RawSeries {
  id: string;
  runs: number;
  derivations: {
    ops_v1: {
      pool: { metrics: { tcp_rtt?: RawMetric; tls_rtt?: RawMetric } };
      newest_points?: {
        started_at: string;
        counted: boolean;
        metrics?: { tcp_rtt?: { p50_ns: number | null } };
      }[];
    };
  };
}

/** The boxes in the Regions' remote targets are c8i.2xlarge; prefer it so every source matches. */
const PREFERRED_INSTANCE = "c8i.2xlarge";

/** Picks one Series per directed Region pair from the benchmark's list. */
export function pickSeries(rows: RawSeriesRow[]): Map<string, RawSeriesRow> {
  const picked = new Map<string, RawSeriesRow>();
  for (const row of rows) {
    const from = regionOfAz(row.target.availability_zone_id)?.code;
    const to = row.params.target_region;
    if (!from || !to || !(row.derivations.ops_v1?.counted_runs ?? 0)) continue;
    const key = `${from}>${to}`;
    const current = picked.get(key);
    const score = (r: RawSeriesRow) => (r.target.instance_type === PREFERRED_INSTANCE ? 1e6 : 0) + r.runs;
    if (!current || score(row) > score(current)) picked.set(key, row);
  }
  return picked;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** Fetches the whole mesh from LedgerMath's API: the Series list, then each picked Series. */
export async function fetchMesh(onProgress?: (done: number, total: number, label: string) => void): Promise<Mesh> {
  const list = await getJson<{ series: RawSeriesRow[]; newest_run_started_at: string }>(BENCHMARK_URL);
  const picked = [...pickSeries(list.series).values()];
  const total = picked.length;
  let done = 0;
  onProgress?.(done, total, "series list");

  const pairs: Pair[] = [];
  const queue = picked.slice();
  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const series = await getJson<RawSeries>(row.url);
      const ops = series.derivations.ops_v1;
      const history = (ops.newest_points ?? [])
        .filter((point) => point.counted && point.metrics?.tcp_rtt?.p50_ns != null)
        .map((point) => ({ at: point.started_at, p50: point.metrics!.tcp_rtt!.p50_ns! / NS_PER_MS }))
        .sort((a, b) => a.at.localeCompare(b.at));
      pairs.push({
        from: regionOfAz(row.target.availability_zone_id)!.code,
        to: row.params.target_region!,
        seriesId: row.id,
        instanceType: row.target.instance_type,
        runs: series.runs,
        tcp_rtt: distOf(ops.pool.metrics.tcp_rtt),
        tls_rtt: distOf(ops.pool.metrics.tls_rtt),
        history,
      });
      done++;
      onProgress?.(done, total, `${pairs.at(-1)!.from} → ${pairs.at(-1)!.to}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const order = (code: string) => REGIONS.findIndex((region) => region.code === code);
  pairs.sort((a, b) => order(a.from) - order(b.from) || order(a.to) - order(b.to));
  return {
    source: "live",
    fetchedAt: new Date().toISOString(),
    oldestRunAt: picked.reduce((min, r) => (r.oldest_run_started_at < min ? r.oldest_run_started_at : min), "9999"),
    newestRunAt: list.newest_run_started_at,
    pairs,
  };
}

export function cachePath(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "lmesh", "mesh.json");
}

const CACHE_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export async function readCache(maxAgeMs = CACHE_MAX_AGE_MS): Promise<Mesh | null> {
  try {
    const mesh = (await Bun.file(cachePath()).json()) as Mesh;
    if (!Array.isArray(mesh.pairs) || !mesh.pairs.length) return null;
    if (Date.now() - Date.parse(mesh.fetchedAt) > maxAgeMs) return null;
    return { ...mesh, source: "cache" };
  } catch {
    return null;
  }
}

export async function writeCache(mesh: Mesh): Promise<void> {
  try {
    await Bun.write(cachePath(), JSON.stringify(mesh));
  } catch {
    // A read-only home is fine: the next start fetches again.
  }
}

export async function loadSnapshot(): Promise<Mesh> {
  const snapshot = (await import("../data/snapshot.json", { with: { type: "json" } })).default as unknown as Mesh;
  return { ...snapshot, source: "snapshot" };
}

/** Looks up a directed pair. */
export function pairOf(mesh: Mesh, from: string, to: string): Pair | undefined {
  return mesh.pairs.find((pair) => pair.from === from && pair.to === to);
}

/**
 * A round trip drawn from a distribution: a bin picked by its count, then a point inside it,
 * kept within the pool's observed min and max. `random` is [0, 1).
 */
export function sampleRtt(dist: Dist, random: () => number = Math.random): number {
  const total = dist.bins.reduce((sum, bin) => sum + bin.count, 0);
  if (!total) return dist.p50;
  let pick = random() * total;
  for (const bin of dist.bins) {
    pick -= bin.count;
    if (pick < 0) {
      const value = bin.lo + random() * (bin.hi - bin.lo);
      return Math.min(dist.max, Math.max(dist.min, value));
    }
  }
  return dist.p50;
}

/** The p99 to show: LedgerMath's when it has one, else the pool's max (marked by the caller). */
export function tailOf(dist: Dist): { value: number; exact: boolean } {
  return dist.p99 == null ? { value: dist.max, exact: false } : { value: dist.p99, exact: true };
}
