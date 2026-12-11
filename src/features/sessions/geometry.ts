import { asBoundary, asLine, type GeoLine, type GeoMultiPolygon, type GeoPolygon } from "@/features/venues/geometry";
import type { PreviewData } from "@/features/venues/GeoPreview";

/** The public projection returned by get_session_venue_geometry (ADR 0013). It never carries evidence, notes, audit data or private points. */
export type SessionTrackGeometry = {
  name: string; discipline: string | null; layoutKind: string; direction: string; lengthM: number | null;
  layout: GeoLine; startFinish: GeoLine; finish: GeoLine | null;
};
export type SessionGeometry = { venue: { name: string; province: string }; boundary: GeoPolygon | GeoMultiPolygon | null; track: SessionTrackGeometry | null };

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

function parseTrack(raw: unknown): SessionTrackGeometry | null {
  const o = obj(raw); if (!o) return null;
  const name = text(o.name), kind = text(o.layout_kind, 40), direction = text(o.direction, 40);
  const layout = obj(o.layout), sf = obj(o.start_finish_line);
  if (!name || !kind || !direction || !layout || !sf) return null;
  const l = asLine(layout), g = asLine(sf, 2, 2);
  if (!l.ok || !g.ok) return null;
  let finish: GeoLine | null = null;
  if (o.finish_line !== null && o.finish_line !== undefined) {
    const f = obj(o.finish_line); const r = f ? asLine(f, 2, 2) : null;
    if (!r || !r.ok) return null; // a malformed gate hides the whole layout rather than drawing a guess
    finish = r.data;
  }
  return {
    name, discipline: text(o.discipline, 40), layoutKind: kind, direction,
    lengthM: typeof o.length_m === "number" && Number.isFinite(o.length_m) && o.length_m > 0 ? o.length_m : null,
    layout: l.data, startFinish: g.data, finish,
  };
}

/** Strict, fail-closed parse. Anything malformed is dropped (never repaired, never approximated); null means "nothing to draw". */
export function parseSessionGeometry(raw: unknown): SessionGeometry | null {
  const o = obj(raw); if (!o) return null;
  const v = obj(o.venue); const name = v ? text(v.name, 120) : null;
  if (!v || !name) return null;
  let boundary: SessionGeometry["boundary"] = null;
  const b = obj(o.boundary);
  if (b) { const r = asBoundary(b); if (r.ok) boundary = r.data; }
  const track = parseTrack(o.track);
  if (!boundary && !track) return null;
  return { venue: { name, province: text(v.province, 120) ?? "" }, boundary, track };
}

/** Same shape the admin map uses, so the stored geometry is drawn exactly as stored. */
export function toPreviewData(g: SessionGeometry): PreviewData {
  return {
    boundary: g.boundary,
    tracks: g.track ? [{ id: "session-track", name: g.track.name, layout: g.track.layout, gates: [g.track.startFinish, ...(g.track.finish ? [g.track.finish] : [])], active: true }] : [],
  };
}
