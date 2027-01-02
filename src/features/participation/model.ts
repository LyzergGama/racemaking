import { isCategory, isStatus, type SessionCategory, type SessionStatus } from "@/features/sessions/lifecycle";

/** Mirrors public.join_request_status and public.participant_status (Phase 6 M1, ADR 0014). The database stays the authority; this only decides what to show. */
export const REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn", "closed"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const PARTICIPANT_STATUSES = ["active", "removed", "left"] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];
const isRequestStatus = (v: unknown): v is RequestStatus => (REQUEST_STATUSES as readonly unknown[]).includes(v);
const isParticipantStatus = (v: unknown): v is ParticipantStatus => (PARTICIPANT_STATUSES as readonly unknown[]).includes(v);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
type Row = Record<string, unknown>;
const obj = (v: unknown): Row | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : null);

// ------------------------------------------------------------------ the requester's own history (list_my_join_requests)
export type MyJoinRequest = {
  requestId: string; sessionId: string; status: RequestStatus; requestedAt: string; resolvedAt: string | null;
  sessionCategory: SessionCategory; sessionStatus: SessionStatus; startsAt: string; endsAt: string; participantStatus: ParticipantStatus | null;
};

/** Fail closed: one malformed row makes the whole result unusable, because a dropped row could hide a rejection or a removal. */
export function parseMyJoinRequests(data: unknown): MyJoinRequest[] | null {
  if (!Array.isArray(data)) return null;
  const out: MyJoinRequest[] = [];
  for (const raw of data) {
    const r = obj(raw);
    if (!r) return null;
    const ps = r.participant_status ?? null;
    if (!isUuid(r.request_id) || !isUuid(r.session_id) || !isRequestStatus(r.request_status) || !isIso(r.requested_at)
      || !(r.resolved_at === null || r.resolved_at === undefined || isIso(r.resolved_at))
      || !isCategory(r.session_category) || !isStatus(r.session_status) || !isIso(r.starts_at) || !isIso(r.ends_at)
      || !(ps === null || isParticipantStatus(ps))) return null;
    out.push({
      requestId: r.request_id, sessionId: r.session_id, status: r.request_status, requestedAt: r.requested_at,
      resolvedAt: typeof r.resolved_at === "string" ? r.resolved_at : null, sessionCategory: r.session_category, sessionStatus: r.session_status,
      startsAt: r.starts_at, endsAt: r.ends_at, participantStatus: ps,
    });
  }
  return out.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || a.requestId.localeCompare(b.requestId));
}

// ------------------------------------------------------------------ what one rider is, relative to one session
export type RiderState =
  | { kind: "none" } | { kind: "pending"; requestId: string } | { kind: "member"; requestId: string }
  | { kind: "rejected" } | { kind: "removed" } | { kind: "withdrawn" } | { kind: "left" } | { kind: "closed" };
export type RiderStateKind = RiderState["kind"];

/**
 * Derived only from the person's own rows. Precedence mirrors the database: an active membership wins, then a pending request; a rejection or
 * a removal is final for that session (A3), so it outranks an older withdrawn or left row.
 */
export function deriveRiderState(rows: readonly MyJoinRequest[], sessionId: string): RiderState {
  const mine = rows.filter((r) => r.sessionId === sessionId);
  const member = mine.find((r) => r.status === "approved" && r.participantStatus === "active");
  if (member) return { kind: "member", requestId: member.requestId };
  const pending = mine.find((r) => r.status === "pending");
  if (pending) return { kind: "pending", requestId: pending.requestId };
  if (mine.some((r) => r.status === "rejected")) return { kind: "rejected" };
  if (mine.some((r) => r.status === "approved" && r.participantStatus === "removed")) return { kind: "removed" };
  const last = mine[0]; // newest first
  if (!last) return { kind: "none" };
  if (last.status === "withdrawn") return { kind: "withdrawn" };
  if (last.status === "approved" && last.participantStatus === "left") return { kind: "left" };
  if (last.status === "closed") return { kind: "closed" };
  return { kind: "none" };
}

/** A new request is offered only while the session is `open`, accepting requests (not frozen by check-in), and the person has no live or final decision. The database re-checks all of it. */
export const canRequestJoin = (state: RiderState, sessionStatus: SessionStatus, acceptsRequests = sessionStatus === "open"): boolean =>
  sessionStatus === "open" && acceptsRequests && (state.kind === "none" || state.kind === "withdrawn" || state.kind === "left" || state.kind === "closed");

/** Why a request cannot be made right now, from the session status and check-in freeze flag. */
export type RegistrationPhase = "not_open_yet" | "open" | "frozen" | "full" | "closed";
export const registrationPhase = (s: SessionStatus, acceptsRequests = s === "open"): RegistrationPhase =>
  s === "open" ? (acceptsRequests ? "open" : "frozen") : s === "full" ? "full" : s === "published" || s === "draft" ? "not_open_yet" : "closed";

export const seatsLeft = (capacity: number, active: number) => Math.max(0, capacity - active);
/** Organizer controls: `open` is reached by the organizer from `published` only (transition_session; `full` is system-only). */
export const canOpenRegistration = (s: SessionStatus) => s === "published";

// ------------------------------------------------------------------ organizer read model (RLS: the organizer sees the rows of their own sessions)
export type Applicant = { id: string; username: string; alias: string | null; regionCode: string | null; verificationLevel: string | null };
export type PendingRequest = {
  id: string;
  requesterId: string;
  createdAt: string;
  applicant: Applicant | null;
  vehicleLabel?: string | null;
};
export type ActiveParticipant = {
  id: string;
  userId: string;
  joinedAt: string;
  profile: Applicant | null;
  vehicleLabel?: string | null;
};
export type OrganizerParticipation = { pending: PendingRequest[]; active: ActiveParticipant[] };

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const snapLabel = (v: unknown): string | null => {
  const s = obj(v);
  return s ? text(s.label) : null;
};
/** Public profile fields only (profiles_public). An applicant without a readable profile is still listed, without details. */
export function parseApplicants(rows: unknown): Map<string, Applicant> {
  const out = new Map<string, Applicant>();
  if (!Array.isArray(rows)) return out;
  for (const raw of rows) {
    const r = obj(raw);
    if (!r || !isUuid(r.id) || typeof r.username !== "string") continue;
    const level = r.verification_level;
    out.set(r.id, { id: r.id, username: r.username, alias: text(r.alias), regionCode: text(r.region_code), verificationLevel: typeof level === "string" || typeof level === "number" ? String(level) : null });
  }
  return out;
}

/** Returns null when any request or participant row is malformed (fail closed: never show a partial approval list). */
export function buildOrganizerParticipation(requestRows: unknown, participantRows: unknown, profiles: Map<string, Applicant>): OrganizerParticipation | null {
  if (!Array.isArray(requestRows) || !Array.isArray(participantRows)) return null;
  const pending: PendingRequest[] = [];
  for (const raw of requestRows) {
    const r = obj(raw);
    if (!r || !isUuid(r.id) || !isUuid(r.requester_id) || !isIso(r.created_at)) return null;
    if (r.status !== "pending") continue;
    const vehicleLabel = snapLabel(r.vehicle_snapshot);
    pending.push({
      id: r.id,
      requesterId: r.requester_id,
      createdAt: r.created_at,
      applicant: profiles.get(r.requester_id) ?? null,
      ...(vehicleLabel ? { vehicleLabel } : {}),
    });
  }
  const active: ActiveParticipant[] = [];
  for (const raw of participantRows) {
    const r = obj(raw);
    if (!r || !isUuid(r.id) || !isUuid(r.user_id) || !isIso(r.joined_at) || !isParticipantStatus(r.status)) return null;
    if (r.status !== "active") continue;
    const vehicleLabel = snapLabel(r.vehicle_snapshot);
    active.push({
      id: r.id,
      userId: r.user_id,
      joinedAt: r.joined_at,
      profile: profiles.get(r.user_id) ?? null,
      ...(vehicleLabel ? { vehicleLabel } : {}),
    });
  }
  pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  active.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.id.localeCompare(b.id));
  return { pending, active };
}

// ------------------------------------------------------------------ participant projection (get_joined_session / get_joined_session_route)
export type JoinedSession = {
  id: string; title: string; description: string | null; category: SessionCategory; status: SessionStatus; startsAt: string; endsAt: string; capacity: number;
  requirements: string | null; vehicleKind: "car" | "motorcycle" | null; areaLabel: string | null; destinationLabel: string | null;
  venueId: string | null; venue: { name: string; province: string } | null; organizer: { username: string; alias: string | null };
  meetingPoint: { lat: number; lng: number } | null; hasRoute: boolean;
};
export function parseJoinedSession(data: unknown): JoinedSession | null {
  const r = obj(data);
  if (!r || !isUuid(r.id) || typeof r.title !== "string" || !isCategory(r.category) || !isStatus(r.status) || !isIso(r.starts_at) || !isIso(r.ends_at)
    || typeof r.capacity !== "number" || !Number.isInteger(r.capacity)) return null;
  const org = obj(r.organizer);
  if (!org || typeof org.username !== "string") return null;
  const v = obj(r.approved_venues);
  const mp = obj(r.meeting_point);
  const inRange = (n: unknown, lo: number, hi: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
  const point = mp && inRange(mp.lat, -90, 90) && inRange(mp.lng, -180, 180) ? { lat: mp.lat, lng: mp.lng } : null;
  return {
    id: r.id, title: r.title, description: text(r.description), category: r.category, status: r.status, startsAt: r.starts_at, endsAt: r.ends_at, capacity: r.capacity,
    requirements: text(r.requirements), vehicleKind: r.vehicle_kind === "car" || r.vehicle_kind === "motorcycle" ? r.vehicle_kind : null,
    areaLabel: text(r.area_label), destinationLabel: text(r.destination_label), venueId: isUuid(r.venue_id) ? r.venue_id : null,
    venue: v && typeof v.name === "string" ? { name: v.name, province: typeof v.province === "string" ? v.province : "" } : null,
    organizer: { username: org.username, alias: text(org.alias) }, meetingPoint: point, hasRoute: r.has_route === true,
  };
}

export type JoinedRoute = { id: string; title: string; distanceM: number; coordinates: [number, number][] };
export function parseJoinedRoute(data: unknown): JoinedRoute | null {
  const r = obj(data);
  const g = obj(r?.geometry);
  if (!r || !g || !isUuid(r.id) || typeof r.title !== "string" || typeof r.distance_m !== "number" || g.type !== "LineString" || !Array.isArray(g.coordinates)) return null;
  const coords: [number, number][] = [];
  for (const c of g.coordinates) {
    if (!Array.isArray(c) || typeof c[0] !== "number" || typeof c[1] !== "number" || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
    coords.push([c[0], c[1]]);
  }
  return coords.length >= 2 ? { id: r.id, title: r.title, distanceM: r.distance_m, coordinates: coords } : null;
}
