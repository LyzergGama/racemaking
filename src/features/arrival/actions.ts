"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "@/features/sessions/errors";
import { idSchema } from "@/features/sessions/schema";
import { mapArrivalError } from "./errors";
import { RADIUS } from "./model";

/** Thin wrappers over the M4 RPCs, with the user's own session. Every rule lives in the database. Coordinates are passed through and never logged. */
export type ArrivalActionState = { error?: string; ok?: boolean };
export type CheckInResult = { result?: "verified" | "already_verified" | "poor_accuracy" | "outside_radius"; error?: string };
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const NOT_FOUND = "arrival.err.notFound";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return supabase;
}
function refresh(sessionId: string) {
  revalidatePath("/sessions");
  if (idSchema.safeParse(sessionId).success) { revalidatePath(`/sessions/${sessionId}`); revalidatePath(`/sessions/joined/${sessionId}`); }
}
async function call(rpc: string, args: Record<string, unknown>, sessionId: string, fallback?: typeof mapDbError): Promise<ArrivalActionState> {
  const supabase = await requireUser();
  const { error } = await supabase.rpc(rpc, args);
  if (error) {
    const key = mapArrivalError(error);
    return { error: key === "arrival.err.generic" && fallback ? fallback(error) : key }; // start can also be refused by the existing venue and state rules
  }
  refresh(sessionId);
  return { ok: true };
}

export async function openCheckIn(_prev: ArrivalActionState, fd: FormData): Promise<ArrivalActionState> {
  const id = str(fd, "sessionId");
  const radius = Number(str(fd, "radius"));
  if (!idSchema.safeParse(id).success) return { error: NOT_FOUND };
  if (!Number.isInteger(radius) || radius < RADIUS.min || radius > RADIUS.max) return { error: "arrival.err.radius" };
  return call("open_check_in", { p_session_id: id, p_radius_m: radius }, id);
}
export async function verifyManually(_prev: ArrivalActionState, fd: FormData): Promise<ArrivalActionState> {
  const participant = str(fd, "participantId");
  if (!idSchema.safeParse(participant).success) return { error: NOT_FOUND };
  return call("verify_arrival_manual", { p_participant_id: participant }, str(fd, "sessionId"));
}
export async function extendDeadline(_prev: ArrivalActionState, fd: FormData): Promise<ArrivalActionState> {
  const id = str(fd, "sessionId");
  const expected = Number(str(fd, "expected"));
  if (!idSchema.safeParse(id).success || !Number.isInteger(expected)) return { error: NOT_FOUND };
  return call("extend_arrival_deadline", { p_session_id: id, p_expected_extensions: expected }, id);
}
/** The only way the app starts a session: an explicit organizer action. */
export async function startSession(_prev: ArrivalActionState, fd: FormData): Promise<ArrivalActionState> {
  const id = str(fd, "sessionId");
  if (!idSchema.safeParse(id).success) return { error: NOT_FOUND };
  return call("transition_session", { p_id: id, p_to: "in_progress" }, id, mapDbError);
}
export async function checkInGps(sessionId: string, lat: number, lng: number, accuracy: number): Promise<CheckInResult> {
  if (!idSchema.safeParse(sessionId).success) return { error: NOT_FOUND };
  if (![lat, lng, accuracy].every((n) => typeof n === "number" && Number.isFinite(n))) return { error: "arrival.err.reading" };
  const supabase = await requireUser();
  const { data, error } = await supabase.rpc("check_in_gps", { p_session_id: sessionId, p_lat: lat, p_lng: lng, p_accuracy_m: accuracy });
  if (error) return { error: mapArrivalError(error) };
  if (data !== "verified" && data !== "already_verified" && data !== "poor_accuracy" && data !== "outside_radius") return { error: "arrival.err.generic" };
  if (data === "verified" || data === "already_verified") refresh(sessionId);
  return { result: data };
}
export async function markNotificationsRead(): Promise<void> {
  const supabase = await requireUser();
  await supabase.rpc("mark_notifications_read");
  revalidatePath("/sessions"); revalidatePath("/sessions/notifications");
}
