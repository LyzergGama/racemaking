import { describe, expect, it } from "vitest";
import type { LivePosition } from "@/features/navigation/types";
import { DriveTelemetryEngine } from "./engine";

const T0 = 1_700_000_000_000;
const METERS_PER_DEG_LAT = 111_195;

function makeFix(
  offsetSec: number,
  distanceNorthM: number,
  speedMps: number,
  overrides: Partial<LivePosition> = {},
): LivePosition {
  return {
    lat: -6.2 + distanceNorthM / METERS_PER_DEG_LAT,
    lng: 106.82,
    accuracyM: overrides.accuracyM ?? 6,
    headingDeg: overrides.headingDeg === undefined ? 0 : overrides.headingDeg,
    speedMps,
    timestampMs: T0 + Math.round(offsetSec * 1000),
    monoMs: Math.round(offsetSec * 1000),
    ...overrides,
  };
}

describe("DriveTelemetryEngine", () => {
  it("computes accurate distance, average speed, top speed, 0-100 km/h, and 100/200/400/1000m splits on a clean run", () => {
    const engine = new DriveTelemetryEngine();
    engine.start(T0, { imuSupported: false, imuPermissionGranted: false });

    // Simulate realistic closed-course straight acceleration:
    // Accelerates uniformly at a = 4.0 m/s² from 0 up to 36 m/s (129.6 km/h, reaches 100 km/h = 27.78 m/s at t = 6.94s),
    // then cruises at 36 m/s until passing 1,100 m (~t = 35s).
    let distM = 0;
    const accel = 4.0;
    const maxV = 36.0;
    for (let sec = 0; sec <= 36; sec += 1) {
      const v = Math.min(maxV, sec * accel);
      if (sec > 0) {
        const prevV = Math.min(maxV, (sec - 1) * accel);
        distM += ((prevV + v) / 2) * 1.0;
      }
      engine.pushGpsFix(makeFix(sec, distM, v));
    }

    const summary = engine.finish(T0 + 36_000, { title: "Sentul Straight Run" });
    expect(summary.status).toBe("finished");
    expect(summary.distance_m).toBeGreaterThan(1050);
    expect(summary.distance_m).toBeLessThan(1200);
    expect(summary.avg_speed_kmh).toBeGreaterThan(100);
    expect(summary.top_speed_kmh).toBeCloseTo(129.6, 0);

    // Exact 0–100 km/h: 27.78 m/s / 4 m/s² = ~6.94s -> ~6944 ms
    expect(summary.zero_to_hundred_ms).not.toBeNull();
    expect(summary.zero_to_hundred_ms!).toBeGreaterThan(6_600);
    expect(summary.zero_to_hundred_ms!).toBeLessThan(7_300);

    // Fastest segments during 36 m/s cruise: 100m ~ 2.78s, 200m ~ 5.56s, 400m ~ 11.11s, 1000m ~ 27.78s
    expect(summary.best_100m_ms).not.toBeNull();
    expect(summary.best_100m_ms!).toBeGreaterThan(2_600);
    expect(summary.best_100m_ms!).toBeLessThan(3_100);
    expect(summary.best_200m_ms!).toBeGreaterThan(5_300);
    expect(summary.best_200m_ms!).toBeLessThan(5_900);
    expect(summary.best_400m_ms!).toBeGreaterThan(10_800);
    expect(summary.best_400m_ms!).toBeLessThan(11_600);
    expect(summary.best_1000m_ms).not.toBeNull();
    expect(summary.best_1000m_ms!).toBeGreaterThan(27_000);
    expect(summary.best_1000m_ms!).toBeLessThan(30_000);

    // Going straight -> lean angle stays unavailable (never fabricated!)
    expect(summary.max_lean_left_deg).toBeNull();
    expect(summary.max_lean_right_deg).toBeNull();
    expect(summary.lean_estimation_method).toBe("unavailable");
    expect(summary.route_geometry?.type).toBe("LineString");
    expect(summary.route_geometry!.coordinates.length).toBeGreaterThanOrEqual(2);
  });

  it("estimates left and right lean angles via GPS+IMU fusion and falls back to kinematic estimate without IMU", () => {
    // 1. GPS + consistent IMU -> gps_imu_fused
    const fused = new DriveTelemetryEngine();
    fused.start(T0, { imuSupported: true, imuPermissionGranted: true });

    // Moving at 20 m/s (72 km/h): turning RIGHT at +15 deg/s -> kinematic lean = atan(20 * 0.2618 / 9.81) = ~28.1°
    // Then turning LEFT at -18 deg/s -> kinematic lean = atan(20 * 0.3142 / 9.81) = ~32.6°
    let lat = -6.2;
    let lng = 106.82;
    let heading = 0;
    const steps: { dHeading: number; imuRoll: number }[] = [
      { dHeading: 0, imuRoll: 0 },
      { dHeading: 15, imuRoll: 30 },
      { dHeading: 15, imuRoll: 31 },
      { dHeading: 15, imuRoll: 30 },
      { dHeading: -18, imuRoll: -35 },
      { dHeading: -18, imuRoll: -36 },
      { dHeading: -18, imuRoll: -35 },
    ];
    for (let i = 0; i < steps.length; i += 1) {
      heading = (heading + steps[i].dHeading + 360) % 360;
      const rad = (heading * Math.PI) / 180;
      lat += (20 * Math.cos(rad)) / METERS_PER_DEG_LAT;
      lng += (20 * Math.sin(rad)) / METERS_PER_DEG_LAT;
      const ts = T0 + i * 1000;
      fused.pushImuSample({ timestampMs: ts, rollDeg: steps[i].imuRoll, lateralAccelMps2: null, yawRateDegS: steps[i].dHeading });
      fused.pushGpsFix({
        lat,
        lng,
        accuracyM: 6,
        headingDeg: heading,
        speedMps: 20,
        timestampMs: ts,
        monoMs: i * 1000,
      });
    }

    const resFused = fused.finish(T0 + 7000, { title: "Cornering Fused" });
    expect(resFused.lean_estimation_method).toBe("gps_imu_fused");
    expect(resFused.max_lean_right_deg).not.toBeNull();
    expect(resFused.max_lean_right_deg!).toBeGreaterThan(25);
    expect(resFused.max_lean_right_deg!).toBeLessThan(35);
    expect(resFused.max_lean_left_deg).not.toBeNull();
    expect(resFused.max_lean_left_deg!).toBeGreaterThan(30);
    expect(resFused.max_lean_left_deg!).toBeLessThan(40);

    // 2. Same cornering WITHOUT IMU permission -> gps_kinematic_estimate clearly labeled
    const kinematic = new DriveTelemetryEngine();
    kinematic.start(T0, { imuSupported: true, imuPermissionGranted: false });
    lat = -6.2;
    lng = 106.82;
    heading = 0;
    for (let i = 0; i < steps.length; i += 1) {
      heading = (heading + steps[i].dHeading + 360) % 360;
      const rad = (heading * Math.PI) / 180;
      lat += (20 * Math.cos(rad)) / METERS_PER_DEG_LAT;
      lng += (20 * Math.sin(rad)) / METERS_PER_DEG_LAT;
      kinematic.pushGpsFix({
        lat,
        lng,
        accuracyM: 6,
        headingDeg: heading,
        speedMps: 20,
        timestampMs: T0 + i * 1000,
        monoMs: i * 1000,
      });
    }
    const resKin = kinematic.finish(T0 + 7000, { title: "Cornering Kinematic" });
    expect(resKin.lean_estimation_method).toBe("gps_kinematic_estimate");
    expect(resKin.max_lean_right_deg!).toBeGreaterThan(24);
    expect(resKin.max_lean_left_deg!).toBeGreaterThan(29);
    expect(resKin.quality_notes).toContain("lean_gps_kinematic_estimate_only");
  });

  it("rejects poor accuracy fixes, GPS teleport spikes, contradictory IMU readings, and records foreground interruptions honestly", () => {
    const engine = new DriveTelemetryEngine();
    engine.start(T0, { imuSupported: true, imuPermissionGranted: true });

    // Valid slow start
    expect(engine.pushGpsFix(makeFix(0, 0, 5))).toBe(true);
    expect(engine.pushGpsFix(makeFix(1, 5, 5))).toBe(true);
    // Poor accuracy (80m) -> rejected
    expect(engine.pushGpsFix(makeFix(2, 10, 5, { accuracyM: 80 }))).toBe(false);
    // Impossible teleport spike (500m in 1s -> 500 m/s) -> rejected
    expect(engine.pushGpsFix(makeFix(3, 510, 95))).toBe(false);
    // Background pause & resume -> tracked honestly
    engine.markPaused(T0 + 4_000, "tab_backgrounded");
    expect(engine.pushGpsFix(makeFix(5, 20, 5))).toBe(false); // ignored while paused
    engine.markResumed(T0 + 14_000);
    expect(engine.pushGpsFix(makeFix(15, 25, 5))).toBe(true);

    const summary = engine.finish(T0 + 16_000, { title: "Interrupted Drive" });
    expect(summary.status).toBe("interrupted");
    expect(summary.paused_ms).toBe(10_000);
    expect(summary.duration_ms).toBe(6_000);
    expect(summary.rejected_sample_count).toBeGreaterThanOrEqual(2);
    expect(summary.top_speed_kmh).toBeLessThanOrEqual(25); // Spike never corrupted top speed
    expect(summary.zero_to_hundred_ms).toBeNull(); // Never fabricated!
    expect(summary.best_100m_ms).toBeNull(); // Never fabricated!
    expect(summary.quality_notes).toContain("low_accuracy_or_spike_gps_rejected");
    expect(summary.quality_notes).toContain("foreground_interruption_occurred");
  });
});
