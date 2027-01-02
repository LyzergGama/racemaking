"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { rateLimiter } from "@/lib/rate-limit";
import { mapDbError } from "./errors";
import { canCancel, canComplete, canPublish, editScope, isCategory, isSessionKind, isStatus, type SessionStatus } from "./lifecycle";
import { idSchema, parseCreateInput, parseEditInput } from "./schema";

/**
 * Server actions for M4. The supplied backend has no TypeScript session actions, so these are the thin layer over what the
 * database actually grants: column-limited INSERT/UPDATE, DELETE of own drafts (RLS), and the transition_session RPC. Every rule
 * is enforced again by the M1 triggers; nothing here uses a service-role key.
 */
export type SessionFormState = { error?: string; field?: string; ok?: boolean };
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const raw = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}
function revalidate(id?: string) {
  revalidatePath("/sessions");
  if (id) {
    revalidatePath(`/sessions/${id}`);
    revalidatePath(`/sessions/${id}/edit`);
    revalidatePath(`/sessions/joined/${id}`);
  }
}

/** Creates a DRAFT. Status, organizer and public location are never sent: the column grants and triggers own them. Never publishes. */
export async function createSessionDraft(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const { supabase, user } = await requireUser();
  const p = parseCreateInput(raw(fd), Date.now());
  if (!p.ok) return { error: p.error, field: p.field };
  if (!(await rateLimiter.check("session_create", user.id)).allowed) return { error: "auth.rateLimited" };
  const { data, error } = await supabase.from("sessions").insert(p.data).select("id").single();
  if (error || !data) return { error: mapDbError(error) };
  revalidate();
  redirect(`/sessions/${data.id}`);
}

/** Updates only the columns the session's current status allows (full for draft, wording otherwise, nothing when terminal). */
export async function updateSession(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  if (!idSchema.safeParse(id).success) return { error: "sessions.err.notFound" };
  const { data: cur, error: readErr } = await supabase.from("sessions").select("status, category, session_kind").eq("id", id).eq("organizer_id", user.id).maybeSingle();
  if (readErr) return { error: mapDbError(readErr) };
  if (!cur || !isStatus(cur.status) || !isCategory(cur.category)) return { error: "sessions.err.notFound" };
  const scope = editScope(cur.status);
  if (scope === "none") return { error: "sessions.err.readOnly" };
  const p = parseEditInput(raw(fd), scope, cur.category, Date.now(), isSessionKind(cur.session_kind) ? cur.session_kind : undefined);
  if (!p.ok) return { error: p.error, field: p.field };
  const { data, error } = await supabase.from("sessions").update(p.data).eq("id", id).eq("organizer_id", user.id).select("id");
  if (error) return { error: mapDbError(error) };
  if (!data?.length) return { error: "sessions.err.notFound" };
  revalidate(id);
  redirect(`/sessions/${id}`);
}

async function transition(fd: FormData, to: "published" | "completed" | "cancelled", allowed: (s: SessionStatus) => boolean): Promise<SessionFormState> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  if (!idSchema.safeParse(id).success) return { error: "sessions.err.notFound" };
  const { data: cur } = await supabase.from("sessions").select("status").eq("id", id).eq("organizer_id", user.id).maybeSingle();
  const status = cur && isStatus(cur.status) ? cur.status : null;
  if (!status) return { error: "sessions.err.notFound" };
  if (!allowed(status)) return { error: "sessions.err.transition" };
  const { error } = await supabase.rpc("transition_session", { p_id: id, p_to: to });
  if (error) return { error: mapDbError(error) };
  revalidate(id);
  return { ok: true };
}

/** draft -> published. Never `open`: that belongs to the Phase 6 participation workflow. */
export async function publishSession(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  return transition(fd, "published", canPublish);
}
/** in_progress -> completed. Organizer-only explicit completion control (Phase 8 M8-1). */
export async function completeSession(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  return transition(fd, "completed", canComplete);
}
export async function cancelSession(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  return transition(fd, "cancelled", canCancel);
}
/** Deletes an own DRAFT only (RLS: sessions_delete_own_draft). Filters on status too, so a raced publish is never deleted. */
export async function deleteDraft(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  if (!idSchema.safeParse(id).success) return { error: "sessions.err.notFound" };
  const { data, error } = await supabase.from("sessions").delete().eq("id", id).eq("organizer_id", user.id).eq("status", "draft").select("id");
  if (error) return { error: mapDbError(error) };
  if (!data?.length) return { error: "sessions.err.notDraft" };
  revalidate(id);
  redirect("/sessions");
}
