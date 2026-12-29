import { describe, expect, it } from "vitest";
import {
  buildOrganizerParticipation, canOpenRegistration, canRequestJoin, deriveRiderState, parseApplicants, parseJoinedRoute, parseJoinedSession, parseMyJoinRequests,
  registrationPhase, seatsLeft, type MyJoinRequest,
} from "./model";

const S1 = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", S2 = "6b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const rid = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const row = (over: Record<string, unknown> = {}) => ({
  request_id: rid(1), session_id: S1, request_status: "pending", requested_at: "2026-12-12T01:00:00Z", resolved_at: null, session_category: "meet_up", session_status: "open",
  starts_at: "2026-12-20T01:00:00Z", ends_at: "2026-12-20T04:00:00Z", participant_status: null, ...over,
});
const req = (over: Partial<MyJoinRequest>): MyJoinRequest => ({
  requestId: rid(1), sessionId: S1, status: "pending", requestedAt: "2026-12-12T01:00:00Z", resolvedAt: null, sessionCategory: "meet_up", sessionStatus: "open",
  startsAt: "2026-12-20T01:00:00Z", endsAt: "2026-12-20T04:00:00Z", participantStatus: null, ...over,
});

describe("parseMyJoinRequests", () => {
  it("parses rows and sorts newest first", () => {
    const r = parseMyJoinRequests([row({ request_id: rid(1), requested_at: "2026-12-10T00:00:00Z" }), row({ request_id: rid(2), requested_at: "2026-12-11T00:00:00Z" })]);
    expect(r?.map((x) => x.requestId)).toEqual([rid(2), rid(1)]);
  });
  it.each([
    ["not an array", { a: 1 }], ["bad status", [row({ request_status: "maybe" })]], ["bad session status", [row({ session_status: "weird" })]], ["bad category", [row({ session_category: "touring" })]],
    ["bad uuid", [row({ session_id: "x" })]], ["bad date", [row({ starts_at: "soon" })]], ["bad participant status", [row({ participant_status: "banned" })]], ["null row", [null]],
  ])("fails closed on %s", (_n, input) => expect(parseMyJoinRequests(input)).toBeNull());
  it("one bad row rejects the whole result, so a hidden rejection can never be dropped", () => {
    expect(parseMyJoinRequests([row(), row({ request_status: "nope" })])).toBeNull();
  });
});

describe("deriveRiderState", () => {
  it("none when there is no row for this session", () => {
    expect(deriveRiderState([], S1)).toEqual({ kind: "none" });
    expect(deriveRiderState([req({ sessionId: S2, status: "rejected" })], S1)).toEqual({ kind: "none" });
  });
  it("pending and member", () => {
    expect(deriveRiderState([req({})], S1)).toEqual({ kind: "pending", requestId: rid(1) });
    expect(deriveRiderState([req({ status: "approved", participantStatus: "active" })], S1)).toEqual({ kind: "member", requestId: rid(1) });
  });
  it("a rejection or a removal is final and outranks older withdrawn or left rows", () => {
    expect(deriveRiderState([req({ status: "withdrawn", requestedAt: "2026-12-01T00:00:00Z", requestId: rid(2) }), req({ status: "rejected" })], S1).kind).toBe("rejected");
    expect(deriveRiderState([req({ status: "approved", participantStatus: "removed" })], S1).kind).toBe("removed");
  });
  it("withdrawn, left and closed", () => {
    expect(deriveRiderState([req({ status: "withdrawn" })], S1).kind).toBe("withdrawn");
    expect(deriveRiderState([req({ status: "approved", participantStatus: "left" })], S1).kind).toBe("left");
    expect(deriveRiderState([req({ status: "closed" })], S1).kind).toBe("closed");
  });
  it("an active membership wins over an older ended one", () => {
    const rows = [req({ requestId: rid(2), status: "approved", participantStatus: "active", requestedAt: "2026-12-13T00:00:00Z" }), req({ status: "approved", participantStatus: "left" })];
    expect(deriveRiderState(rows, S1).kind).toBe("member");
  });
});

describe("request eligibility", () => {
  it("is offered only while the session is open and the rider has no live or final decision", () => {
    for (const k of ["none", "withdrawn", "left", "closed"] as const) expect(canRequestJoin({ kind: k }, "open")).toBe(true);
    expect(canRequestJoin({ kind: "pending", requestId: rid(1) }, "open")).toBe(false);
    expect(canRequestJoin({ kind: "member", requestId: rid(1) }, "open")).toBe(false);
    expect(canRequestJoin({ kind: "rejected" }, "open")).toBe(false);
    expect(canRequestJoin({ kind: "removed" }, "open")).toBe(false);
  });
  it("never for published, full, started, ended, or frozen (check-in open) sessions", () => {
    for (const s of ["draft", "published", "full", "in_progress", "completed", "cancelled", "expired"] as const) expect(canRequestJoin({ kind: "none" }, s)).toBe(false);
    expect(canRequestJoin({ kind: "none" }, "open", false)).toBe(false);
    expect(canRequestJoin({ kind: "withdrawn" }, "open", false)).toBe(false);
  });
  it("registration phase and seat maths", () => {
    expect(registrationPhase("published")).toBe("not_open_yet"); expect(registrationPhase("open")).toBe("open"); expect(registrationPhase("open", false)).toBe("frozen"); expect(registrationPhase("full")).toBe("full");
    expect(registrationPhase("in_progress")).toBe("closed"); expect(registrationPhase("cancelled")).toBe("closed");
    expect(seatsLeft(10, 4)).toBe(6); expect(seatsLeft(2, 5)).toBe(0);
    expect(canOpenRegistration("published")).toBe(true); expect(canOpenRegistration("draft")).toBe(false); expect(canOpenRegistration("full")).toBe(false); expect(canOpenRegistration("open")).toBe(false);
  });
});

describe("organizer read model", () => {
  const A = rid(5), B = rid(6);
  const profiles = parseApplicants([{ id: A, username: "rider_a", alias: "Ayu", region_code: "ID-JB", verification_level: 1 }, { id: B, username: "rider_b", alias: null, region_code: null, verification_level: "0", email: "x@y.z" }]);
  it("keeps only public profile fields", () => {
    expect(profiles.get(B)).toEqual({ id: B, username: "rider_b", alias: null, regionCode: null, verificationLevel: "0" });
    expect(Object.keys(profiles.get(A)!).sort()).toEqual(["alias", "id", "regionCode", "username", "verificationLevel"]);
  });
  it("splits pending requests from active participants, oldest first, and ignores ended rows", () => {
    const o = buildOrganizerParticipation(
      [{ id: rid(1), requester_id: B, status: "pending", created_at: "2026-12-12T02:00:00Z" }, { id: rid(2), requester_id: A, status: "pending", created_at: "2026-12-12T01:00:00Z" }, { id: rid(3), requester_id: A, status: "rejected", created_at: "2026-12-11T01:00:00Z" }],
      [{ id: rid(7), user_id: A, status: "active", joined_at: "2026-12-12T03:00:00Z" }, { id: rid(8), user_id: B, status: "removed", joined_at: "2026-12-12T03:00:00Z" }], profiles);
    expect(o?.pending.map((p) => p.id)).toEqual([rid(2), rid(1)]);
    expect(o?.pending[0].applicant?.alias).toBe("Ayu");
    expect(o?.active.map((p) => p.id)).toEqual([rid(7)]);
  });
  it("an applicant without a readable profile is still listed; malformed rows fail closed", () => {
    const o = buildOrganizerParticipation([{ id: rid(1), requester_id: rid(9), status: "pending", created_at: "2026-12-12T02:00:00Z" }], [], new Map());
    expect(o?.pending[0].applicant).toBeNull();
    expect(buildOrganizerParticipation([{ id: "x" }], [], new Map())).toBeNull();
    expect(buildOrganizerParticipation([], [{ id: rid(1), user_id: A, status: "odd", joined_at: "2026-12-12T02:00:00Z" }], new Map())).toBeNull();
    expect(buildOrganizerParticipation(null, [], new Map())).toBeNull();
  });
});

describe("participant projection", () => {
  const joined = { id: S1, title: "Sunday ride", description: "Santai", category: "meet_up", status: "open", starts_at: "2026-12-20T01:00:00Z", ends_at: "2026-12-20T04:00:00Z", capacity: 10, requirements: "Helm",
    vehicle_kind: "car", area_label: "Bandung", destination_label: null, venue_id: null, approved_venues: null, organizer: { id: rid(1), username: "org", alias: "Org" }, meeting_point: { lat: -6.9, lng: 107.6 }, has_route: true };
  it("parses the private projection including the precise point", () => {
    const s = parseJoinedSession(joined);
    expect(s?.meetingPoint).toEqual({ lat: -6.9, lng: 107.6 }); expect(s?.organizer).toEqual({ username: "org", alias: "Org" }); expect(s?.hasRoute).toBe(true);
  });
  it("fails closed on a malformed payload and drops an out-of-range point", () => {
    expect(parseJoinedSession(null)).toBeNull(); expect(parseJoinedSession({ ...joined, category: "touring" })).toBeNull(); expect(parseJoinedSession({ ...joined, organizer: null })).toBeNull();
    expect(parseJoinedSession({ ...joined, meeting_point: { lat: 99, lng: 107 } })?.meetingPoint).toBeNull();
  });
  it("parses a route and rejects a malformed one", () => {
    const g = { id: S1, title: "R", distance_m: 1200, geometry: { type: "LineString", coordinates: [[107.6, -6.9], [107.7, -6.95]] } };
    expect(parseJoinedRoute(g)?.coordinates).toHaveLength(2);
    expect(parseJoinedRoute({ ...g, geometry: { type: "Point", coordinates: [1, 2] } })).toBeNull();
    expect(parseJoinedRoute({ ...g, geometry: { type: "LineString", coordinates: [[107.6, -6.9]] } })).toBeNull();
    expect(parseJoinedRoute({ ...g, geometry: { type: "LineString", coordinates: [[107.6, "x"], [1, 2]] } })).toBeNull();
  });
});
