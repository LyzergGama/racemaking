import { GEO_LIMITS, asBoundary, asGate, asLine, gateHint, layoutHint, parseGeoJsonText, type GeoGeometry, type GeoLine, type GeoMultiPolygon, type GeoPolygon, type Result } from "./geometry";
import { DISCIPLINES, isDiscipline, type Discipline } from "./model";
import { LIMITS, type Raw } from "./schema";

export const LAYOUT_KINDS = ["closed_circuit", "point_to_point"] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];
export const DIRECTIONS = ["clockwise", "counterclockwise", "forward"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const isLayoutKind = (v: unknown): v is LayoutKind => (LAYOUT_KINDS as readonly unknown[]).includes(v);
export const isDirection = (v: unknown): v is Direction => (DIRECTIONS as readonly unknown[]).includes(v);
/** Which directions a layout kind accepts (mirrors track_geometry_problem). */
export const directionsFor = (k: LayoutKind): readonly Direction[] => (k === "closed_circuit" ? ["clockwise", "counterclockwise"] : ["forward"]);

const E = (k: string) => `admin.venues.geo.err.${k}`;
const squash = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
const failAt = (error: string, field: string): { ok: false; error: string; field: string } => ({ ok: false, error, field });
type Failure = { ok: false; error: string; field?: string };

export function parseBoundaryInput(raw: Raw): { ok: true; data: { geojson: GeoPolygon | GeoMultiPolygon; notes: string | null } } | Failure {
  const g = parseGeoJsonText(raw.geojson ?? "");
  if (!g.ok) return failAt(g.error, "geojson");
  const b = asBoundary(g.data);
  if (!b.ok) return failAt(b.error, "geojson");
  const notes = (raw.notes ?? "").trim();
  if (notes.length > 1000) return failAt("admin.venues.err.note", "notes");
  return { ok: true, data: { geojson: b.data, notes: notes === "" ? null : notes } };
}

export type TrackInput = {
  name: string; description: string | null; discipline: Discipline | null; layout_kind: LayoutKind; direction: Direction;
  layout: GeoLine; start_finish_line: GeoLine | null; finish_line: GeoLine | null;
};
function optionalGate(text: string | undefined, field: string): Result<GeoLine | null> | Failure {
  if ((text ?? "").trim() === "") return { ok: true, data: null };
  const g = parseGeoJsonText(text ?? "");
  if (!g.ok) return failAt(g.error, field);
  const l = asGate(g.data);
  if (!l.ok) return failAt(l.error, field);
  const hint = gateHint(l.data.coordinates);
  return hint ? failAt(hint, field) : l;
}
export function parseTrackInput(raw: Raw): { ok: true; data: TrackInput } | Failure {
  const name = squash(raw.name);
  if (name === "" || name.length > LIMITS.name) return failAt("admin.venues.err.name", "name");
  const description = (raw.description ?? "").trim();
  if (description.length > LIMITS.description) return failAt("admin.venues.err.description", "description");
  const discipline = raw.discipline ?? "";
  if (discipline !== "" && !isDiscipline(discipline)) return failAt("admin.venues.err.discipline", "discipline");
  if (!isLayoutKind(raw.layoutKind)) return failAt(E("kind"), "layoutKind");
  if (!isDirection(raw.direction) || !directionsFor(raw.layoutKind).includes(raw.direction)) return failAt(E("direction"), "direction");
  const lg = parseGeoJsonText(raw.layout ?? "");
  if (!lg.ok) return failAt(lg.error, "layout");
  const layout = asLine(lg.data, GEO_LIMITS.layoutMinVertices);
  if (!layout.ok) return failAt(layout.error, "layout");
  const hint = layoutHint(layout.data.coordinates);
  if (hint) return failAt(hint, "layout");
  const sf = optionalGate(raw.startFinish, "startFinish");
  if (!sf.ok) return sf;
  const fin = optionalGate(raw.finish, "finish");
  if (!fin.ok) return fin;
  if (raw.layoutKind === "closed_circuit" && fin.data) return failAt(E("finishOnCircuit"), "finish");
  return { ok: true, data: {
    name, description: description === "" ? null : description, discipline: discipline === "" ? null : (discipline as Discipline), layout_kind: raw.layoutKind, direction: raw.direction,
    layout: layout.data, start_finish_line: sf.data, finish_line: fin.data,
  } };
}
export type { GeoGeometry };
export { DISCIPLINES };
