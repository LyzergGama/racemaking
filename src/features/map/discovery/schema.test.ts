import { expect, test } from "vitest";
import { parseDiscoveryResponse } from "./schema";
import { DiscoveryError } from "./types";
import { rawCell, rawCollection, rawPoint } from "./fixtures.test-util";

test("the points tier maps to the safe public projection", () => {
  const r = parseDiscoveryResponse(rawCollection("points", [rawPoint({ category: "convoy", vehicle_kind: "car", status: "open", capacity: 12 })]));
  expect(r.tier).toBe("points");
  if (r.tier !== "points") return;
  expect(r.sessions).toHaveLength(1);
  expect(r.sessions[0]).toEqual({ id: "d0000002-0000-0000-0000-000000000000", category: "convoy", vehicleKind: "car", status: "open", startsAt: "2026-12-10T03:00:00+00:00", endsAt: "2026-12-10T08:00:00+00:00", capacity: 12, venueId: null, venueName: null, lon: 106.825, lat: -6.225 });
});

test("fields the public RPC must never send are not carried through even if they appear", () => {
  const leaky = rawPoint({ organizer_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", meeting_point: "POINT(106.81234 -6.20987)", description: "d", requirements: "r", title: "T", area_label: "A", destination_label: "D", residential_confirmed: true, location_visibility: "coarse" });
  const r = parseDiscoveryResponse(rawCollection("points", [leaky]));
  if (r.tier !== "points") throw new Error("tier");
  expect(Object.keys(r.sessions[0]).sort()).toEqual(["capacity", "category", "endsAt", "id", "lat", "lon", "startsAt", "status", "vehicleKind", "venueId", "venueName"]);
  expect(JSON.stringify(r)).not.toContain("organizer");
  expect(JSON.stringify(r)).not.toContain("106.81234");
  expect(JSON.stringify(r)).not.toContain("meeting");
});

test("the cells tier maps to counts at coarse centres only", () => {
  const r = parseDiscoveryResponse(rawCollection("cells", [rawCell(5), rawCell(1, [107.578125, -6.328125])]));
  expect(r.tier).toBe("cells");
  if (r.tier !== "cells") return;
  expect(r.cells).toEqual([{ lon: 106.171875, lat: -6.328125, count: 5 }, { lon: 107.578125, lat: -6.328125, count: 1 }]);
});

test("a venue session keeps its venue name and id", () => {
  const r = parseDiscoveryResponse(rawCollection("points", [rawPoint({ category: "track_session", venue_id: "00000d01-0000-0000-0000-000000000000", venue_name: "D circuit" }, [106.9, -6.5])]));
  if (r.tier !== "points") throw new Error("tier");
  expect(r.sessions[0].venueName).toBe("D circuit");
});

test("a COMPETE session without a venue is refused, not drawn", () => {
  for (const category of ["track_session", "drag_event", "track_day"]) {
    const r = parseDiscoveryResponse(rawCollection("points", [rawPoint({ category })]));
    if (r.tier !== "points") throw new Error("tier");
    expect(r.sessions).toHaveLength(0);
    expect(r.dropped).toBe(1);
  }
});

test("statuses that are never public are refused", () => {
  for (const status of ["draft", "in_progress", "completed", "cancelled", "expired"]) {
    const r = parseDiscoveryResponse(rawCollection("points", [rawPoint({ status })]));
    if (r.tier !== "points") throw new Error("tier");
    expect(r.sessions).toHaveLength(0);
  }
});

test("malformed features are dropped and counted, the rest are kept", () => {
  const good = rawPoint();
  const r = parseDiscoveryResponse(rawCollection("points", [good, rawPoint({ id: "not-a-uuid" }), rawPoint({ category: "street_race" }), rawPoint({ capacity: 1.5 }), rawPoint({ starts_at: "soon" }), rawPoint({}, [999, 0]), rawPoint({}, "x"), null, 7]));
  if (r.tier !== "points") throw new Error("tier");
  expect(r.sessions).toHaveLength(1);
  expect(r.dropped).toBe(8);
});

test("cells with a bad count are dropped", () => {
  const r = parseDiscoveryResponse(rawCollection("cells", [rawCell(0), rawCell(-2), rawCell("3"), rawCell(2.5), rawCell(4)]));
  if (r.tier !== "cells") throw new Error("tier");
  expect(r.cells).toHaveLength(1);
});

test("truncated is passed through", () => {
  expect(parseDiscoveryResponse(rawCollection("cells", [rawCell(1)], true)).truncated).toBe(true);
});

test("a wrong envelope is an invalid_response error", () => {
  for (const bad of [null, "x", [], {}, { type: "FeatureCollection", tier: "points", features: [] }, { type: "FeatureCollection", tier: "lines", truncated: false, features: [] }, { type: "FeatureCollection", tier: "points", truncated: false, features: "no" }]) {
    let kind = "";
    try {
      parseDiscoveryResponse(bad);
    } catch (e) {
      kind = e instanceof DiscoveryError ? e.kind : "other";
    }
    expect(kind).toBe("invalid_response");
  }
});
