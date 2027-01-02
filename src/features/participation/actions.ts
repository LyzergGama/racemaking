"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "@/features/sessions/errors";
import { idSchema } from "@/features/sessions/schema";
import { mapJoinError } from "./errors";

/**
 * Thin Server Action wrappers over participation RPCs:
 *   - request_to_join_with_vehicle (enforces Garage vehicle registration + snapshots selected vehicle server-side)
 *   - update_my_participant_vehicle (owner-only active vehicle switcher; organizers/others blocked in DB)
 *   - withdraw_join_request, leave_session, approve_join_request, reject_join_request, remove_participant, transition_session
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
  revalidatePath("/sessions");
  revalidatePath("/sessions/requests");
  revalidatePath("/sessions/notifications");
  if (sessionId && idSchema.safeParse(sessionId).success) {
    revalidatePath(`/sessions/${sessionId}`);
    revalidatePath(`/sessions/joined/${sessionId}`);
  }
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

/** Rider: ask to join an open session with a registered Garage vehicle (server enforces Garage & snapshots vehicle). */
export async function requestToJoin(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId");
  if (!idSchema.safeParse(sessionId).success) return { error: NOT_FOUND };
  const rawVehicleId = str(fd, "vehicleId").trim();
  if (rawVehicleId !== "" && !idSchema.safeParse(rawVehicleId).success) {
    return { error: "participation.err.vehicleNotFound" };
  }
  const { error } = await supabase.rpc("request_to_join_with_vehicle", {
    p_session_id: sessionId,
    p_vehicle_id: rawVehicleId === "" ? null : rawVehicleId,
  });
  if (error) return { error: mapJoinError(error) };
  refresh(sessionId);
  return { ok: true };
}

/** Active participant: switch THEIR OWN selected Garage vehicle for an active session. */
export async function updateMyParticipantVehicle(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId");
  const vehicleId = str(fd, "vehicleId");
  if (!idSchema.safeParse(sessionId).success) return { error: NOT_FOUND };
  if (!idSchema.safeParse(vehicleId).success) return { error: "participation.err.vehicleNotFound" };
  const { error } = await supabase.rpc("update_my_participant_vehicle", {
    p_session_id: sessionId,
    p_vehicle_id: vehicleId,
  });
  if (error) return { error: mapJoinError(error) };
  refresh(sessionId);
  return { ok: true };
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
/** Organizer: toggle registration open/closed without revoking already-approved participants' access (Phase 9). */
export async function setRegistrationOpen(_prev: JoinActionState, fd: FormData): Promise<JoinActionState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId");
  const openFlag = str(fd, "open") === "true";
  if (!idSchema.safeParse(sessionId).success) return { error: NOT_FOUND };
  const { error } = await supabase.rpc("set_session_registration_open", {
    p_session_id: sessionId,
    p_open: openFlag,
  });
  if (error) {
    const mapped = mapJoinError(error);
    return { error: mapped === "auth.generic" ? mapDbError(error) : mapped };
  }
  refresh(sessionId);
  return { ok: true };
}
