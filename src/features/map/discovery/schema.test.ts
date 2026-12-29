import { expect, test } from "vitest";
import { parseDiscoveryResponse } from "./schema";
import { DISCOVERY_RADIUS_M, DiscoveryError } from "./types";
import { rawCollection, rawPoint } from "./fixtures.test-util";

test("maps a sessions_nearby FeatureCollection to the safe public projection", () => {
  const r = parseDiscoveryResponse(
    rawCollection([rawPoint({ category: "convoy", vehicle_kind: "car", status: "open", capacity: 12, distance_m: 4250, accepts_requests: true })]),
  );
  expect(r.radiusM).toBe(DISCOVERY_RADIUS_M);
  expect(r.sort).toBe("distance");
  expect(r.truncated).toBe(false);
  expect(r.sessions).toHaveLength(1);
  expect(r.sessions[0]).toEqual({
    id: "d0000002-0000-0000-0000-000000000000",
    category: "convoy",
    vehicleKind: "car",
    status: "open",
    startsAt: "2026-12-10T03:00:00+00:00",
    endsAt: "2026-12-10T08:00:00+00:00",
    capacity: 12,
    venueId: null,
    venueName: null,
    lon: 106.825,
    lat: -6.225,
    distanceM: 4250,
    acceptsRequests: true,
  });
});

test("strips private, free-text, count, and check-in metadata fields even if injected", () => {
  const leaky = rawPoint({
    organizer_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    meeting_point: "POINT(106.81234 -6.20987)",
    description: "secret",
    requirements: "helmet",
    title: "Secret Title",
    area_label: "Kemang",
    destination_label: "Puncak",
    residential_confirmed: true,
    location_visibility: "coarse",
    active_count: 5,
    seats_left: 7,
    deadline: "2026-12-10T03:00:00Z",
    opened_by: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    radius_m: 100,
  });
  const r = parseDiscoveryResponse(rawCollection([leaky]));
  expect(Object.keys(r.sessions[0]).sort()).toEqual([
    "acceptsRequests",
    "capacity",
    "category",
    "distanceM",
    "endsAt",
    "id",
    "lat",
    "lon",
    "startsAt",
    "status",
    "vehicleKind",
    "venueId",
    "venueName",
  ]);
  const serialized = JSON.stringify(r);
  for (const forbidden of ["organizer", "106.81234", "meeting", "Secret Title", "Kemang", "Puncak", "active_count", "seats_left", "deadline", "opened_by"]) {
    expect(serialized).not.toContain(forbidden);
  }
});

test("preserves frozen open sessions (status=open, accepts_requests=false) and clamps acceptsRequests on non-open statuses", () => {
  const r = parseDiscoveryResponse(
    rawCollection([
      rawPoint({ id: "d0000002-0000-0000-0000-000000000001", status: "open", accepts_requests: false }),
      rawPoint({ id: "d0000002-0000-0000-0000-000000000002", status: "published", accepts_requests: true }),
      rawPoint({ id: "d0000002-0000-0000-0000-000000000003", status: "full", accepts_requests: true }),
    ]),
  );
  expect(r.sessions.map((s) => [s.status, s.acceptsRequests])).toEqual([
    ["open", false],
    ["published", false],
    ["full", false],
  ]);
});

test("drops any feature with distance_m outside [0, 100000] (defence in depth)", () => {
  const r = parseDiscoveryResponse(
    rawCollection([
      rawPoint({ id: "d0000002-0000-0000-0000-000000000001", distance_m: 100_000 }),
      rawPoint({ id: "d0000002-0000-0000-0000-000000000002", distance_m: 100_001 }),
      rawPoint({ id: "d0000002-0000-0000-0000-000000000003", distance_m: -1 }),
      rawPoint({ id: "d0000002-0000-0000-0000-000000000004", distance_m: "500" }),
    ]),
  );
  expect(r.sessions).toHaveLength(1);
  expect(r.sessions[0].distanceM).toBe(100_000);
  expect(r.dropped).toBe(3);
});

test("a COMPETE session without a venue is refused, not drawn", () => {
  for (const category of ["track_session", "drag_event", "track_day"]) {
    const r = parseDiscoveryResponse(rawCollection([rawPoint({ category })]));
    expect(r.sessions).toHaveLength(0);
    expect(r.dropped).toBe(1);
  }
});

test("statuses that are never public are refused", () => {
  for (const status of ["draft", "in_progress", "completed", "cancelled", "expired"]) {
    const r = parseDiscoveryResponse(rawCollection([rawPoint({ status })]));
    expect(r.sessions).toHaveLength(0);
  }
});

test("malformed features are dropped and counted, valid ones are kept", () => {
  const r = parseDiscoveryResponse(
    rawCollection([
      rawPoint(),
      rawPoint({ id: "not-a-uuid" }),
      rawPoint({ category: "touring" }),
      rawPoint({ capacity: 1.5 }),
      rawPoint({ starts_at: "soon" }),
      rawPoint({ accepts_requests: "yes" }),
      rawPoint({}, [999, 0]),
      rawPoint({}, "x"),
      null,
      7,
    ]),
  );
  expect(r.sessions).toHaveLength(1);
  expect(r.dropped).toBe(9);
});

test("truncated and sort are passed through", () => {
  const r = parseDiscoveryResponse(rawCollection([rawPoint()], { truncated: true, sort: "starts_at" }));
  expect(r.truncated).toBe(true);
  expect(r.sort).toBe("starts_at");
});

test("a wrong envelope or unexpected radius_m throws invalid_response", () => {
  const badEnvelopes = [
    null,
    "x",
    [],
    {},
    rawCollection([], { radius_m: 50_000 }),
    rawCollection([], { radius_m: 200_000 }),
    rawCollection([], { sort: "nearest" }),
    { type: "FeatureCollection", radius_m: 100_000, sort: "distance", features: [] },
    { type: "FeatureCollection", radius_m: 100_000, sort: "distance", truncated: false, features: "no" },
  ];
  for (const bad of badEnvelopes) {
    let kind = "";
    try {
      parseDiscoveryResponse(bad);
    } catch (e) {
      kind = e instanceof DiscoveryError ? e.kind : "other";
    }
    expect(kind).toBe("invalid_response");
  }
});
