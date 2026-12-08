"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { geometryDetail, mapGeometryError } from "./geometry-errors";
import { parseBoundaryInput, parseTrackInput } from "./geometry-schema";
import { isLifecycle, isVerification } from "./model";
import { parseLinkInput, parseReason } from "./schema";

/**
 * M6-B admin actions: thin wrappers over the admin_* geometry RPCs. The administrator check is a convenience; the RPCs re-check it,
 * the tables have no client write grants, and no service-role key is used. The database enforces geometry validity, containment and approval gates.
 */
export type GeoFormState = { error?: string; field?: string; detail?: string; ok?: boolean };
const raw = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const FORBIDDEN: GeoFormState = { error: "admin.venues.err.forbidden" };
const NOT_FOUND: GeoFormState = { error: "admin.venues.err.notFound" };
const SUBJECTS = ["boundary", "track"] as const;
type Subject = (typeof SUBJECTS)[number];
const isSubject = (v: string): v is Subject => (SUBJECTS as readonly string[]).includes(v);
const RPC = {
  boundary: { lifecycle: "admin_set_boundary_lifecycle", verification: "admin_set_boundary_verification", add: "admin_add_boundary_link", remove: "admin_remove_boundary_link", subjectKey: "p_boundary_id" },
  track: { lifecycle: "admin_set_track_lifecycle", verification: "admin_set_track_verification", add: "admin_add_track_link", remove: "admin_remove_track_link", subjectKey: "p_track_id" },
} as const;

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return { supabase, admin: data?.role === "admin" };
}
function refresh(venueId: string, trackId?: string) {
  revalidatePath("/admin/venues"); revalidatePath(`/admin/venues/${venueId}`);
  if (trackId) { revalidatePath(`/admin/venues/${venueId}/tracks/${trackId}`); revalidatePath(`/admin/venues/${venueId}/tracks/${trackId}/edit`); }
}
const fromError = (error: { code?: string; message?: string }, field?: string): GeoFormState => ({ error: mapGeometryError(error), detail: geometryDetail(error), field });

export async function saveBoundary(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const venueId = str(fd, "venueId"), boundaryId = str(fd, "boundaryId");
  if (!idSchema.safeParse(venueId).success || (boundaryId !== "" && !idSchema.safeParse(boundaryId).success)) return NOT_FOUND;
  const p = parseBoundaryInput(raw(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const { error } = boundaryId === ""
    ? await supabase.rpc("admin_create_venue_boundary", { p_venue_id: venueId, p_geojson: p.data.geojson, p_notes: p.data.notes })
    : await supabase.rpc("admin_update_venue_boundary", { p_id: boundaryId, p_geojson: p.data.geojson, p_notes: p.data.notes });
  if (error) return fromError(error, "geojson");
  refresh(venueId);
  redirect(`/admin/venues/${venueId}`);
}

export async function saveTrack(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const venueId = str(fd, "venueId"), trackId = str(fd, "trackId");
  if (!idSchema.safeParse(venueId).success || (trackId !== "" && !idSchema.safeParse(trackId).success)) return NOT_FOUND;
  const p = parseTrackInput(raw(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const payload = { name: p.data.name, description: p.data.description, discipline: p.data.discipline, layout_kind: p.data.layout_kind, direction: p.data.direction,
    layout: p.data.layout, start_finish_line: p.data.start_finish_line, finish_line: p.data.finish_line };
  if (trackId === "") {
    const { data, error } = await supabase.rpc("admin_create_track_configuration", { p_venue_id: venueId, p_data: payload });
    if (error || !data) return fromError(error ?? {}, error?.code === "23505" ? "name" : "layout");
    refresh(venueId, String(data));
    redirect(`/admin/venues/${venueId}/tracks/${data}`);
  }
  const { error } = await supabase.rpc("admin_update_track_configuration", { p_id: trackId, p_data: payload });
  if (error) return fromError(error, error.code === "23505" ? "name" : "layout");
  refresh(venueId, trackId);
  redirect(`/admin/venues/${venueId}/tracks/${trackId}`);
}

/** Shared by the boundary and track panels: `subject` picks the RPC family, `id` is the boundary or configuration, `venueId` is only used to refresh pages. */
function parseTarget(fd: FormData): { subject: Subject; id: string; venueId: string; trackId?: string } | null {
  const subject = str(fd, "subject"), id = str(fd, "id"), venueId = str(fd, "venueId");
  if (!isSubject(subject) || !idSchema.safeParse(id).success || !idSchema.safeParse(venueId).success) return null;
  return { subject, id, venueId, trackId: subject === "track" ? id : undefined };
}
export async function setGeoLifecycle(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const t = parseTarget(fd), to = str(fd, "to");
  if (!t) return NOT_FOUND;
  if (!isLifecycle(to)) return { error: "admin.venues.err.transition" };
  const reason = parseReason(str(fd, "note"));
  if (!reason.ok) return { error: reason.error, field: reason.field };
  const { error } = await supabase.rpc(RPC[t.subject].lifecycle, { p_id: t.id, p_to: to, p_note: reason.data });
  if (error) return fromError(error, error.message?.toLowerCase().includes("reason") ? "note" : undefined);
  refresh(t.venueId, t.trackId);
  return { ok: true };
}
export async function setGeoVerification(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const t = parseTarget(fd), level = str(fd, "level");
  if (!t) return NOT_FOUND;
  if (!isVerification(level)) return { error: "admin.venues.err.rejected" };
  const reason = parseReason(str(fd, "note"));
  if (!reason.ok) return { error: reason.error, field: reason.field };
  const { error } = await supabase.rpc(RPC[t.subject].verification, { p_id: t.id, p_level: level, p_note: reason.data });
  if (error) return fromError(error);
  refresh(t.venueId, t.trackId);
  return { ok: true };
}
export async function addGeoLink(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const t = parseTarget(fd);
  if (!t) return NOT_FOUND;
  const p = parseLinkInput(raw(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const args = { [RPC[t.subject].subjectKey]: t.id, p_kind: p.data.kind, p_url: p.data.url, p_label: p.data.label, p_note: p.data.note };
  const { error } = await supabase.rpc(RPC[t.subject].add, args as never);
  if (error) return fromError(error, error.code === "23505" ? "url" : undefined);
  refresh(t.venueId, t.trackId);
  return { ok: true };
}
export async function removeGeoLink(_prev: GeoFormState, fd: FormData): Promise<GeoFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const t = parseTarget(fd), linkId = str(fd, "linkId");
  if (!t || !idSchema.safeParse(linkId).success) return NOT_FOUND;
  const { error } = await supabase.rpc(RPC[t.subject].remove, { p_link_id: linkId });
  if (error) return fromError(error);
  refresh(t.venueId, t.trackId);
  return { ok: true };
}
