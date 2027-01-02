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

describe("zoom-aware spatial clustering (Phase 9)", () => {
  it("disables spatial clustering at high zoom (>= 10) and tightens cells progressively as zoom widens", async () => {
    const { clusterCellDegForZoom, clusterSpotsByZoom } = await import("./markers");
    expect(clusterCellDegForZoom(11)).toBe(0);
    expect(clusterCellDegForZoom(10)).toBe(0);
    expect(clusterCellDegForZoom(9)).toBeGreaterThan(0);
    expect(clusterCellDegForZoom(7.5)).toBeGreaterThan(clusterCellDegForZoom(9));

    const nearA: Spot = { key: "a", lat: -6.201, lon: 106.801, sessions: [makeSession({ id: "a", lat: -6.201, lon: 106.801 })] };
    const nearB: Spot = { key: "b", lat: -6.212, lon: 106.812, sessions: [makeSession({ id: "b", category: "track_day", lat: -6.212, lon: 106.812 })] };
    const farC: Spot = { key: "c", lat: -6.5, lon: 106.9, sessions: [makeSession({ id: "c", category: "track_session", lat: -6.5, lon: 106.9 })] };

    // At zoom 11 -> all 3 remain individual spots
    const highZoom = clusterSpotsByZoom([nearA, nearB, farC], 11);
    expect(highZoom.every((c) => c.kind === "spot")).toBe(true);
    expect(highZoom).toHaveLength(3);

    // At zoom 8 -> nearA and nearB cluster cleanly while farC (~33 km away) stays separate!
    const lowZoom = clusterSpotsByZoom([nearA, nearB, farC], 8);
    expect(lowZoom).toHaveLength(2);
    const cluster = lowZoom.find((c) => c.kind === "cluster");
    expect(cluster).toBeTruthy();
    if (cluster?.kind === "cluster") {
      expect(cluster.sessionCount).toBe(2);
      expect(cluster.dominantKinds.length).toBeGreaterThanOrEqual(1);
    }
  });
});
