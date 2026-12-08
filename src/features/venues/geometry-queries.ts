import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { isDiscipline, isLifecycle, isLinkKind, isVerification, type Discipline, type LinkKind, type VenueLifecycle, type VenueVerification } from "./model";
import type { GeoGeometry, GeoLine, GeoMultiPolygon, GeoPolygon } from "./geometry";
import { isDirection, isLayoutKind, type Direction, type LayoutKind } from "./geometry-schema";
import type { VenueAuditEntry, VenueLink } from "./queries";

export type BoundaryDetail = {
  id: string; venue_id: string; geometry: GeoPolygon | GeoMultiPolygon; area_m2: number | null; notes: string | null;
  lifecycle_status: VenueLifecycle; verification_status: VenueVerification; verified_at: string | null; created_at: string; updated_at: string;
  review_blockers: string[]; approval_blockers: string[]; links: VenueLink[];
};
export type TrackDetail = {
  id: string; venue_id: string; slug: string; name: string; description: string | null; discipline: Discipline | null; layout_kind: LayoutKind; direction: Direction;
  layout: GeoLine; start_finish_line: GeoLine | null; finish_line: GeoLine | null; layout_length_m: number | null;
  lifecycle_status: VenueLifecycle; verification_status: VenueVerification; verified_at: string | null; created_at: string; updated_at: string;
  review_blockers: string[]; approval_blockers: string[]; links: VenueLink[];
};
export type GeometryAuditEntry = VenueAuditEntry & { subject: "boundary" | "track_configuration"; track_configuration_id: string | null };
type Row = Record<string, unknown>;
const strOrNull = (v: unknown) => (typeof v === "string" ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isObj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown): GeoLine | null => (isObj(v) && v.type === "LineString" && Array.isArray(v.coordinates) ? (v as unknown as GeoLine) : null);
const poly = (v: unknown): GeoPolygon | GeoMultiPolygon | null => (isObj(v) && (v.type === "Polygon" || v.type === "MultiPolygon") && Array.isArray(v.coordinates) ? (v as unknown as GeoPolygon | GeoMultiPolygon) : null);
const links = (v: unknown): VenueLink[] => (Array.isArray(v) ? v : []).filter((r): r is Row => isObj(r) && isLinkKind(r.kind)).map((r) => ({
  id: String(r.id), kind: r.kind as LinkKind, url: String(r.url), label: strOrNull(r.label), note: strOrNull(r.note), created_at: String(r.created_at),
}));

/** The RPC returns GeoJSON built by PostGIS plus the database's own list of what still blocks review/approval. A row that fails to parse is dropped, never guessed. */
export function toBoundary(r: unknown): BoundaryDetail | null {
  if (!isObj(r) || !isLifecycle(r.lifecycle_status) || !isVerification(r.verification_status)) return null;
  const g = poly(r.geometry);
  if (!g) return null;
  return { id: String(r.id), venue_id: String(r.venue_id), geometry: g, area_m2: typeof r.area_m2 === "number" ? r.area_m2 : null, notes: strOrNull(r.notes),
    lifecycle_status: r.lifecycle_status, verification_status: r.verification_status, verified_at: strOrNull(r.verified_at), created_at: String(r.created_at), updated_at: String(r.updated_at),
    review_blockers: strs(r.review_blockers), approval_blockers: strs(r.approval_blockers), links: links(r.links) };
}
export function toTrack(r: unknown): TrackDetail | null {
  if (!isObj(r) || !isLifecycle(r.lifecycle_status) || !isVerification(r.verification_status) || !isLayoutKind(r.layout_kind) || !isDirection(r.direction)) return null;
  const layout = line(r.layout);
  if (!layout) return null;
  return { id: String(r.id), venue_id: String(r.venue_id), slug: String(r.slug), name: String(r.name), description: strOrNull(r.description), discipline: isDiscipline(r.discipline) ? r.discipline : null,
    layout_kind: r.layout_kind, direction: r.direction, layout, start_finish_line: line(r.start_finish_line), finish_line: line(r.finish_line), layout_length_m: typeof r.layout_length_m === "number" ? r.layout_length_m : null,
    lifecycle_status: r.lifecycle_status, verification_status: r.verification_status, verified_at: strOrNull(r.verified_at), created_at: String(r.created_at), updated_at: String(r.updated_at),
    review_blockers: strs(r.review_blockers), approval_blockers: strs(r.approval_blockers), links: links(r.links) };
}

export async function getVenueGeometry(venueId: string): Promise<{ boundary: BoundaryDetail | null; tracks: TrackDetail[]; failed: boolean }> {
  if (!idSchema.safeParse(venueId).success) return { boundary: null, tracks: [], failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_get_venue_geometry", { p_venue_id: venueId });
  if (error || !isObj(data)) return { boundary: null, tracks: [], failed: true };
  const tracks = (Array.isArray(data.track_configurations) ? data.track_configurations : []).map(toTrack).filter((t): t is TrackDetail => t !== null);
  const rawCount = Array.isArray(data.track_configurations) ? data.track_configurations.length : 0;
  // A present row that cannot be read is a failure to show, not an empty list.
  return { boundary: toBoundary(data.boundary), tracks, failed: (data.boundary != null && toBoundary(data.boundary) === null) || tracks.length !== rawCount };
}

export async function getGeometryAudit(venueId: string): Promise<{ entries: GeometryAuditEntry[]; failed: boolean }> {
  if (!idSchema.safeParse(venueId).success) return { entries: [], failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.from("venue_geometry_audit")
    .select("id, subject, track_configuration_id, action, actor_id, from_lifecycle, to_lifecycle, from_verification, to_verification, note, changes, created_at")
    .eq("venue_id", venueId).order("id", { ascending: false }).limit(200);
  if (error || !data) return { entries: [], failed: true };
  const rows = data as Row[];
  const ids = [...new Set(rows.map((r) => r.actor_id).filter((x): x is string => typeof x === "string"))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: people } = await supabase.from("profiles_public").select("id, username").in("id", ids);
    for (const p of (people ?? []) as Row[]) names.set(String(p.id), String(p.username));
  }
  return { failed: false, entries: rows.filter((r) => r.subject === "boundary" || r.subject === "track_configuration").map((r) => ({
    id: Number(r.id), subject: r.subject as GeometryAuditEntry["subject"], track_configuration_id: strOrNull(r.track_configuration_id), action: String(r.action),
    actor: typeof r.actor_id === "string" ? (names.get(r.actor_id) ?? null) : null,
    from_lifecycle: isLifecycle(r.from_lifecycle) ? r.from_lifecycle : null, to_lifecycle: isLifecycle(r.to_lifecycle) ? r.to_lifecycle : null,
    from_verification: isVerification(r.from_verification) ? r.from_verification : null, to_verification: isVerification(r.to_verification) ? r.to_verification : null,
    note: strOrNull(r.note), changes: (isObj(r.changes) ? r.changes : {}) as VenueAuditEntry["changes"], created_at: String(r.created_at),
  })) };
}
export type { GeoGeometry };
