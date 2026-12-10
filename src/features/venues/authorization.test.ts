import { describe, expect, it } from "vitest";
import { COMPETE_CATEGORIES, mapAuthorizationError, parseAuthorizationInput, toSessionAuthorization } from "./authorization";

const ok = { operator: "Operator Sentul", evidence: "evidence://izin/2026-01", categories: "track_session,track_day" };
const K = "admin.venues.authorization.err.";

describe("parseAuthorizationInput", () => {
  it("accepts the minimum and normalises", () => {
    expect(parseAuthorizationInput({ ...ok, operator: "  Operator   Sentul " })).toEqual({ ok: true, data: {
      operator_name: "Operator Sentul", evidence_reference: "evidence://izin/2026-01", permitted_event_types: ["track_session", "track_day"],
      province: null, operator_contact: null, lat: null, lng: null, note: null } });
  });
  it("de-duplicates categories and keeps a stable order", () => {
    const r = parseAuthorizationInput({ ...ok, categories: "track_day,track_session,track_day" });
    expect(r.ok && r.data.permitted_event_types).toEqual(["track_session", "track_day"]);
  });
  it("requires operator, evidence and at least one category", () => {
    expect(parseAuthorizationInput({ ...ok, operator: "  " })).toEqual({ ok: false, error: `${K}operator`, field: "operator" });
    expect(parseAuthorizationInput({ ...ok, evidence: "" })).toEqual({ ok: false, error: `${K}evidence`, field: "evidence" });
    expect(parseAuthorizationInput({ ...ok, categories: "" })).toEqual({ ok: false, error: `${K}categoryNone`, field: "categories" });
  });
  it("rejects RIDE categories and unknown values: only competitive categories can be authorized", () => {
    for (const c of ["meet_up", "convoy", "community_event", "touring", "TRACK_SESSION"]) {
      expect(parseAuthorizationInput({ ...ok, categories: `track_session,${c}` })).toEqual({ ok: false, error: `${K}category`, field: "categories" });
    }
    expect(COMPETE_CATEGORIES).toEqual(["track_session", "drag_event", "track_day"]);
  });
  it("enforces the database length limits before calling it", () => {
    expect(parseAuthorizationInput({ ...ok, operator: "x".repeat(121) })).toMatchObject({ field: "operator" });
    expect(parseAuthorizationInput({ ...ok, evidence: "x".repeat(501) })).toMatchObject({ field: "evidence" });
    expect(parseAuthorizationInput({ ...ok, province: "x".repeat(81) })).toMatchObject({ field: "province" });
    expect(parseAuthorizationInput({ ...ok, contact: "x".repeat(201) })).toMatchObject({ field: "contact" });
    expect(parseAuthorizationInput({ ...ok, note: "x".repeat(501) })).toMatchObject({ field: "note" });
  });
  it("coordinates: both blank is allowed, one alone or out of range is not, decimal commas are read", () => {
    expect(parseAuthorizationInput({ ...ok, lat: "", lng: "" })).toMatchObject({ ok: true, data: { lat: null, lng: null } });
    expect(parseAuthorizationInput({ ...ok, lat: "-6,5", lng: "106.9" })).toMatchObject({ ok: true, data: { lat: -6.5, lng: 106.9 } });
    expect(parseAuthorizationInput({ ...ok, lat: "-6.5" })).toMatchObject({ ok: false, field: "lng" });
    expect(parseAuthorizationInput({ ...ok, lat: "95", lng: "106" })).toMatchObject({ ok: false, field: "lat" });
  });
});

const T1 = "10000001-0000-4000-8000-000000000000";
const raw = () => ({
  venue_ready: true, boundary_ready: true,
  tracks: [{ id: T1, name: "Sentul Kecil Karting", discipline: "karting", lifecycle_status: "approved", verification_status: "verified",
    fits: { track_session: true, drag_event: false, track_day: true }, problems: { track_session: null, track_day: null } }],
  authorization: { id: "20000001-0000-4000-8000-000000000000", operator_name: "Op", province: "Jawa Barat", permitted_event_types: ["track_session", "track_day"], is_closed_course: true,
    verification_status: "verified", last_verified_at: "2026-12-09T00:00:00Z", lat: -6.5, lng: 106.9 },
  eligible_options: [{ category: "track_session", track_id: T1, track_name: "Sentul Kecil Karting" }, { category: "track_day", track_id: T1, track_name: "Sentul Kecil Karting" }],
});
describe("toSessionAuthorization", () => {
  it("maps the RPC document", () => {
    const r = toSessionAuthorization(raw());
    expect(r?.authorization?.permitted_event_types).toEqual(["track_session", "track_day"]);
    expect(r?.eligible_options).toHaveLength(2);
    expect(r?.tracks[0]).toMatchObject({ name: "Sentul Kecil Karting", fits: { track_session: true, drag_event: false, track_day: true } });
  });
  it("an unauthorized venue is authorization === null, not a failure", () => {
    expect(toSessionAuthorization({ ...raw(), authorization: null, eligible_options: [] })).toMatchObject({ authorization: null, eligible_options: [] });
  });
  it("anything malformed is a failure (null), never guessed as 'not authorized'", () => {
    expect(toSessionAuthorization(null)).toBeNull();
    expect(toSessionAuthorization({ ...raw(), venue_ready: "yes" })).toBeNull();
    expect(toSessionAuthorization({ ...raw(), tracks: [{ id: 1 }] })).toBeNull();
    expect(toSessionAuthorization({ ...raw(), eligible_options: [{ category: "meet_up", track_id: T1 }] })).toBeNull();
    expect(toSessionAuthorization({ ...raw(), authorization: { id: "x" } })).toBeNull();
  });
});

describe("mapAuthorizationError (the SQL messages are the contract)", () => {
  const e = (message: string, code = "23514") => mapAuthorizationError({ code, message });
  it.each([
    ["the catalogue venue must be approved and verified before it can host competitive sessions", `${K}venueNotReady`],
    ["the venue boundary must be approved and verified before the venue can be authorized", `${K}boundaryNotReady`],
    ["the venue location must lie inside the approved venue boundary", `${K}outside`],
    ["no approved and verified track configuration fits the category drag_event", `${K}noTrack`],
    ["the authorization would produce no eligible track configuration for the category track_day", `${K}noOption`],
    ["only competitive categories (track_session, drag_event, track_day) can be authorized for a venue here", `${K}category`],
    ["at least one permitted competitive category is required", `${K}categoryNone`],
    ["authorization evidence is required (at most 500 characters)", `${K}evidence`],
    ["the operator name is required (at most 120 characters)", `${K}operator`],
    ["the province is required (at most 80 characters)", `${K}province`],
    ["coordinates are out of range", "admin.venues.err.coord"],
    ["latitude and longitude must be given together", "admin.venues.err.coord"],
  ])("%s", (message, key) => expect(e(message)).toBe(key));
  it("codes: forbidden, not found, duplicate, other rejections, unknown", () => {
    expect(e("administrator only", "42501")).toBe("admin.venues.err.forbidden");
    expect(e("catalogue venue not found", "P0002")).toBe("admin.venues.err.notFound");
    expect(e("duplicate", "23505")).toBe(`${K}duplicate`);
    expect(e("something else")).toBe("admin.venues.err.rejected");
    expect(mapAuthorizationError(null)).toBe("auth.generic");
  });
});
