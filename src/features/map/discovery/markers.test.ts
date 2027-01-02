import { describe, expect, it } from "vitest";
import { classifySpotMarker } from "./markers";
import type { Spot } from "./spots";
import type { PublicSession } from "./types";

function makeSession(overrides: Partial<PublicSession>): PublicSession {
  return {
    id: "sess-1",
    category: "convoy",
    status: "open",
    vehicleKind: "motorcycle",
    startsAt: "2026-12-31T13:00:00.000Z",
    endsAt: "2026-12-31T16:00:00.000Z",
    capacity: 10,
    acceptsRequests: true,
    venueId: null,
    venueName: null,
    lat: -6.2,
    lon: 106.8,
    distanceM: 1200,
    ...overrides,
  };
}

function makeSpot(sessions: PublicSession[]): Spot {
  return { key: "spot-1", lat: -6.2, lon: 106.8, sessions };
}

describe("classifySpotMarker", () => {
  it("classifies compete categories as compete", () => {
    expect(classifySpotMarker(makeSpot([makeSession({ category: "track_session" })]))).toBe("compete");
    expect(classifySpotMarker(makeSpot([makeSession({ category: "drag_event" })]))).toBe("compete");
    expect(classifySpotMarker(makeSpot([makeSession({ category: "track_day" })]))).toBe("compete");
  });

  it("classifies ride categories as ride", () => {
    expect(classifySpotMarker(makeSpot([makeSession({ category: "convoy" })]))).toBe("ride");
  });

  it("classifies frozen sessions as frozen", () => {
    expect(classifySpotMarker(makeSpot([makeSession({ acceptsRequests: false })]))).toBe("frozen");
  });

  it("classifies multi-session spots as stack", () => {
    expect(
      classifySpotMarker(makeSpot([makeSession({ id: "a" }), makeSession({ id: "b", category: "track_day" })])),
    ).toBe("stack");
  });
});
