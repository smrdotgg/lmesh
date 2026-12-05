/** The AWS Regions LedgerMath's mesh measures, with where each one is on the map. */
export interface Region {
  code: string;
  /** Short city name for labels. */
  city: string;
  /** The AZ id prefix LedgerMath's boxes in this Region report, e.g. `use1` for `use1-az1`. */
  azPrefix: string;
  lat: number;
  lon: number;
  /** Where the map label goes, in cells from the marker, and which way it runs from there. */
  label: { dx: number; dy: number; align: "left" | "right" };
}

export const REGIONS: readonly Region[] = [
  { code: "us-west-2", city: "Oregon", azPrefix: "usw2", lat: 45.84, lon: -119.7, label: { dx: -2, dy: -1, align: "right" } },
  { code: "us-east-2", city: "Ohio", azPrefix: "use2", lat: 39.96, lon: -83.0, label: { dx: -2, dy: -1, align: "right" } },
  { code: "us-east-1", city: "N. Virginia", azPrefix: "use1", lat: 39.04, lon: -77.49, label: { dx: 2, dy: 1, align: "left" } },
  { code: "eu-west-1", city: "Ireland", azPrefix: "euw1", lat: 53.35, lon: -6.26, label: { dx: -2, dy: -1, align: "right" } },
  { code: "eu-central-1", city: "Frankfurt", azPrefix: "euc1", lat: 50.11, lon: 8.68, label: { dx: 2, dy: 1, align: "left" } },
  { code: "ap-southeast-1", city: "Singapore", azPrefix: "apse1", lat: 1.35, lon: 103.82, label: { dx: 2, dy: 1, align: "left" } },
  { code: "ap-northeast-1", city: "Tokyo", azPrefix: "apne1", lat: 35.68, lon: 139.69, label: { dx: 2, dy: -1, align: "left" } },
];

const byCode = new Map(REGIONS.map((region) => [region.code, region]));
const byAz = new Map(REGIONS.map((region) => [region.azPrefix, region]));

export function regionByCode(code: string): Region | undefined {
  return byCode.get(code);
}

/** The Region an AZ id like `use2-az3` is in. */
export function regionOfAz(azId: string): Region | undefined {
  return byAz.get(azId.split("-")[0] ?? "");
}

const EARTH_RADIUS_KM = 6371;

/** Light in optical fiber covers about 200 km a millisecond (c over a refractive index of ~1.5). */
export const FIBER_KM_PER_MS = 200;

/**
 * The napkin-math floor for a round trip between two Regions: there and back along the great
 * circle at the speed of light in fiber. Real cables are longer, and routers add their time.
 */
export function fiberFloorMs(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return (2 * distanceKm(a, b)) / FIBER_KM_PER_MS;
}

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}
