"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "@/features/sessions/errors";
import { idSchema } from "@/features/sessions/schema";
import { mapJoinError } from "./errors";

/**
 * Phase 6 M2: thin wrappers over the M1 RPCs (request_to_join, withdraw_join_request, leave_session, approve_join_request, reject_join_request,
 * remove_participant) and transition_session. Authorization, capacity, locking and every status rule live in the database; clients have no write
 * grant on the join tables and nothing here uses a service-role key.
 */
export type JoinActionState = { error?: string; ok?: boolean };
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const NOT_FOUND = "participation.err.notFound";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return supabase;
}
function refresh(sessionId: string | null) {
  revalidatePath("/sessions"); revalidatePath("/sessions/requests");
  if (sessionId && idSchema.safeParse(sessionId).success) { revalidatePath(`/sessions/${sessionId}`); revalidatePath(`/sessions/joined/${sessionId}`); }
}
type Spec = { rpc: string; field: string; arg: string; sessionField?: string };
async function run(fd: FormData, spec: Spec): Promise<JoinActionState> {
  const supabase = await requireUser();
  const id = str(fd, spec.field);
  if (!idSchema.safeParse(id).success) return { error: NOT_FOUND };
  const { error } = await supabase.rpc(spec.rpc, { [spec.arg]: id });
  if (error) return { error: mapJoinError(error) };
  refresh(spec.sessionField ? str(fd, spec.sessionField) : spec.field === "sessionId" ? id : null);
  return { ok: true };
}

/** Rider: ask to join an open session. */
export async function requestToJoin(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "request_to_join", field: "sessionId", arg: "p_session_id" });
}
/** Rider: withdraw a pending request. */
export async function withdrawJoinRequest(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "withdraw_join_request", field: "requestId", arg: "p_request_id", sessionField: "sessionId" });
}
/** Participant: give up the seat. */
export async function leaveSession(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "leave_session", field: "sessionId", arg: "p_session_id" });
}
/** Organizer: approve one pending request (capacity is checked atomically by the database). */
export async function approveJoinRequest(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "approve_join_request", field: "requestId", arg: "p_request_id", sessionField: "sessionId" });
}
/** Organizer: reject one pending request. Final for that person and session. */
export async function rejectJoinRequest(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "reject_join_request", field: "requestId", arg: "p_request_id", sessionField: "sessionId" });
}
/** Organizer: remove an active participant. Ends their private access and frees the seat. */
export async function removeParticipant(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  return run(fd, { rpc: "remove_participant", field: "participantId", arg: "p_participant_id", sessionField: "sessionId" });
}
/** Organizer: published -> open (the existing transition_session). `full` is never requested: it is system-only. */
export async function openRegistration(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId");
  if (!idSchema.safeParse(sessionId).success) return { error: NOT_FOUND };
  const { data: cur } = await supabase.from("sessions").select("status").eq("id", sessionId).maybeSingle();
  if (!cur) return { error: NOT_FOUND };
  if (cur.status !== "published") return { error: "sessions.err.transition" };
  const { error } = await supabase.rpc("transition_session", { p_id: sessionId, p_to: "open" });
  if (error) return { error: mapDbError(error) };
  refresh(sessionId);
  return { ok: true };
}
