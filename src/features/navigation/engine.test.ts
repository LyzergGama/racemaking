import { describe, expect, it, vi } from "vitest";
import { createNavigationApiClient } from "./client";
import {
  bearingDeg,
  buildCumulativeDistances,
  cardinalDirection,
  headingDeltaDeg,
  NavigationTracker,
  normalizeHeading,
  polylineBounds,
  projectOntoPolyline,
  smoothHeadingDeg,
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
    tollAvoidanceEnforced: true,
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

function makeOutAndBackLoopRoute(): NavigationRoute {
  // Outbound East (~600 m along -6.5350), U-turn at 106.8555, return West 12 m south along -6.53511 back to start!
  const coordinates: [number, number][] = [
    [106.85, -6.535],
    [106.8527, -6.535],
    [106.8555, -6.535],
    [106.8555, -6.53511],
    [106.8527, -6.53511],
    [106.85, -6.53511],
  ];
  return {
    provider: "valhalla",
    profile: "motorcycle",
    avoidTolls: true,
    tollAvoidanceEnforced: true,
    distanceM: 1220,
    durationS: 120,
    coordinates,
    steps: [
      {
        index: 0,
        maneuverType: "depart",
        modifier: "straight",
        roadName: "Jl. Raya Timur",
        instruction: "",
        distanceM: 605,
        durationS: 60,
        location: coordinates[0],
        bearingAfterDeg: 90,
        exitNumber: null,
        geometryIndex: 0,
      },
      {
        index: 1,
        maneuverType: "uturn",
        modifier: "uturn",
        roadName: "Jl. Raya Timur",
        instruction: "",
        distanceM: 615,
        durationS: 60,
        location: coordinates[2],
        bearingAfterDeg: 270,
        exitNumber: null,
        geometryIndex: 2,
      },
      {
        index: 2,
        maneuverType: "arrive",
        modifier: null,
        roadName: "Jl. Raya Timur",
        instruction: "",
        distanceM: 0,
        durationS: 0,
        location: coordinates[5],
        bearingAfterDeg: null,
        exitNumber: null,
        geometryIndex: 5,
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
  it("computes bearings, angular deltas, circular heading smoothing, and cardinal directions", () => {
    expect(normalizeHeading(-10)).toBe(350);
    expect(normalizeHeading(370)).toBe(10);
    expect(headingDeltaDeg(350, 10)).toBe(20);
    expect(headingDeltaDeg(90, 270)).toBe(180);
    expect(smoothHeadingDeg(355, 5, 0.5)).toBeCloseTo(0, 5);
    expect(bearingDeg([106.85, -6.535], [106.85, -6.525])).toBeCloseTo(0, 0);
    expect(bearingDeg([106.85, -6.535], [106.86, -6.535])).toBeCloseTo(90, 0);
    expect(bearingDeg([106.85, -6.535], [106.85, -6.545])).toBeCloseTo(180, 0);
    expect(cardinalDirection(0)).toBe("N");
    expect(cardinalDirection(45)).toBe("NE");
    expect(cardinalDirection(270)).toBe("W");
    expect(cardinalDirection(null)).toBe("--");
  });

  it("projects onto polyline with heading awareness and splits passed/remaining geometry", () => {
    const coords: [number, number][] = [
      [106.85, -6.535],
      [106.855, -6.535],
      [106.855, -6.53],
    ];
    const cum = buildCumulativeDistances(coords);
    const proj = projectOntoPolyline([106.8525, -6.535], coords, cum, { hintSegment: 0, hintAlongM: 250, headingDeg: 90 });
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

describe("NavigationTracker state machine & adversarial route-matching cases", () => {
  it("advances turn steps monotonically, updates ETA, and detects arrival within 35 m", () => {
    const route = makeLShapedRoute();
    const tracker = new NavigationTracker(route);
    const baseWall = 1_700_000_000_000;

    const p1 = tracker.update(pos(106.8525, -6.535, 1000), baseWall + 1000);
    expect(p1.currentStepIndex).toBe(1);
    expect(p1.nextStepIndex).toBe(2);
    expect(p1.distanceToNextManeuverM).toBeGreaterThan(240);
    expect(p1.distanceToNextManeuverM).toBeLessThan(310);
    expect(p1.offRoute).toBe(false);
    expect(p1.arrived).toBe(false);

    // Move near the turn and past it -> advances to arrive step
    tracker.update(pos(106.8548, -6.535, 3000, { headingDeg: 90 }), baseWall + 3000);
    const p2 = tracker.update(pos(106.855, -6.5345, 5000, { headingDeg: 0 }), baseWall + 5000);
    expect(p2.currentStepIndex).toBe(2);
    expect(p2.nextStepIndex).toBeNull();
    expect(p2.remainingDistanceM).toBeLessThan(p1.remainingDistanceM);

    // Drive along second leg then arrive within 15 m of destination
    tracker.update(pos(106.855, -6.5325, 12_000, { headingDeg: 0 }), baseWall + 12_000);
    const p3 = tracker.update(pos(106.855, -6.5301, 20_000, { headingDeg: 0 }), baseWall + 20_000);
    expect(p3.arrived).toBe(true);
    expect(p3.remainingDistanceM).toBe(0);
    expect(p3.remainingDurationS).toBe(0);
  });

  it("prevents false arrival and wrong-lane snapping on an out-and-back U-turn loop", () => {
    const loopRoute = makeOutAndBackLoopRoute();
    const tracker = new NavigationTracker(loopRoute);

    // At start of loop (only 12 m from destination on return lane!), traveling East (90°):
    // Must match outbound segment 0, NOT return segment 4, and MUST NOT trigger false arrival!
    const atStart = tracker.update(pos(106.8501, -6.53506, 1000, { headingDeg: 90 }));
    expect(atStart.arrived).toBe(false);
    expect(atStart.segmentIndex).toBe(0);
    expect(atStart.remainingDistanceM).toBeGreaterThan(1000);
    expect(atStart.currentStepIndex).toBe(1); // U-turn ahead

    // Drive outbound -> make U-turn -> return West (270°) -> legitimately arrive!
    tracker.update(pos(106.8527, -6.535, 10_000, { headingDeg: 90 }));
    tracker.update(pos(106.8555, -6.535, 20_000, { headingDeg: 90 }));
    const afterUturn = tracker.update(pos(106.8551, -6.53511, 25_000, { headingDeg: 270 }));
    expect(afterUturn.currentStepIndex).toBe(2); // Arrive step
    expect(afterUturn.arrived).toBe(false);

    tracker.update(pos(106.8527, -6.53511, 35_000, { headingDeg: 270 }));
    const arrivedAtEnd = tracker.update(pos(106.85005, -6.53511, 45_000, { headingDeg: 270 }));
    expect(arrivedAtEnd.arrived).toBe(true);
  });

  it("never advances maneuver steps while off-route and honors exponential backoff cooldown", () => {
    const route = makeLShapedRoute();
    const tracker = new NavigationTracker(route);

    // Start on leg 0
    const start = tracker.update(pos(106.851, -6.535, 1000));
    expect(start.currentStepIndex).toBe(1);

    // Noisy 85 m accuracy fix -> does NOT trigger off-route
    const noisy = tracker.update(pos(106.8525, -6.537, 2000, { accuracyM: 85 }));
    expect(noisy.offRoute).toBe(false);
    expect(noisy.shouldReroute).toBe(false);

    // Accurate fix off-route near leg 1 (> 100 m east of leg 1) -> offRoute=true, step MUST stay locked at 1!
    const off1 = tracker.update(pos(106.8565, -6.533, 3000, { accuracyM: 8 }));
    expect(off1.offRoute).toBe(true);
    expect(off1.currentStepIndex).toBe(1);
    expect(off1.shouldReroute).toBe(false);

    // Still off-route after 4.5 s -> shouldReroute=true!
    const off2 = tracker.update(pos(106.8566, -6.533, 7500, { accuracyM: 8 }));
    expect(off2.shouldReroute).toBe(true);
    expect(off2.currentStepIndex).toBe(1);

    // Custom backoff cooldown (20 s) suppresses reroute until 27,500 ms
    tracker.markRerouteTriggered(7500, 20_000);
    expect(tracker.update(pos(106.8567, -6.533, 20_000, { accuracyM: 8 })).shouldReroute).toBe(false);
    tracker.update(pos(106.8568, -6.533, 24_000, { accuracyM: 8 }));
    expect(tracker.update(pos(106.8569, -6.533, 28_000, { accuracyM: 8 })).shouldReroute).toBe(true);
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

describe("Foreground GPS helper (poor-GPS resilience) & Wake Lock", () => {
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

  it("rejects stale fixes, out-of-range coords, >500m accuracy, multipath teleports, and stationary jitter while recovering after tunnels", () => {
    let onSuccess: PositionCallback | null = null;
    let onError: PositionErrorCallback | null = null;
    let hidden = false;
    let clock = 1000;
    const baseWall = 1_750_000_000_000;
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
      nowWall: () => baseWall + clock,
      isHidden: () => hidden,
    };

    const handle = startNavigationGps(
      {
        onPosition: (p) => positions.push(p),
        onSignalError: (e) => errors.push(e),
      },
      env,
    );

    const makePos = (lat: number, lng: number, acc = 8, tsOffsetMs = 0, speed: number | null = null): GeolocationPosition =>
      ({
        timestamp: baseWall + clock + tsOffsetMs,
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: acc,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed,
          toJSON: () => ({}),
        },
        toJSON: () => ({}),
      }) as GeolocationPosition;

    // 1. Valid initial fix
    onSuccess!(makePos(-6.535, 106.85, 8));
    expect(positions).toHaveLength(1);
    expect(positions[0].headingDeg).toBeNull(); // never fabricated

    // 2. Hidden tab update dropped
    hidden = true;
    clock = 2000;
    onSuccess!(makePos(-6.534, 106.85, 8));
    expect(positions).toHaveLength(1);
    hidden = false;

    // 3. Stale OS cached fix (30 s old) dropped
    clock = 3000;
    onSuccess!(makePos(-6.534, 106.85, 8, -30_000));
    expect(positions).toHaveLength(1);

    // 4. Out-of-range coordinate & 650 m cell-tower accuracy emit "lost"
    clock = 3500;
    onSuccess!(makePos(95, 106.85, 8));
    onSuccess!(makePos(-6.535, 106.85, 650));
    expect(errors).toEqual(["lost", "lost"]);
    expect(positions).toHaveLength(1);

    // 5. Stationary GPS jitter (4 m wobble with 18 m accuracy) -> speed=0, heading stays null (no spinning!)
    clock = 4500;
    onSuccess!(makePos(-6.535035, 106.85, 18));
    expect(positions).toHaveLength(2);
    expect(positions[1].speedMps).toBe(0);
    expect(positions[1].headingDeg).toBeNull();

    // 6. Single multipath teleport (1.1 km in 1 s = 3960 km/h!) -> dropped!
    clock = 5500;
    onSuccess!(makePos(-6.525, 106.85, 10));
    expect(positions).toHaveLength(2);

    // 7. Genuine movement North (~56 m over 3 s = 18.7 m/s, EMA-smoothed from 0 -> ~12.2 m/s) -> accepted & derives heading ~0°!
    clock = 7500;
    onSuccess!(makePos(-6.53453, 106.85, 8));
    expect(positions).toHaveLength(3);
    expect(positions[2].headingDeg).toBeCloseTo(0, 0);
    expect(positions[2].speedMps).toBeGreaterThan(10);
    expect(positions[2].speedMps).toBeLessThan(20);

    // 8. Post-tunnel relocation: 3 coherent fixes 2 km away -> converges on 3rd fix!
    clock = 8500;
    onSuccess!(makePos(-6.515, 106.85, 8));
    clock = 9500;
    onSuccess!(makePos(-6.51501, 106.85, 8));
    expect(positions).toHaveLength(3);
    clock = 10500;
    onSuccess!(makePos(-6.51502, 106.85, 8));
    expect(positions).toHaveLength(4);
    expect(positions[3].lat).toBeCloseTo(-6.51502, 5);

    // 9. Permission denied maps cleanly
    onError!({ code: 1, message: "denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    expect(errors[errors.length - 1]).toBe("denied");

    handle.stop();
    expect(clearWatch).toHaveBeenCalledWith(77);
  });

  it("handles Screen Wake Lock active, external OS release callback, and unsupported gracefully", async () => {
    const unsupported = await requestNavigationWakeLock({});
    expect(unsupported.supported).toBe(false);
    expect(unsupported.active).toBe(false);

    let releaseListener: (() => void) | null = null;
    const onExternalRelease = vi.fn();
    const release = vi.fn(async () => undefined);
    const active = await requestNavigationWakeLock(
      {
        wakeLock: {
          request: async () => ({
            release,
            addEventListener: (_type, fn) => {
              releaseListener = fn;
            },
            removeEventListener: () => {
              releaseListener = null;
            },
          }),
        },
      },
      onExternalRelease,
    );
    expect(active.supported).toBe(true);
    expect(active.active).toBe(true);

    // Simulate OS releasing wake lock (e.g. battery saver / screen dim)
    releaseListener!();
    expect(active.active).toBe(false);
    expect(onExternalRelease).toHaveBeenCalledTimes(1);

    await active.release();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("Navigation API client", () => {
  it("normalizes error codes including motorcycle_profile_unsupported and propagates AbortError cleanly", async () => {
    const clientMoto = createNavigationApiClient(
      (async () =>
        new Response(JSON.stringify({ code: "motorcycle_profile_unsupported" }), { status: 422 })) as unknown as typeof fetch,
    );
    const res = await clientMoto.calculateRoute({
      origin: { lat: -6.535, lng: 106.85 },
      destination: { lat: -6.525, lng: 106.86 },
      profile: "motorcycle",
      avoidTolls: true,
    });
    expect(res).toEqual({ ok: false, code: "motorcycle_profile_unsupported" });

    const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
    const clientAbort = createNavigationApiClient(
      (async () => {
        throw abortErr;
      }) as unknown as typeof fetch,
    );
    await expect(clientAbort.searchDestinations({ query: "Sentul" })).rejects.toThrow("aborted");
  });
});
