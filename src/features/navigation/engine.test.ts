import { describe, expect, it, vi } from "vitest";
import { createNavigationApiClient } from "./client";
import {
  bearingDeg,
  buildCumulativeDistances,
  cardinalDirection,
  NavigationTracker,
  normalizeHeading,
  polylineBounds,
  projectOntoPolyline,
  splitRouteAtProgress,
} from "./geo";
import { requestNavigationWakeLock, startNavigationGps, type NavigationGpsEnv } from "./gps";
import {
  formatEtaClock,
  formatNavDistance,
  formatNavDuration,
  formatSpeedKmh,
  formatStepInstruction,
} from "./instructions";
import type { LivePosition, NavigationRoute } from "./types";

function makeLShapedRoute(): NavigationRoute {
  // ~550 m East along lat -6.535, then ~550 m North along lng 106.855
  const coordinates: [number, number][] = [
    [106.85, -6.535],
    [106.8525, -6.535],
    [106.855, -6.535],
    [106.855, -6.5325],
    [106.855, -6.53],
  ];
  return {
    provider: "osrm",
    profile: "motorcycle",
    avoidTolls: true,
    distanceM: 1105,
    durationS: 110,
    coordinates,
    steps: [
      {
        index: 0,
        maneuverType: "depart",
        modifier: "straight",
        roadName: "Jl. Sirkuit Sentul",
        instruction: "",
        distanceM: 552,
        durationS: 55,
        location: coordinates[0],
        bearingAfterDeg: 90,
        exitNumber: null,
        geometryIndex: 0,
      },
      {
        index: 1,
        maneuverType: "turn",
        modifier: "left",
        roadName: "Jl. MH Thamrin",
        instruction: "",
        distanceM: 553,
        durationS: 55,
        location: coordinates[2],
        bearingAfterDeg: 0,
        exitNumber: null,
        geometryIndex: 2,
      },
      {
        index: 2,
        maneuverType: "arrive",
        modifier: null,
        roadName: "Jl. MH Thamrin",
        instruction: "",
        distanceM: 0,
        durationS: 0,
        location: coordinates[4],
        bearingAfterDeg: null,
        exitNumber: null,
        geometryIndex: 4,
      },
    ],
    fetchedAtMs: 1_700_000_000_000,
  };
}

function pos(lng: number, lat: number, monoMs: number, overrides: Partial<LivePosition> = {}): LivePosition {
  return {
    lat,
    lng,
    accuracyM: 6,
    headingDeg: 90,
    speedMps: 12,
    timestampMs: 1_700_000_000_000 + monoMs,
    monoMs,
    ...overrides,
  };
}

describe("Navigation geometry utilities", () => {
  it("computes bearings, normalized headings, and 8-point cardinal directions", () => {
    expect(normalizeHeading(-10)).toBe(350);
    expect(normalizeHeading(370)).toBe(10);
    expect(bearingDeg([106.85, -6.535], [106.85, -6.525])).toBeCloseTo(0, 0); // North
    expect(bearingDeg([106.85, -6.535], [106.86, -6.535])).toBeCloseTo(90, 0); // East
    expect(bearingDeg([106.85, -6.535], [106.85, -6.545])).toBeCloseTo(180, 0); // South
    expect(cardinalDirection(0)).toBe("N");
    expect(cardinalDirection(45)).toBe("NE");
    expect(cardinalDirection(270)).toBe("W");
    expect(cardinalDirection(null)).toBe("--");
  });

  it("projects onto polyline with continuity bias and splits passed/remaining geometry", () => {
    const coords: [number, number][] = [
      [106.85, -6.535],
      [106.855, -6.535],
      [106.855, -6.53],
    ];
    const cum = buildCumulativeDistances(coords);
    const proj = projectOntoPolyline([106.8525, -6.535], coords, cum, 0);
    expect(proj.segmentIndex).toBe(0);
    expect(proj.distanceToRouteM).toBeLessThan(2);
    expect(proj.alongDistanceM).toBeGreaterThan(250);

    const split = splitRouteAtProgress(coords, proj.segmentIndex, proj.snapped);
    expect(split.passed.length).toBe(2);
    expect(split.remaining.length).toBe(3);

    const bounds = polylineBounds(coords);
    expect(bounds).toEqual([
      [106.85, -6.535],
      [106.855, -6.53],
    ]);
  });
});

describe("NavigationTracker state machine", () => {
  it("advances turn steps monotonically, updates ETA, and detects arrival within 35 m", () => {
    const route = makeLShapedRoute();
    const tracker = new NavigationTracker(route);
    const baseWall = 1_700_000_000_000;

    // 1. Midpoint on first leg approaching left turn at [106.855, -6.535]
    const p1 = tracker.update(pos(106.8525, -6.535, 1000), baseWall + 1000);
    expect(p1.currentStepIndex).toBe(1);
    expect(p1.nextStepIndex).toBe(2);
    expect(p1.distanceToNextManeuverM).toBeGreaterThan(240);
    expect(p1.distanceToNextManeuverM).toBeLessThan(310);
    expect(p1.offRoute).toBe(false);
    expect(p1.arrived).toBe(false);

    // 2. Passed the left turn (> 15 m north on Jl. MH Thamrin) -> advances to arrive step
    const p2 = tracker.update(pos(106.855, -6.5345, 5000, { headingDeg: 0 }), baseWall + 5000);
    expect(p2.currentStepIndex).toBe(2);
    expect(p2.nextStepIndex).toBeNull();
    expect(p2.remainingDistanceM).toBeLessThan(p1.remainingDistanceM);

    // 3. Reaches within 15 m of destination -> arrives!
    const p3 = tracker.update(pos(106.855, -6.5301, 20_000, { headingDeg: 0 }), baseWall + 20_000);
    expect(p3.arrived).toBe(true);
    expect(p3.remainingDistanceM).toBe(0);
    expect(p3.remainingDurationS).toBe(0);
  });

  it("triggers reroute only after sustained off-route deviation, ignores noisy fixes, and enforces cooldown", () => {
    const route = makeLShapedRoute();
    const tracker = new NavigationTracker(route);

    // Noisy 85 m accuracy fix far away -> should NOT trigger off-route
    const noisy = tracker.update(pos(106.8525, -6.537, 1000, { accuracyM: 85 }));
    expect(noisy.offRoute).toBe(false);
    expect(noisy.shouldReroute).toBe(false);

    // Accurate fix ~110 m south of route -> offRoute=true, but < 4 s and only 1 fix -> no reroute yet
    const off1 = tracker.update(pos(106.8525, -6.536, 2000, { accuracyM: 8 }));
    expect(off1.offRoute).toBe(true);
    expect(off1.shouldReroute).toBe(false);

    // Still off-route after 4.5 s -> shouldReroute=true!
    const off2 = tracker.update(pos(106.8526, -6.536, 6500, { accuracyM: 8 }));
    expect(off2.offRoute).toBe(true);
    expect(off2.shouldReroute).toBe(true);

    // Mark reroute triggered -> cooldown suppresses immediate re-trigger for 10 s
    tracker.markRerouteTriggered(6500);
    const duringCooldown = tracker.update(pos(106.8527, -6.536, 12_000, { accuracyM: 8 }));
    expect(duringCooldown.shouldReroute).toBe(false);

    // Replacing route resets tracker cleanly onto new geometry
    tracker.replaceRoute(route, 12_500);
    const onNew = tracker.update(pos(106.85, -6.535, 13_000, { accuracyM: 6 }));
    expect(onNew.offRoute).toBe(false);
    expect(onNew.currentStepIndex).toBe(1);
  });
});

describe("Indonesian instruction & telemetry formatters", () => {
  it("formats all maneuver types cleanly", () => {
    expect(formatStepInstruction({ maneuverType: "depart", modifier: "straight", roadName: "Jl. Sudirman", instruction: "", exitNumber: null })).toBe(
      "Mulai perjalanan menuju Jl. Sudirman",
    );
    expect(formatStepInstruction({ maneuverType: "turn", modifier: "left", roadName: "Jl. Thamrin", instruction: "", exitNumber: null })).toBe(
      "Belok kiri ke Jl. Thamrin",
    );
    expect(formatStepInstruction({ maneuverType: "turn", modifier: "sharp_right", roadName: "", instruction: "", exitNumber: null })).toBe(
      "Belok tajam kanan",
    );
    expect(formatStepInstruction({ maneuverType: "roundabout", modifier: null, roadName: "Jl. Asia Afrika", instruction: "", exitNumber: 2 })).toBe(
      "Di bundaran, ambil pintu keluar ke-2 ke Jl. Asia Afrika",
    );
    expect(formatStepInstruction({ maneuverType: "fork", modifier: "slight_left", roadName: "Tol Jagorawi", instruction: "", exitNumber: null })).toBe(
      "Di persimpangan, ambil jalur kiri ke Tol Jagorawi",
    );
    expect(formatStepInstruction({ maneuverType: "uturn", modifier: "uturn", roadName: "Jl. Raya Bogor", instruction: "", exitNumber: null })).toBe(
      "Putar balik di Jl. Raya Bogor",
    );
    expect(formatStepInstruction({ maneuverType: "arrive", modifier: null, roadName: "Sentul", instruction: "", exitNumber: null })).toBe(
      "Tiba di tujuan (Sentul)",
    );
  });

  it("formats distances, durations, speed, and ETA clock", () => {
    expect(formatNavDistance(42)).toBe("40 m");
    expect(formatNavDistance(354)).toBe("350 m");
    expect(formatNavDistance(2450)).toBe("2,5 km");
    expect(formatNavDistance(14800)).toBe("15 km");
    expect(formatNavDuration(45)).toBe("1 mnt");
    expect(formatNavDuration(900)).toBe("15 mnt");
    expect(formatNavDuration(4500)).toBe("1 jam 15 mnt");
    expect(formatSpeedKmh(0.3)).toBe(0);
    expect(formatSpeedKmh(15)).toBe(54);
    expect(formatEtaClock(new Date(2026, 0, 1, 9, 5).getTime())).toBe("09:05");
  });
});

describe("Foreground GPS helper & Wake Lock", () => {
  it("fails cleanly on insecure context and unsupported geolocation", () => {
    const errs: string[] = [];
    startNavigationGps(
      { onPosition: () => undefined, onSignalError: (e) => errs.push(e) },
      { isSecureContext: false, geolocation: null, nowMono: () => 0 },
    );
    startNavigationGps(
      { onPosition: () => undefined, onSignalError: (e) => errs.push(e) },
      { isSecureContext: true, geolocation: null, nowMono: () => 0 },
    );
    expect(errs).toEqual(["insecure", "unsupported"]);
  });

  it("drops fixes while hidden and derives course-over-ground heading + speed fallback", () => {
    let onSuccess: PositionCallback | null = null;
    let onError: PositionErrorCallback | null = null;
    let hidden = false;
    let clock = 1000;
    const clearWatch = vi.fn();
    const positions: LivePosition[] = [];
    const errors: string[] = [];

    const env: NavigationGpsEnv = {
      isSecureContext: true,
      geolocation: {
        watchPosition: (s, e) => {
          onSuccess = s;
          onError = e ?? null;
          return 77;
        },
        clearWatch,
      },
      nowMono: () => clock,
      isHidden: () => hidden,
    };

    const handle = startNavigationGps(
      {
        onPosition: (p) => positions.push(p),
        onSignalError: (e) => errors.push(e),
      },
      env,
    );

    const makePos = (lat: number, lng: number, acc = 8): GeolocationPosition =>
      ({
        timestamp: 1_700_000_000_000 + clock,
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: acc,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        toJSON: () => ({}),
      }) as GeolocationPosition;

    onSuccess!(makePos(-6.535, 106.85));
    // Hidden tab update must be dropped (foreground-only guarantee)
    hidden = true;
    clock = 2000;
    onSuccess!(makePos(-6.534, 106.85));
    expect(positions).toHaveLength(1);

    // Visible again ~111 m North -> derives heading ~0 deg and speed ~55.5 m/s
    hidden = false;
    clock = 3000;
    onSuccess!(makePos(-6.534, 106.85));
    expect(positions).toHaveLength(2);
    expect(positions[1].headingDeg).toBeCloseTo(0, 0);
    expect(positions[1].speedMps).toBeGreaterThan(50);

    // Permission denied maps to "denied"
    onError!({ code: 1, message: "denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    expect(errors).toEqual(["denied"]);

    handle.stop();
    expect(clearWatch).toHaveBeenCalledWith(77);
  });

  it("handles Screen Wake Lock supported, active, and unsupported gracefully", async () => {
    const unsupported = await requestNavigationWakeLock({});
    expect(unsupported.supported).toBe(false);
    expect(unsupported.active).toBe(false);

    const release = vi.fn(async () => undefined);
    const active = await requestNavigationWakeLock({
      wakeLock: { request: async () => ({ release }) },
    });
    expect(active.supported).toBe(true);
    expect(active.active).toBe(true);
    await active.release();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("Navigation API client", () => {
  it("normalizes error codes and propagates AbortError cleanly", async () => {
    const client503 = createNavigationApiClient(
      (async () =>
        new Response(JSON.stringify({ code: "routing_not_configured" }), { status: 503 })) as unknown as typeof fetch,
    );
    const res = await client503.calculateRoute({
      origin: { lat: -6.535, lng: 106.85 },
      destination: { lat: -6.525, lng: 106.86 },
      profile: "motorcycle",
      avoidTolls: true,
    });
    expect(res).toEqual({ ok: false, code: "routing_not_configured" });

    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    const clientAbort = createNavigationApiClient(
      (async () => {
        throw abortErr;
      }) as unknown as typeof fetch,
    );
    await expect(clientAbort.searchDestinations({ query: "Sentul" })).rejects.toThrow("aborted");
  });
});
