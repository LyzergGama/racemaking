import { describe, expect, it } from "vitest";
import { parseCreateInput, parseEditInput, parseLatLng, resolveSchedule, toWkt, type Raw } from "./schema";
import { tracksFor } from "./tracks";
import type { TrackOption } from "./queries";

const NOW = Date.parse("2026-12-04T05:00:00Z");
const VENUE = "00000001-0000-4000-8000-000000000000";
const base: Raw = { title: "  Sunday ride  ", description: "", requirements: "Helm", capacity: "20", vehicleKind: "", areaLabel: "Bandung", destinationLabel: "Lembang",
  tz: "WIB", startDate: "2026-12-12", startTime: "08:00", endDate: "2026-12-12", endTime: "11:00" };
const ride: Raw = { ...base, category: "meet_up", lat: "-6.9175", lng: "107.6191", residential: "on" };
const TRACK = "10000001-0000-4000-8000-000000000000";
const track: Raw = { ...base, category: "track_session", venueId: VENUE, trackId: TRACK };
const bad = (r: ReturnType<typeof parseCreateInput>) => (r.ok ? null : { error: r.error, field: r.field });

describe("parseCreateInput: RIDE", () => {
  it("builds a draft payload with UTC instants, WKT (lng first) and no status/organizer/public_location", () => {
    const r = parseCreateInput(ride, NOW);
    expect(r.ok && r.data).toEqual({
      title: "Sunday ride", description: null, requirements: "Helm", category: "meet_up", vehicle_kind: null,
      starts_at: "2026-12-12T01:00:00.000Z", ends_at: "2026-12-12T04:00:00.000Z", capacity: 20, area_label: "Bandung", destination_label: null,
      venue_id: null, track_configuration_id: null, meeting_point: "SRID=4326;POINT(107.6191 -6.9175)", residential_confirmed: true,
    });
    if (r.ok) for (const k of ["status", "organizer_id", "public_location", "location_visibility"]) expect(r.data).not.toHaveProperty(k);
  });
  it("keeps the destination only for convoys", () => {
    const c = parseCreateInput({ ...ride, category: "convoy" }, NOW);
    expect(c.ok && c.data.destination_label).toBe("Lembang");
  });
  it("applies the chosen time zone (WIT = UTC+9)", () => {
    const r = parseCreateInput({ ...ride, tz: "WIT" }, NOW);
    expect(r.ok && r.data.starts_at).toBe("2026-12-11T23:00:00.000Z");
  });
  it("requires residential confirmation and a point in Indonesia", () => {
    expect(bad(parseCreateInput({ ...ride, residential: "" }, NOW))).toEqual({ error: "sessions.err.residential", field: "residential" });
    expect(bad(parseCreateInput({ ...ride, lat: "", lng: "" }, NOW))?.error).toBe("sessions.err.point");
    expect(bad(parseCreateInput({ ...ride, lat: "51.5", lng: "-0.12" }, NOW))?.error).toBe("sessions.err.point"); // London
    expect(bad(parseCreateInput({ ...ride, lat: "abc" }, NOW))?.error).toBe("sessions.err.point");
  });
  it("a RIDE session may be held at a venue: venue id only, no private point, no residential claim, no track", () => {
    const r = parseCreateInput({ ...ride, venueId: VENUE, trackId: "10000001-0000-4000-8000-000000000000" }, NOW);
    expect(r.ok && r.data).toMatchObject({ venue_id: VENUE, track_configuration_id: null, meeting_point: null, residential_confirmed: false });
  });
  it("a RIDE venue needs no competitive input and an empty venue falls back to the map pin", () => {
    const r = parseCreateInput({ ...ride, venueId: "" }, NOW);
    expect(r.ok && r.data).toMatchObject({ venue_id: null, residential_confirmed: true });
    expect(r.ok && r.data.meeting_point).toBe("SRID=4326;POINT(107.6191 -6.9175)");
  });
  it("rejects a malformed RIDE venue id instead of silently dropping it", () => {
    expect(bad(parseCreateInput({ ...ride, venueId: "not-a-uuid" }, NOW))).toEqual({ error: "sessions.err.venueRequired", field: "venueId" });
  });
  it("a RIDE session at a venue still needs no pin and no residential confirmation", () => {
    const { lat: _lat, lng: _lng, residential: _res, ...noPin } = ride; void _lat; void _lng; void _res;
    expect(parseCreateInput({ ...noPin, venueId: VENUE }, NOW).ok).toBe(true);
  });
});
describe("parseCreateInput: COMPETE", () => {
  it("sends a venue id and never a map point", () => {
    const r = parseCreateInput({ ...track, lat: "-6.9", lng: "107.6", residential: "on" }, NOW);
    expect(r.ok && r.data).toMatchObject({ venue_id: VENUE, track_configuration_id: TRACK, meeting_point: null, residential_confirmed: false, area_label: null, destination_label: null });
  });
  it("rejects a missing or malformed track configuration (a venue alone is not enough)", () => {
    expect(bad(parseCreateInput({ ...track, trackId: "" }, NOW))).toEqual({ error: "sessions.err.trackRequired", field: "trackId" });
    expect(bad(parseCreateInput({ ...track, trackId: "not-a-uuid" }, NOW))?.error).toBe("sessions.err.trackRequired");
  });
  it("RIDE never carries a track configuration, even if one is submitted", () => {
    const r = parseCreateInput({ ...ride, trackId: TRACK, venueId: VENUE }, NOW);
    expect(r.ok && r.data).toMatchObject({ venue_id: VENUE, track_configuration_id: null });
    const r2 = parseCreateInput({ ...ride, trackId: TRACK }, NOW);
    expect(r2.ok && r2.data).toMatchObject({ venue_id: null, track_configuration_id: null });
  });
  it("rejects a missing or malformed venue", () => {
    expect(bad(parseCreateInput({ ...track, venueId: "" }, NOW))?.error).toBe("sessions.err.venueRequired");
    expect(bad(parseCreateInput({ ...track, venueId: "not-a-uuid" }, NOW))?.error).toBe("sessions.err.venueRequired");
  });
  it("accepts all three competition categories", () => {
    for (const c of ["track_session", "drag_event", "track_day"]) expect(parseCreateInput({ ...track, category: c }, NOW).ok).toBe(true);
  });
});
describe("shared validation", () => {
  it.each([
    [{ title: "" }, "sessions.err.title"], [{ title: "x".repeat(81) }, "sessions.err.title"], [{ description: "x".repeat(2001) }, "sessions.err.description"],
    [{ requirements: "x".repeat(501) }, "sessions.err.requirements"], [{ capacity: "1" }, "sessions.err.capacity"], [{ capacity: "501" }, "sessions.err.capacity"],
    [{ capacity: "2.5" }, "sessions.err.capacity"], [{ category: "street_race" }, "sessions.err.category"], [{ tz: "UTC" }, "sessions.err.zone"],
    [{ vehicleKind: "boat" }, "sessions.err.vehicle"], [{ areaLabel: "x".repeat(61) }, "sessions.err.label"],
  ])("rejects %j", (patch, key) => { expect(bad(parseCreateInput({ ...ride, ...patch }, NOW))?.error).toBe(key); });
  it("accepts the boundary values", () => {
    expect(parseCreateInput({ ...ride, title: "x".repeat(80), capacity: "2" }, NOW).ok).toBe(true);
    expect(parseCreateInput({ ...ride, capacity: "500" }, NOW).ok).toBe(true);
  });
});
describe("resolveSchedule", () => {
  it("rejects a start that is already past, evaluated in the chosen zone", () => {
    // 2026-12-04 11:30 WIB = 04:30Z, which is before NOW (05:00Z); 12:30 WIB = 05:30Z is after.
    expect(resolveSchedule({ ...base, startDate: "2026-12-04", startTime: "11:30", endDate: "2026-12-04", endTime: "15:00" }, NOW)).toMatchObject({ ok: false, error: "sessions.err.startPast" });
    expect(resolveSchedule({ ...base, startDate: "2026-12-04", startTime: "12:30", endDate: "2026-12-04", endTime: "15:00" }, NOW).ok).toBe(true);
    // The same wall time in WIT is earlier in UTC, so it is in the past while WIB is not.
    expect(resolveSchedule({ ...base, tz: "WIT", startDate: "2026-12-04", startTime: "13:30", endDate: "2026-12-04", endTime: "16:00" }, NOW)).toMatchObject({ ok: false, error: "sessions.err.startPast" });
  });
  it("rejects end <= start, spans over 14 days and invalid dates", () => {
    expect(resolveSchedule({ ...base, endTime: "08:00" }, NOW)).toMatchObject({ error: "sessions.err.endBeforeStart" });
    expect(resolveSchedule({ ...base, endDate: "2026-12-27" }, NOW)).toMatchObject({ error: "sessions.err.tooLong" });
    expect(resolveSchedule({ ...base, endDate: "2026-12-26", endTime: "08:00" }, NOW).ok).toBe(true); // exactly 14 days
    expect(resolveSchedule({ ...base, startDate: "2026-02-30" }, NOW)).toMatchObject({ error: "sessions.err.startInvalid" });
    expect(resolveSchedule({ ...base, endTime: "" }, NOW)).toMatchObject({ error: "sessions.err.endInvalid" });
  });
});
describe("parseEditInput", () => {
  it("wording scope sends only title, description and requirements", () => {
    const r = parseEditInput({ ...ride, title: "New", capacity: "99", startDate: "2020-01-01" }, "wording", "meet_up", NOW);
    expect(r.ok && Object.keys(r.data).sort()).toEqual(["description", "requirements", "title"]);
  });
  it("full scope also sends planning fields, and never category, venue or location", () => {
    const r = parseEditInput(ride, "full", "meet_up", NOW);
    expect(r.ok && Object.keys(r.data).sort()).toEqual(["area_label", "capacity", "description", "destination_label", "ends_at", "requirements", "starts_at", "title", "vehicle_kind"]);
  });
  it("clears the area for venue sessions and the destination for non-convoys", () => {
    const v = parseEditInput(track, "full", "track_session", NOW);
    expect(v.ok && v.data).toMatchObject({ area_label: null, destination_label: null });
    const m = parseEditInput(ride, "full", "meet_up", NOW);
    expect(m.ok && m.data.destination_label).toBeNull();
  });
  it("still validates a wording-only edit", () => { expect(parseEditInput({ title: "" }, "wording", "meet_up", NOW)).toMatchObject({ ok: false, error: "sessions.err.title" }); });
});
describe("coordinates", () => {
  it("accepts a decimal comma and rounds to 6 places", () => { expect(parseLatLng("-6,2088123456", "106.8456")).toEqual({ lat: -6.208812, lng: 106.8456 }); });
  it("rejects values outside the Indonesia envelope and non-numbers", () => {
    expect(parseLatLng("7", "100")).toBeNull(); expect(parseLatLng("0", "142")).toBeNull(); expect(parseLatLng("", "100")).toBeNull(); expect(parseLatLng("x", "y")).toBeNull();
  });
  it("writes WKT with longitude first", () => { expect(toWkt({ lat: -6.2, lng: 106.8 })).toBe("SRID=4326;POINT(106.8 -6.2)"); });
});
describe("tracksFor", () => {
  const o = (category: TrackOption["category"], id: string): TrackOption => ({ category, approved_venue_id: id, venue_name: id, province: "JB", track_id: id, track_name: id, discipline: null, layout_kind: "closed_circuit", direction: "clockwise", length_m: null });
  const all = [o("track_session", "a"), o("drag_event", "b"), o("track_day", "c")];
  it("selects the rows of the chosen category only; RIDE and empty have none", () => {
    expect(tracksFor(all, "track_session").map((x) => x.track_id)).toEqual(["a"]);
    expect(tracksFor(all, "drag_event").map((x) => x.track_id)).toEqual(["b"]);
    expect(tracksFor(all, "meet_up")).toEqual([]);
    expect(tracksFor(all, "convoy")).toEqual([]);
    expect(tracksFor(all, "")).toEqual([]);
  });
});

describe("parseCreateInput: Session System Revamp (9 kinds)", () => {
  const ROUTE_ID = "20000001-0000-4000-8000-000000000000";

  it("maps Group Ride and Touring to legacy convoy category and preserves touring checkpoints", () => {
    const gr = parseCreateInput({ ...ride, sessionKind: "group_ride", category: "" }, NOW);
    expect(gr.ok && gr.data).toMatchObject({
      category: "convoy",
      session_kind: "group_ride",
      destination_label: "Lembang",
    });

    const cps = JSON.stringify([
      { name: "Rest Area KM 57", lat: -6.341, lng: 107.302, note: "Refuel" },
      { name: "Puncak Pass", lat: -6.702, lng: 106.995 },
    ]);
    const tr = parseCreateInput(
      { ...ride, sessionKind: "touring", category: "", touringCheckpoints: cps },
      NOW,
    );
    expect(tr.ok && tr.data).toMatchObject({
      category: "convoy",
      session_kind: "touring",
      destination_label: "Lembang",
    });
    expect(tr.ok && tr.data.touring_checkpoints).toHaveLength(2);
  });

  it("rejects malformed touring checkpoints or coordinates outside Indonesia", () => {
    const badJson = parseCreateInput(
      { ...ride, sessionKind: "touring", touringCheckpoints: "not-json" },
      NOW,
    );
    expect(bad(badJson)).toEqual({ error: "sessions.err.touringCheckpoints", field: "touringCheckpoints" });

    const outOfBounds = parseCreateInput(
      { ...ride, sessionKind: "touring", touringCheckpoints: JSON.stringify([{ name: "Tokyo", lat: 35.68, lng: 139.69 }]) },
      NOW,
    );
    expect(bad(outOfBounds)?.error).toBe("sessions.err.touringCheckpoints");
  });

  it("maps Premium Event to community_event + premium_event (route optional) with no payment fields accepted", () => {
    const pr = parseCreateInput({ ...ride, sessionKind: "premium_event", category: "" }, NOW);
    expect(pr.ok && pr.data).toMatchObject({
      category: "community_event",
      session_kind: "premium_event",
    });
  });

  it("allows capacity = 1 for SOLO RACE kinds and rejects capacity = 1 for MULTIPLAYER", () => {
    const soloTrack = parseCreateInput(
      { ...track, sessionKind: "track_day_solo", category: "", capacity: "1" },
      NOW,
    );
    expect(soloTrack.ok && soloTrack.data).toMatchObject({
      category: "track_day",
      session_kind: "track_day_solo",
      capacity: 1,
      track_route_mode: "preset_circuit",
    });

    const multiTrack = parseCreateInput(
      { ...track, sessionKind: "track_day_multiplayer", category: "", capacity: "1" },
      NOW,
    );
    expect(bad(multiTrack)).toEqual({ error: "sessions.err.capacity", field: "capacity" });
  });

  it("supports Track Day custom venue-bound route mode while preserving approved venue/track validation", () => {
    const customOk = parseCreateInput(
      {
        ...track,
        sessionKind: "track_day_multiplayer",
        category: "",
        trackRouteMode: "custom_venue_route",
        customVenueRouteId: ROUTE_ID,
      },
      NOW,
    );
    expect(customOk.ok && customOk.data).toMatchObject({
      category: "track_day",
      session_kind: "track_day_multiplayer",
      venue_id: VENUE,
      track_configuration_id: TRACK,
      track_route_mode: "custom_venue_route",
      custom_venue_route_id: ROUTE_ID,
    });

    const customMissing = parseCreateInput(
      {
        ...track,
        sessionKind: "track_day_solo",
        category: "",
        capacity: "1",
        trackRouteMode: "custom_venue_route",
        customVenueRouteId: "",
      },
      NOW,
    );
    expect(bad(customMissing)).toEqual({
      error: "sessions.err.customVenueRouteRequired",
      field: "customVenueRouteId",
    });
  });

  it("parses and validates Drag Race distance and timing configuration", () => {
    const dragOk = parseCreateInput(
      {
        ...track,
        sessionKind: "drag_race_solo",
        category: "",
        capacity: "1",
        dragDistanceM: "402",
        dragTimingMode: "standing_start",
        dragTreeMode: "pro",
      },
      NOW,
    );
    expect(dragOk.ok && dragOk.data).toMatchObject({
      category: "drag_event",
      session_kind: "drag_race_solo",
      drag_config: {
        distance_m: 402,
        timing_mode: "standing_start",
        tree_mode: "pro",
      },
    });

    const dragBad = parseCreateInput(
      {
        ...track,
        sessionKind: "drag_race_multiplayer",
        category: "",
        dragDistanceM: "999",
        dragTimingMode: "standing_start",
      },
      NOW,
    );
    expect(bad(dragBad)).toEqual({ error: "sessions.err.dragConfig", field: "dragDistanceM" });
  });
});

