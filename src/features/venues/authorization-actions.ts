"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { mapAuthorizationError, parseAuthorizationInput } from "./authorization";
import type { VenueFormState } from "./actions";

/**
 * Creates the M1 session authorization (approved_venues row) for an APPROVED catalogue venue. A thin wrapper over
 * admin_create_session_venue: the administrator check here is a convenience (clear error, no wasted call); the RPC re-checks the role,
 * the catalogue state, the boundary, the location and discipline/category compatibility. approved_venues has no client write grant and
 * nothing here uses a service-role key. The catalogue is never written by this action.
 */
const raw = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
export async function createSessionVenue(_prev: VenueFormState, fd: FormData): Promise<VenueFormState> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (me?.role !== "admin") return { error: "admin.venues.err.forbidden" };
  const id = String(fd.get("id") ?? "");
  if (!idSchema.safeParse(id).success) return { error: "admin.venues.err.notFound" };
  // The checkboxes post one `categories` entry each; fold them into the comma list the parser reads.
  const categories = fd.getAll("categories").filter((v) => typeof v === "string").join(",");
  const p = parseAuthorizationInput({ ...raw(fd), categories });
  if (!p.ok) return { error: p.error, field: p.field };
  const { error } = await supabase.rpc("admin_create_session_venue", {
    p_venue_id: id, p_operator_name: p.data.operator_name, p_evidence_reference: p.data.evidence_reference, p_permitted_event_types: p.data.permitted_event_types,
    p_province: p.data.province, p_operator_contact: p.data.operator_contact, p_lat: p.data.lat, p_lng: p.data.lng, p_note: p.data.note,
  });
  if (error) return { error: mapAuthorizationError(error) };
  revalidatePath(`/admin/venues/${id}`);
  revalidatePath("/create"); // the COMPETE form reads list_session_track_options on every request
  return { ok: true };
}
