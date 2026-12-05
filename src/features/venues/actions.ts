"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { mapVenueError } from "./errors";
import { isLifecycle, isVerification } from "./model";
import { parseLinkInput, parseReason, parseVenueInput } from "./schema";

/**
 * M6-A admin actions: thin wrappers over the admin_* RPCs. The administrator check here is a convenience (clear error, no wasted call);
 * the RPCs re-check it, and the tables have no client write grants. Nothing uses a service-role key.
 */
export type VenueFormState = { error?: string; field?: string; ok?: boolean };
const raw = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return { supabase, admin: data?.role === "admin" };
}
const FORBIDDEN: VenueFormState = { error: "admin.venues.err.forbidden" };
const NOT_FOUND: VenueFormState = { error: "admin.venues.err.notFound" };
function refresh(id?: string) { revalidatePath("/admin/venues"); if (id) { revalidatePath(`/admin/venues/${id}`); revalidatePath(`/admin/venues/${id}/edit`); } }
/** The form posts every discipline checkbox under one name; fold them into the comma list the parser reads. */
const withDisciplines = (fd: FormData) => ({ ...raw(fd), disciplines: fd.getAll("disciplines").filter((v) => typeof v === "string").join(",") });

export async function createVenue(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const p = parseVenueInput(withDisciplines(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const { data, error } = await supabase.rpc("admin_create_venue", { p_data: p.data });
  if (error || !data) return { error: mapVenueError(error), field: error?.code === "23505" ? "name" : undefined };
  refresh();
  redirect(`/admin/venues/${data}`);
}

export async function updateVenue(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const id = str(fd, "id");
  if (!idSchema.safeParse(id).success) return NOT_FOUND;
  const p = parseVenueInput(withDisciplines(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const { error } = await supabase.rpc("admin_update_venue", { p_id: id, p_data: p.data });
  if (error) return { error: mapVenueError(error), field: error.code === "23505" ? "name" : undefined };
  refresh(id);
  redirect(`/admin/venues/${id}`);
}

export async function setLifecycle(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const id = str(fd, "id"), to = str(fd, "to");
  if (!idSchema.safeParse(id).success) return NOT_FOUND;
  if (!isLifecycle(to)) return { error: "admin.venues.err.transition" };
  const reason = parseReason(str(fd, "note"));
  if (!reason.ok) return { error: reason.error, field: reason.field };
  const { error } = await supabase.rpc("admin_set_venue_lifecycle", { p_id: id, p_to: to, p_note: reason.data });
  if (error) return { error: mapVenueError(error), field: error.message?.toLowerCase().includes("reason") ? "note" : undefined };
  refresh(id);
  return { ok: true };
}

export async function setVerification(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const id = str(fd, "id"), level = str(fd, "level");
  if (!idSchema.safeParse(id).success) return NOT_FOUND;
  if (!isVerification(level)) return { error: "admin.venues.err.rejected" };
  const reason = parseReason(str(fd, "note"));
  if (!reason.ok) return { error: reason.error, field: reason.field };
  const { error } = await supabase.rpc("admin_set_venue_verification", { p_id: id, p_level: level, p_note: reason.data });
  if (error) return { error: mapVenueError(error) };
  refresh(id);
  return { ok: true };
}

export async function addLink(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const id = str(fd, "id");
  if (!idSchema.safeParse(id).success) return NOT_FOUND;
  const p = parseLinkInput(raw(fd));
  if (!p.ok) return { error: p.error, field: p.field };
  const { error } = await supabase.rpc("admin_add_venue_link", { p_venue_id: id, p_kind: p.data.kind, p_url: p.data.url, p_label: p.data.label, p_note: p.data.note });
  if (error) return { error: mapVenueError(error), field: error.code === "23505" ? "url" : undefined };
  refresh(id);
  return { ok: true };
}

export async function removeLink(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const { supabase, admin } = await requireAdmin();
  if (!admin) return FORBIDDEN;
  const id = str(fd, "id"), linkId = str(fd, "linkId");
  if (!idSchema.safeParse(id).success || !idSchema.safeParse(linkId).success) return NOT_FOUND;
  const { error } = await supabase.rpc("admin_remove_venue_link", { p_link_id: linkId });
  if (error) return { error: mapVenueError(error) };
  refresh(id);
  return { ok: true };
}
