import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import {
  buildOrganizerParticipation, parseApplicants, parseJoinedRoute, parseJoinedSession, parseMyJoinRequests,
  type JoinedRoute, type JoinedSession, type MyJoinRequest, type OrganizerParticipation,
} from "./model";

/** The signed-in person's own requests (list_my_join_requests: public-safe fields, no title, no private point). */
export async function listMyJoinRequests(): Promise<{ requests: MyJoinRequest[]; failed: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_my_join_requests");
  const rows = error ? null : parseMyJoinRequests(data);
  return rows ? { requests: rows, failed: false } : { requests: [], failed: true };
}

/** Private projection for an ACTIVE participant. Null for everyone else, by the database, so callers cannot tell "not a member" from "no such session". */
export async function getJoinedSession(id: string): Promise<{ session: JoinedSession | null; failed: boolean }> {
  if (!idSchema.safeParse(id).success) return { session: null, failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_joined_session", { p_id: id });
  if (error) return { session: null, failed: true };
  if (data === null || data === undefined) return { session: null, failed: false };
  const s = parseJoinedSession(data);
  return s ? { session: s, failed: false } : { session: null, failed: true };
}
/** The full route linked to a session the caller has joined. Null when there is no access or no linked route. */
export async function getJoinedRoute(sessionId: string): Promise<{ route: JoinedRoute | null; failed: boolean }> {
  if (!idSchema.safeParse(sessionId).success) return { route: null, failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_joined_session_route", { p_session_id: sessionId });
  if (error) return { route: null, failed: true };
  if (data === null || data === undefined) return { route: null, failed: false };
  const r = parseJoinedRoute(data);
  return r ? { route: r, failed: false } : { route: null, failed: true };
}

/**
 * Organizer view of one of their own sessions. Reads only the columns clients are granted; RLS scopes the rows to the organizer (a different person gets
 * empty lists). Applicant details come from profiles_public: username, alias, region and verification level, never an email or a private field.
 */
export async function getOrganizerParticipation(sessionId: string): Promise<{ data: OrganizerParticipation | null; failed: boolean }> {
  if (!idSchema.safeParse(sessionId).success) return { data: null, failed: false };
  const supabase = await createClient();
  const [reqs, parts] = await Promise.all([
    supabase.from("session_join_requests").select("id, requester_id, status, created_at").eq("session_id", sessionId).eq("status", "pending").order("created_at", { ascending: true }).limit(200),
    supabase.from("session_participants").select("id, user_id, status, joined_at").eq("session_id", sessionId).eq("status", "active").order("joined_at", { ascending: true }).limit(500),
  ]);
  if (reqs.error || parts.error) return { data: null, failed: true };
  const ids = [...new Set([...(reqs.data ?? []).map((r) => String(r.requester_id)), ...(parts.data ?? []).map((p) => String(p.user_id))])];
  let profiles = new Map();
  if (ids.length > 0) {
    const res = await supabase.from("profiles_public").select("id, username, alias, region_code, verification_level").in("id", ids);
    if (res.error) return { data: null, failed: true };
    profiles = parseApplicants(res.data);
  }
  const built = buildOrganizerParticipation(reqs.data ?? [], parts.data ?? [], profiles);
  return built ? { data: built, failed: false } : { data: null, failed: true };
}
