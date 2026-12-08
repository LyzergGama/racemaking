/**
 * Pure GeoJSON helpers for M6-B. These pre-check what an administrator types or draws so mistakes show up before a round trip.
 * They NEVER repair or invent geometry, and they are not the authority: PostGIS validity, gate crossing and boundary containment are enforced in the database.
 */
export type Position = [number, number];
export type GeoPolygon = { type: "Polygon"; coordinates: Position[][] };
export type GeoMultiPolygon = { type: "MultiPolygon"; coordinates: Position[][][] };
export type GeoLine = { type: "LineString"; coordinates: Position[] };
export type GeoGeometry = GeoPolygon | GeoMultiPolygon | GeoLine;
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Mirrors the limits in 20261207000001_venue_boundaries_track_configurations.sql. */
export const GEO_LIMITS = { text: 1_000_000, boundaryVertices: 5000, layoutMinVertices: 4, layoutMaxVertices: 20000, layoutMinM: 100, layoutMaxM: 100_000, gateMinM: 2, gateMaxM: 100, maxConfigs: 30 } as const;
const E = (k: string) => `admin.venues.geo.err.${k}`;
const fail = (k: string): { ok: false; error: string } => ({ ok: false, error: E(k) });

export function isPosition(p: unknown): p is Position {
  return Array.isArray(p) && p.length >= 2 && typeof p[0] === "number" && typeof p[1] === "number" && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && p[0] >= -180 && p[0] <= 180 && p[1] >= -90 && p[1] <= 90;
}
const xy = (p: unknown): Position => { const a = p as number[]; return [a[0], a[1]]; };
const samePoint = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];

/** Text -> value. Accepts a bare geometry, a Feature, or a FeatureCollection with exactly one feature (what drawing tools export). */
export function parseGeoJsonText(text: string): Result<Record<string, unknown>> {
  const s = text.trim();
  if (s === "") return fail("geojsonEmpty");
  if (s.length > GEO_LIMITS.text) return fail("geojsonSize");
  let v: unknown;
  try { v = JSON.parse(s); } catch { return fail("geojson"); }
  return unwrap(v);
}
function unwrap(v: unknown): Result<Record<string, unknown>> {
  if (!v || typeof v !== "object") return fail("geojson");
  const o = v as Record<string, unknown>;
  if (o.type === "Feature") return unwrap(o.geometry);
  if (o.type === "FeatureCollection") return Array.isArray(o.features) && o.features.length === 1 ? unwrap(o.features[0]) : fail("geojsonOne");
  if (typeof o.type !== "string" || !Array.isArray(o.coordinates)) return fail("geojson");
  if ("crs" in o) return fail("geojsonCrs");
  return { ok: true, data: o };
}

const ringOk = (r: unknown): r is Position[] => Array.isArray(r) && r.length >= 4 && r.every(isPosition) && samePoint(xy(r[0]), xy(r[r.length - 1]));
const clean = (r: Position[]): Position[] => r.map(xy);

export function asBoundary(v: Record<string, unknown>): Result<GeoPolygon | GeoMultiPolygon> {
  if (v.type === "Polygon") {
    const rings = v.coordinates as unknown[];
    if (!rings.length || !rings.every(ringOk)) return fail("polygonRing");
    const n = (rings as Position[][]).reduce((a, r) => a + r.length, 0);
    if (n > GEO_LIMITS.boundaryVertices) return fail("polygonVertices");
    return { ok: true, data: { type: "Polygon", coordinates: (rings as Position[][]).map(clean) } };
  }
  if (v.type === "MultiPolygon") {
    const polys = v.coordinates as unknown[];
    if (!polys.length || !polys.every((p) => Array.isArray(p) && p.length > 0 && p.every(ringOk))) return fail("polygonRing");
    const n = (polys as Position[][][]).reduce((a, p) => a + p.reduce((b, r) => b + r.length, 0), 0);
    if (n > GEO_LIMITS.boundaryVertices) return fail("polygonVertices");
    return { ok: true, data: { type: "MultiPolygon", coordinates: (polys as Position[][][]).map((p) => p.map(clean)) } };
  }
  return fail("notPolygon");
}

export function asLine(v: Record<string, unknown>, min = 2, max: number = GEO_LIMITS.layoutMaxVertices): Result<GeoLine> {
  if (v.type !== "LineString") return fail("notLine");
  const c = v.coordinates as unknown[];
  if (!c.every(isPosition)) return fail("coordinates");
  if (c.length < min || c.length > max) return fail(min === 2 && max === 2 ? "gatePoints" : "layoutVertices");
  return { ok: true, data: { type: "LineString", coordinates: (c as Position[]).map(xy) } };
}
export const asGate = (v: Record<string, unknown>) => asLine(v, 2, 2);

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;
export function distanceM(a: Position, b: Position): number {
  const dLat = rad(b[1] - a[1]), dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const lineLengthM = (c: Position[]) => c.slice(1).reduce((s, p, i) => s + distanceM(c[i], p), 0);
export const isClosed = (c: Position[]) => c.length >= 4 && samePoint(c[0], c[c.length - 1]);

/** Shoelace over lon/lat (fine at track scale). Positive = counterclockwise on a north-up map. */
export function ringOrientation(c: Position[]): "clockwise" | "counterclockwise" {
  let a = 0;
  for (let i = 0; i < c.length - 1; i++) a += c[i][0] * c[i + 1][1] - c[i + 1][0] * c[i][1];
  return a > 0 ? "counterclockwise" : "clockwise";
}
/** The direction the drawn order of a closed layout implies. Used to pre-fill the form; the administrator still declares it and the database cross-checks. */
export const impliedDirection = (c: Position[]) => (isClosed(c) ? ringOrientation(c) : "forward");

export function boundsOf(g: GeoGeometry): [number, number, number, number] | null {
  const pts: Position[] = g.type === "LineString" ? g.coordinates : g.type === "Polygon" ? g.coordinates.flat() : g.coordinates.flat(2);
  if (!pts.length) return null;
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
export const vertexCount = (g: GeoGeometry) => (g.type === "LineString" ? g.coordinates.length : g.type === "Polygon" ? g.coordinates.flat().length : g.coordinates.flat(2).length);

/** Client-side hint only. Mirrors the layout/gate size rules; crossing, validity and containment are checked by PostGIS. */
export function layoutHint(line: Position[]): string | null {
  if (line.length < GEO_LIMITS.layoutMinVertices) return E("layoutVertices");
  const len = lineLengthM(line);
  return len < GEO_LIMITS.layoutMinM || len > GEO_LIMITS.layoutMaxM ? E("layoutLength") : null;
}
export function gateHint(g: Position[]): string | null {
  const len = g.length === 2 ? distanceM(g[0], g[1]) : NaN;
  return !(len >= GEO_LIMITS.gateMinM && len <= GEO_LIMITS.gateMaxM) ? E("gateLength") : null;
}

/** Equirectangular projection for the schematic preview: x east, y south, scaled to fit a w*h box with padding. */
export function projector(b: [number, number, number, number], w: number, h: number, pad = 12) {
  const k = Math.cos(rad((b[1] + b[3]) / 2));
  const spanX = Math.max((b[2] - b[0]) * k, 1e-9), spanY = Math.max(b[3] - b[1], 1e-9);
  const s = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const ox = (w - spanX * s) / 2, oy = (h - spanY * s) / 2;
  return (p: Position): [number, number] => [ox + (p[0] - b[0]) * k * s, oy + (b[3] - p[1]) * s];
}

/* ---- closed-circuit drawing (M6-B editor). Pure so the closing rule is testable without a map. ---- */
/** Minimum distinct vertices before a circuit may be closed (3 distinct + the closing copy = the 4 points the database requires). */
export const MIN_CIRCUIT_VERTICES = 3;
/** Closes a circuit by appending a copy of the START coordinate as the final coordinate. Returns null while there are too few vertices. */
export function closeCircuit(draft: Position[]): GeoLine | null {
  if (draft.length < MIN_CIRCUIT_VERTICES) return null;
  return { type: "LineString", coordinates: [...draft.map(xy), xy(draft[0])] };
}
export const pixelDistance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
/**
 * After a vertex of an already closed circuit is dragged, keep it closed: if START moved the FINISH follows it, otherwise START follows the moved FINISH.
 * Open or too-short input is returned unchanged (point-to-point layouts are never touched).
 */
export function keepClosed(prev: Position[] | null, next: Position[]): Position[] {
  if (!prev || !isClosed(prev) || next.length < 4 || isClosed(next)) return next;
  const out = next.map(xy);
  if (!samePoint(out[0], prev[0])) out[out.length - 1] = out[0];
  else out[0] = out[out.length - 1];
  return out;
}
