"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { rateLimiter } from "@/lib/rate-limit";
import { mapDbError } from "./errors";
import { canCancel, canComplete, canPublish, editScope, isCategory, isSessionKind, isStatus, routePolicy, routePolicyForKind, type SessionStatus } from "./lifecycle";
import { idSchema, parseCreateInput, parseEditInput } from "./schema";

/**
 * Server actions for M4 & Phase 9. Thin layer over what the database grants: column-limited INSERT/UPDATE,
 * DELETE of own drafts (RLS), transition_session, link_route_to_session, and set_session_registration_open RPCs.
 * Every rule is enforced again by the database triggers; nothing here uses a service-role key.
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

/** Creates a DRAFT only. Status, organizer and public location are never sent: the column grants and triggers own them. Never publishes. */
export async function createSessionDraft(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const { supabase, user } = await requireUser();
  const p = parseCreateInput(raw(fd), Date.now());
  if (!p.ok) return { error: p.error, field: p.field };
  if (!(await rateLimiter.check("session_create", user.id)).allowed) return { error: "auth.rateLimited" };
  const { data, error } = await supabase.from("sessions").insert(p.data).select("id").single();
  if (error || !data) return { error: mapDbError(error) };
  revalidate(data.id);
  redirect(`/sessions/${data.id}`);
}

/**
 * Phase 9 Publish-by-Default creation action:
 * - intent = "publish" (default): inserts draft -> links optional/required saved route -> transitions draft -> published
 *   -> opens registration (set_session_registration_open = true) -> redirects straight to the Organizer Dashboard (/sessions/[id]).
 *   Publishing NEVER auto-accepts join requests; riders still submit pending requests approved atomically by the organizer.
 * - intent = "draft": explicit secondary alternative that creates a draft only and redirects to /sessions/[id].
 */
export async function createSession(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const intent = str(fd, "intent") === "draft" ? "draft" : "publish";
  if (intent === "draft") {
    return createSessionDraft(_prev, fd);
  }

  const { supabase, user } = await requireUser();
  const p = parseCreateInput(raw(fd), Date.now());
  if (!p.ok) return { error: p.error, field: p.field };

  const policy = p.data.session_kind
    ? routePolicyForKind(p.data.session_kind)
    : routePolicy(p.data.category);
  const initialRouteId = str(fd, "initialRouteId").trim();
  if (policy === "required" && initialRouteId === "") {
    return { error: "sessions.err.routeRequiredToPublish", field: "initialRouteId" };
  }
  if (initialRouteId !== "" && !idSchema.safeParse(initialRouteId).success) {
    return { error: "sessions.err.routeInvalid", field: "initialRouteId" };
  }

  if (!(await rateLimiter.check("session_create", user.id)).allowed) return { error: "auth.rateLimited" };

  const { data, error } = await supabase.from("sessions").insert(p.data).select("id").single();
  if (error || !data) return { error: mapDbError(error) };

  const cleanupDraft = async () => {
    await supabase.from("sessions").delete().eq("id", data.id).eq("organizer_id", user.id).eq("status", "draft");
  };

  if (initialRouteId !== "" && policy !== "prohibited") {
    const { error: linkErr } = await supabase.rpc("link_route_to_session", {
      p_session_id: data.id,
      p_route_id: initialRouteId,
    });
    if (linkErr) {
      await cleanupDraft();
      return { error: mapDbError(linkErr), field: "initialRouteId" };
    }
  }

  const { error: pubErr } = await supabase.rpc("transition_session", { p_id: data.id, p_to: "published" });
  if (pubErr) {
    await cleanupDraft();
    return { error: mapDbError(pubErr) };
  }

  // Open registration so riders can request to join immediately (never auto-accepts requests).
  await supabase.rpc("set_session_registration_open", { p_session_id: data.id, p_open: true });

  revalidate(data.id);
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
