import { describe, expect, it } from "vitest";
import { projectPointOntoPolyline, RouteMonitorEngine } from "./monitoring";
import type { SessionRosterMember } from "./types";

// Straight north-south planned route (~2.2 km long along lng 106.820 from lat -6.200 to -6.220)
const STRAIGHT_ROUTE: [number, number][] = [
  [106.82, -6.2],
  [106.82, -6.21],
  [106.82, -6.22],
];

// Hairpin / U-turn route: goes east 1.1 km, turns 180° north by 60 m, then returns west 1.1 km.
// Start [106.800, -6.200] and End [106.800, -6.1995] are only ~55 m apart in straight-line distance,
// yet ~2,260 m apart ALONG THE ROUTE!
const HAIRPIN_ROUTE: [number, number][] = [
  [106.8, -6.2],
  [106.81, -6.2],
  [106.81, -6.1995],
  [106.8, -6.1995],
];

function makeMember(
  id: string,
  overrides: Partial<SessionRosterMember> & {
    lat?: number;
    lng?: number;
    accuracyM?: number;
    speedMps?: number | null;
    fixRecordedAtMs?: number;
    routeProgressM?: number | null;
    offRouteDistanceM?: number | null;
    isStationary?: boolean;
  } = {},
): SessionRosterMember {
  const nowIso = new Date(overrides.fixRecordedAtMs ?? 1_700_000_000_000).toISOString();
  const sharing = overrides.is_sharing ?? true;
  return {
    participant_id: `10000000-0000-4000-8000-00000000000${id}`,
    user_id: `20000000-0000-4000-8000-00000000000${id}`,
    role: overrides.role ?? "participant",
    username: overrides.username ?? `rider_${id}`,
    alias: overrides.alias ?? `Rider ${id}`,
    verification_level: 1,
    joined_at: nowIso,
    is_me: overrides.is_me ?? false,
    arrival_verified: true,
    vehicle_id: null,
    vehicle_snapshot: {
      kind: "motorcycle",
      make: "Yamaha",
      model: "R1M",
      year: 2024,
      label: "Yamaha R1M (2024)",
      cover_photo_path: `owner/photo-${id}.webp`,
    },
    is_sharing: sharing,
    live_location: sharing
      ? {
          lat: overrides.lat ?? -6.205,
          lng: overrides.lng ?? 106.82,
          accuracy_m: overrides.accuracyM ?? 8,
          heading_deg: 180,
          speed_mps: overrides.speedMps === undefined ? 15 : overrides.speedMps,
          route_progress_m: overrides.routeProgressM === undefined ? null : overrides.routeProgressM,
          off_route_distance_m: overrides.offRouteDistanceM === undefined ? null : overrides.offRouteDistanceM,
          is_off_route: false,
          is_behind: false,
          is_stationary: overrides.isStationary ?? false,
          fix_recorded_at: nowIso,
          updated_at: nowIso,
        }
      : null,
  };
}

describe("projectPointOntoPolyline", () => {
  it("computes accurate along-route progress and perpendicular distance", () => {
    const mid = projectPointOntoPolyline([106.82, -6.21], STRAIGHT_ROUTE);
    expect(mid).not.toBeNull();
    expect(mid!.distanceToRouteM).toBeLessThan(2);
    expect(mid!.alongDistanceM).toBeGreaterThan(1050);
    expect(mid!.alongDistanceM).toBeLessThan(1160);
    expect(mid!.progressRatio).toBeCloseTo(0.5, 1);
  });

  it("measures perpendicular distance for off-route points", () => {
    // 0.002 deg east at lat -6.21 is ~221 m
    const off = projectPointOntoPolyline([106.822, -6.21], STRAIGHT_ROUTE);
    expect(off).not.toBeNull();
    expect(off!.distanceToRouteM).toBeGreaterThan(200);
    expect(off!.distanceToRouteM).toBeLessThan(240);
  });
});

describe("RouteMonitorEngine", () => {
  const T0 = 1_700_000_000_000;

  it("requires sustained persistence before flagging off-route and deduplicates alerts via cooldown", () => {
    const engine = new RouteMonitorEngine({
      offRouteThresholdM: 90,
      offRoutePersistenceMs: 10_000,
      alertCooldownMs: 120_000,
    });

    // t = 0: rider 1 is ~220 m east of planned route, moving at 15 m/s
    const m1 = makeMember("1", { lat: -6.21, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 });
    const r0 = engine.evaluate([m1], STRAIGHT_ROUTE, T0);
    expect(r0.views[0].status).toBe("sharing");
    expect(r0.alerts).toHaveLength(0);

    // t = 6s: still under 10s persistence threshold -> no alert yet
    const m1b = makeMember("1", { lat: -6.2105, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 + 6_000 });
    const r1 = engine.evaluate([m1b], STRAIGHT_ROUTE, T0 + 6_000);
    expect(r1.views[0].status).toBe("sharing");
    expect(r1.alerts).toHaveLength(0);

    // t = 11s: sustained off-route -> flags off_route and emits exactly one alert
    const m1c = makeMember("1", { lat: -6.211, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 + 11_000 });
    const r2 = engine.evaluate([m1c], STRAIGHT_ROUTE, T0 + 11_000);
    expect(r2.views[0].status).toBe("off_route");
    expect(r2.alerts).toHaveLength(1);
    expect(r2.alerts[0].kind).toBe("off_route");
    expect(r2.alerts[0].distanceM).toBeGreaterThan(200);

    // t = 25s: still off-route inside 120s cooldown -> status stays off_route, zero duplicate alert spam!
    const m1d = makeMember("1", { lat: -6.212, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 + 25_000 });
    const r3 = engine.evaluate([m1d], STRAIGHT_ROUTE, T0 + 25_000);
    expect(r3.views[0].status).toBe("off_route");
    expect(r3.alerts).toHaveLength(0);

    // t = 135s: cooldown elapsed -> eligible to alert again
    const m1e = makeMember("1", { lat: -6.213, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 + 135_000 });
    const r4 = engine.evaluate([m1e], STRAIGHT_ROUTE, T0 + 135_000);
    expect(r4.alerts).toHaveLength(1);
  });

  it("detects lag strictly by progress along route (not straight-line distance) on a hairpin route", () => {
    const engine = new RouteMonitorEngine({
      behindLagThresholdM: 600,
      behindPersistenceMs: 15_000,
      alertCooldownMs: 180_000,
    });

    // Leader 1 & 2 are near the END of the hairpin (route progress ~2100 m),
    // Rider 3 is near the START of the hairpin (route progress ~100 m).
    // Straight-line distance between Rider 3 and Leader 1 is only ~100 m,
    // but progress-along-route lag is ~2,000 m!
    const makePack = (t: number, rider3Offset: number) => [
      makeMember("1", { lat: -6.1995, lng: 106.801, routeProgressM: 2100, offRouteDistanceM: 5, speedMps: 14, fixRecordedAtMs: t }),
      makeMember("2", { lat: -6.1995, lng: 106.8015, routeProgressM: 2040, offRouteDistanceM: 4, speedMps: 14, fixRecordedAtMs: t }),
      makeMember("3", { lat: -6.2, lng: 106.801 + rider3Offset, routeProgressM: 120, offRouteDistanceM: 3, speedMps: 10, fixRecordedAtMs: t }),
    ];

    const r0 = engine.evaluate(makePack(T0, 0), HAIRPIN_ROUTE, T0);
    expect(r0.views[2].lagBehindM).toBeGreaterThan(1800);
    expect(r0.views[2].status).toBe("sharing"); // persistence not met yet
    expect(r0.alerts).toHaveLength(0);

    // After 16s sustained moving lag -> behind status + alert emitted!
    const r1 = engine.evaluate(makePack(T0 + 16_000, 0.0005), HAIRPIN_ROUTE, T0 + 16_000);
    expect(r1.views[2].status).toBe("behind");
    expect(r1.alerts).toHaveLength(1);
    expect(r1.alerts[0].kind).toBe("behind");
    expect(r1.alerts[0].participantUserId).toBe(r1.views[2].userId);
    expect(r1.alerts[0].distanceM).toBeGreaterThan(1800);
  });

  it("distinguishes intentional stops, weak GPS, stale GPS, and disconnected participants without false alerts", () => {
    const engine = new RouteMonitorEngine({
      offRouteThresholdM: 90,
      offRoutePersistenceMs: 5_000,
      stationaryPersistenceMs: 10_000,
      gpsWeakAccuracyM: 60,
      gpsStaleTimeoutMs: 15_000,
      disconnectedTimeoutMs: 35_000,
    });

    // Stopped rider at a fuel station ~150m off-route (speed 0.2 m/s, same position for 12s)
    const stoppedStart = makeMember("1", { lat: -6.21, lng: 106.8215, speedMps: 0.2, fixRecordedAtMs: T0 });
    engine.evaluate([stoppedStart], STRAIGHT_ROUTE, T0);
    const stoppedLater = makeMember("1", { lat: -6.21, lng: 106.8215, speedMps: 0.1, fixRecordedAtMs: T0 + 12_000 });
    const resStop = engine.evaluate([stoppedLater], STRAIGHT_ROUTE, T0 + 12_000);
    expect(resStop.views[0].status).toBe("stopped");
    expect(resStop.alerts).toHaveLength(0);

    // Weak GPS accuracy (120m) does not fire false off-route
    const weak = makeMember("2", { lat: -6.21, lng: 106.822, accuracyM: 120, speedMps: 15, fixRecordedAtMs: T0 + 12_000 });
    const resWeak = engine.evaluate([weak], STRAIGHT_ROUTE, T0 + 12_000);
    expect(resWeak.views[0].status).toBe("gps_weak");
    expect(resWeak.alerts).toHaveLength(0);

    // Temporary GPS loss (fix 20s old) -> stale, no false alert
    const stale = makeMember("3", { lat: -6.21, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 });
    const resStale = engine.evaluate([stale], STRAIGHT_ROUTE, T0 + 20_000);
    expect(resStale.views[0].status).toBe("stale");
    expect(resStale.alerts).toHaveLength(0);

    // Disconnected participant (fix 45s old) -> disconnected, no false alert
    const disc = makeMember("4", { lat: -6.21, lng: 106.822, speedMps: 15, fixRecordedAtMs: T0 });
    const resDisc = engine.evaluate([disc], STRAIGHT_ROUTE, T0 + 45_000);
    expect(resDisc.views[0].status).toBe("disconnected");
    expect(resDisc.alerts).toHaveLength(0);
  });

  it("handles multiple simultaneous participants and clears state when sharing stops", () => {
    const engine = new RouteMonitorEngine();
    const members = [
      makeMember("1", { role: "organizer", lat: -6.205, lng: 106.82, fixRecordedAtMs: T0 }),
      makeMember("2", { lat: -6.206, lng: 106.82, fixRecordedAtMs: T0 }),
      makeMember("3", { is_sharing: false }),
    ];
    const r = engine.evaluate(members, STRAIGHT_ROUTE, T0, new Map([["owner/photo-2.webp", "https://signed/2.webp"]]));
    expect(r.views).toHaveLength(3);
    expect(r.views[0].status).toBe("sharing");
    expect(r.views[1].vehiclePhotoUrl).toBe("https://signed/2.webp");
    expect(r.views[2].status).toBe("not_sharing");
    expect(r.views[2].liveLocation).toBeNull();
  });
});
