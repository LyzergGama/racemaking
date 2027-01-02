import { haversineM } from "@/lib/geo/distance";
import { simplifyRouteWaypoints } from "@/lib/geo/simplify";
import { shortestAngleDeltaDeg } from "@/features/navigation/markerInterpolation";
import type { LivePosition } from "@/features/navigation/types";
import type {
  DriveStatus,
  DriveTelemetryLiveSnapshot,
  DriveTelemetrySummary,
  ImuSample,
  LeanEstimationMethod,
} from "./types";

/**
 * Pure deterministic Drive Telemetry engine (strictly separate from Phase 8 closed-circuit RACE timing).
 *
 * Scientific & integrity invariants:
 *   - Consumes ONLY validated real GPS fixes (`LivePosition`) and optional device IMU readings (`ImuSample`).
 *   - NEVER consumes interpolated map marker positions and NEVER fabricates missing readings.
 *   - Rejects poor-accuracy fixes (>35 m), GPS spikes (>396 km/h or >20 m/s²), and non-monotonic timestamps.
 *   - Splits segments across GPS dropouts (>3.5 s) and foreground pauses so 0–100 km/h and distance splits
 *     never falsely interpolate across missing data.
 *   - Clearly distinguishes GPS+IMU fused lean estimates vs GPS-only kinematic estimates vs unavailable,
 *     and rejects noisy/contradictory IMU tilt readings.
 */

const MAX_ACCEPTABLE_ACCURACY_M = 35;
const HIGH_QUALITY_SPLIT_ACCURACY_M = 25;
const MAX_CONTIGUOUS_GAP_MS = 3_500;
const MAX_PHYSICAL_SPEED_MPS = 110; // ~396 km/h
const MAX_PHYSICAL_ACCEL_MPS2 = 22; // ~2.2g spike filter
const ZERO_TO_100_START_MAX_KMH = 3.0;
const ZERO_TO_100_TARGET_KMH = 100.0;
const MIN_LEAN_SPEED_MPS = 5.0; // 18 km/h
const MAX_LEAN_DEG = 65;
const GRAVITY_MPS2 = 9.80665;
const MAX_STORED_ROUTE_POINTS = 250;

type AcceptedSample = {
  lat: number;
  lng: number;
  accuracyM: number;
  speedMps: number;
  speedKmh: number;
  headingDeg: number | null;
  timestampMs: number;
  monoMs: number;
  cumDistanceM: number;
  segmentId: number;
};

const DISTANCE_SPLIT_BOUNDS: Record<100 | 200 | 400 | 1000, { minMs: number; maxMs: number }> = {
  100: { minMs: 2_000, maxMs: 120_000 },
  200: { minMs: 3_500, maxMs: 240_000 },
  400: { minMs: 6_000, maxMs: 480_000 },
  1000: { minMs: 12_000, maxMs: 1_200_000 },
};

function bearingBetweenDeg(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const lat1 = a[1] * rad;
  const lat2 = b[1] * rad;
  const dLng = (b[0] - a[0]) * rad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export class DriveTelemetryEngine {
  private recording = false;
  private paused = false;
  private startedAtMs: number | null = null;
  private pauseStartedAtMs: number | null = null;
  private pausedMs = 0;
  private interruptionReason: string | null = null;

  private gpsSampleCount = 0;
  private rejectedSampleCount = 0;
  private imuSupported = false;
  private imuPermissionGranted = false;

  private currentSegmentId = 0;
  private totalDistanceM = 0;
  private samples: AcceptedSample[] = [];
  private latestImu: ImuSample | null = null;

  private maxLeanLeftFused: number | null = null;
  private maxLeanRightFused: number | null = null;
  private maxLeanLeftKinematic: number | null = null;
  private maxLeanRightKinematic: number | null = null;
  private prevTurnSign: -1 | 0 | 1 = 0;
  private consecutiveSameTurnCount = 0;

  private topSpeedKmh: number | null = null;
  private prevCoherentSpeedKmh: number | null = null;
  private imuRejectedCount = 0;

  start(
    nowMs: number,
    options: { imuSupported?: boolean; imuPermissionGranted?: boolean } = {},
  ): void {
    this.reset();
    this.recording = true;
    this.startedAtMs = nowMs;
    this.imuSupported = Boolean(options.imuSupported);
    this.imuPermissionGranted = Boolean(options.imuPermissionGranted);
  }

  reset(): void {
    this.recording = false;
    this.paused = false;
    this.startedAtMs = null;
    this.pauseStartedAtMs = null;
    this.pausedMs = 0;
    this.interruptionReason = null;
    this.gpsSampleCount = 0;
    this.rejectedSampleCount = 0;
    this.currentSegmentId = 0;
    this.totalDistanceM = 0;
    this.samples = [];
    this.latestImu = null;
    this.maxLeanLeftFused = null;
    this.maxLeanRightFused = null;
    this.maxLeanLeftKinematic = null;
    this.maxLeanRightKinematic = null;
    this.prevTurnSign = 0;
    this.consecutiveSameTurnCount = 0;
    this.topSpeedKmh = null;
    this.prevCoherentSpeedKmh = null;
    this.imuRejectedCount = 0;
  }

  isRecording(): boolean {
    return this.recording;
  }

  setImuStatus(imuSupported: boolean, imuPermissionGranted: boolean): void {
    this.imuSupported = imuSupported;
    this.imuPermissionGranted = imuPermissionGranted;
  }

  /** Marks foreground pause (e.g. browser tab hidden / app backgrounded); breaks contiguous segment cleanly. */
  markPaused(nowMs: number, reason = "background_interrupted"): void {
    if (!this.recording || this.paused) return;
    this.paused = true;
    this.pauseStartedAtMs = nowMs;
    this.currentSegmentId += 1;
    this.prevCoherentSpeedKmh = null;
    this.prevTurnSign = 0;
    this.consecutiveSameTurnCount = 0;
    if (!this.interruptionReason) {
      this.interruptionReason = reason;
    }
  }

  markResumed(nowMs: number): void {
    if (!this.recording || !this.paused) return;
    if (this.pauseStartedAtMs !== null && nowMs > this.pauseStartedAtMs) {
      this.pausedMs += nowMs - this.pauseStartedAtMs;
    }
    this.paused = false;
    this.pauseStartedAtMs = null;
    this.currentSegmentId += 1;
  }

  pushImuSample(sample: ImuSample): void {
    if (!this.recording || this.paused) return;
    if (!Number.isFinite(sample.timestampMs)) return;
    this.latestImu = sample;
  }

  /**
   * Feeds one ACTUAL validated GPS fix into the telemetry recorder.
   * Rejects poor accuracy, impossible jumps, or stale/out-of-order timestamps honestly.
   */
  pushGpsFix(fix: LivePosition): boolean {
    if (!this.recording || this.paused) return false;
    this.gpsSampleCount += 1;

    if (
      !Number.isFinite(fix.lat) ||
      !Number.isFinite(fix.lng) ||
      fix.lat < -90 ||
      fix.lat > 90 ||
      fix.lng < -180 ||
      fix.lng > 180 ||
      !Number.isFinite(fix.accuracyM) ||
      fix.accuracyM < 0 ||
      fix.accuracyM > MAX_ACCEPTABLE_ACCURACY_M ||
      !Number.isFinite(fix.timestampMs) ||
      !Number.isFinite(fix.monoMs)
    ) {
      this.rejectedSampleCount += 1;
      return false;
    }

    const prev = this.samples[this.samples.length - 1] ?? null;
    if (prev && (fix.timestampMs <= prev.timestampMs || fix.monoMs <= prev.monoMs)) {
      this.rejectedSampleCount += 1;
      return false;
    }

    let stepDistM = 0;
    let dtSec = 0;
    let contiguous = false;

    if (prev) {
      const dtMs = fix.timestampMs - prev.timestampMs;
      dtSec = dtMs / 1000;
      stepDistM = haversineM([prev.lng, prev.lat], [fix.lng, fix.lat]);

      if (dtMs <= MAX_CONTIGUOUS_GAP_MS && prev.segmentId === this.currentSegmentId) {
        contiguous = true;
        const impliedSpeedMps = dtSec > 0 ? stepDistM / dtSec : 0;
        if (impliedSpeedMps > MAX_PHYSICAL_SPEED_MPS) {
          this.rejectedSampleCount += 1;
          return false;
        }
        const accelMps2 = dtSec > 0 ? Math.abs(impliedSpeedMps - prev.speedMps) / dtSec : 0;
        if (dtSec >= 0.4 && accelMps2 > MAX_PHYSICAL_ACCEL_MPS2 && stepDistM > 25) {
          this.rejectedSampleCount += 1;
          return false;
        }
      } else {
        // Gap > 3.5s -> start a fresh contiguous segment; never count straight-line distance across a GPS blackout
        this.currentSegmentId += 1;
        stepDistM = 0;
        this.prevCoherentSpeedKmh = null;
        this.prevTurnSign = 0;
        this.consecutiveSameTurnCount = 0;
      }
    }

    // Derive honest speed from GPS sensor speed or positional delta (rejecting impossible values)
    const derivedPosSpeedMps = contiguous && dtSec > 0 ? stepDistM / dtSec : null;
    let speedMps: number;
    if (fix.speedMps !== null && Number.isFinite(fix.speedMps) && fix.speedMps >= 0 && fix.speedMps <= MAX_PHYSICAL_SPEED_MPS) {
      // Cross-check GPS-reported speed against positional delta when moving fast to block single-sample Doppler spikes
      if (derivedPosSpeedMps !== null && fix.speedMps > 20 && Math.abs(fix.speedMps - derivedPosSpeedMps) > 25) {
        this.rejectedSampleCount += 1;
        return false;
      }
      speedMps = fix.speedMps;
    } else if (derivedPosSpeedMps !== null && derivedPosSpeedMps <= MAX_PHYSICAL_SPEED_MPS) {
      speedMps = derivedPosSpeedMps;
    } else {
      speedMps = 0;
    }

    // Suppress stationary GPS jitter from inflating total distance
    if (contiguous && stepDistM < 1.5 && speedMps < 1.0) {
      stepDistM = 0;
    }

    this.totalDistanceM += stepDistM;
    const speedKmh = speedMps * 3.6;

    // Heading: prefer sensor heading when moving; fall back to segment bearing when moved >= 4m
    let headingDeg: number | null =
      fix.headingDeg !== null && Number.isFinite(fix.headingDeg) ? ((fix.headingDeg % 360) + 360) % 360 : null;
    if (headingDeg === null && contiguous && prev && stepDistM >= 4) {
      headingDeg = bearingBetweenDeg([prev.lng, prev.lat], [fix.lng, fix.lat]);
    }

    const accepted: AcceptedSample = {
      lat: fix.lat,
      lng: fix.lng,
      accuracyM: fix.accuracyM,
      speedMps,
      speedKmh,
      headingDeg,
      timestampMs: fix.timestampMs,
      monoMs: fix.monoMs,
      cumDistanceM: this.totalDistanceM,
      segmentId: this.currentSegmentId,
    };

    // Two-sample coherent top speed gate (prevents single-sample spikes from claiming false top speeds)
    if (this.prevCoherentSpeedKmh !== null && Math.abs(speedKmh - this.prevCoherentSpeedKmh) <= 22) {
      const candidateTop = Math.min(400, Math.min(speedKmh, this.prevCoherentSpeedKmh + 8));
      if (this.topSpeedKmh === null || candidateTop > this.topSpeedKmh) {
        this.topSpeedKmh = round1(candidateTop);
      }
    }
    this.prevCoherentSpeedKmh = speedKmh;

    // Estimate left/right lean angle from coherent turning motion (and optional IMU roll fusion)
    if (contiguous && prev) {
      this.updateLeanEstimate(prev, accepted, dtSec);
    }

    this.samples.push(accepted);
    return true;
  }

  private updateLeanEstimate(prev: AcceptedSample, curr: AcceptedSample, dtSec: number): void {
    if (
      dtSec < 0.2 ||
      dtSec > 2.5 ||
      curr.accuracyM > HIGH_QUALITY_SPLIT_ACCURACY_M ||
      prev.accuracyM > HIGH_QUALITY_SPLIT_ACCURACY_M ||
      curr.headingDeg === null ||
      prev.headingDeg === null
    ) {
      this.prevTurnSign = 0;
      this.consecutiveSameTurnCount = 0;
      return;
    }

    const avgSpeedMps = (prev.speedMps + curr.speedMps) / 2;
    if (avgSpeedMps < MIN_LEAN_SPEED_MPS) {
      this.prevTurnSign = 0;
      this.consecutiveSameTurnCount = 0;
      return;
    }

    // Signed heading delta: negative = turning LEFT, positive = turning RIGHT
    const dHeadingDeg = shortestAngleDeltaDeg(prev.headingDeg, curr.headingDeg);
    if (Math.abs(dHeadingDeg) < 2.0 || Math.abs(dHeadingDeg) > 95) {
      this.prevTurnSign = 0;
      this.consecutiveSameTurnCount = 0;
      return;
    }

    const turnSign: -1 | 1 = dHeadingDeg < 0 ? -1 : 1;
    if (turnSign === this.prevTurnSign) {
      this.consecutiveSameTurnCount += 1;
    } else {
      this.prevTurnSign = turnSign;
      this.consecutiveSameTurnCount = 1;
    }

    const omegaRadS = (Math.abs(dHeadingDeg) * Math.PI) / 180 / dtSec;
    const kinematicDeg = Math.min(
      MAX_LEAN_DEG,
      (Math.atan((avgSpeedMps * omegaRadS) / GRAVITY_MPS2) * 180) / Math.PI,
    );

    if (!Number.isFinite(kinematicDeg) || kinematicDeg < 2) return;

    // Require 2 consecutive coherent turning samples to suppress GPS heading jitter
    if (this.consecutiveSameTurnCount >= 2) {
      const kRounded = round1(kinematicDeg);
      if (turnSign < 0) {
        if (this.maxLeanLeftKinematic === null || kRounded > this.maxLeanLeftKinematic) {
          this.maxLeanLeftKinematic = kRounded;
        }
      } else {
        if (this.maxLeanRightKinematic === null || kRounded > this.maxLeanRightKinematic) {
          this.maxLeanRightKinematic = kRounded;
        }
      }
    }

    // Check optional fresh IMU roll sample (within 600 ms) for GPS+IMU fused estimate
    if (
      this.imuPermissionGranted &&
      this.latestImu &&
      this.latestImu.rollDeg !== null &&
      Math.abs(curr.timestampMs - this.latestImu.timestampMs) <= 600
    ) {
      const imuRoll = this.latestImu.rollDeg;
      const imuSign: -1 | 0 | 1 = imuRoll < -2 ? -1 : imuRoll > 2 ? 1 : 0;
      // Validate sign agreement and physical consistency (<= 22° disagreement) to reject loose/shaky phone mounts
      if (imuSign === turnSign && Math.abs(Math.abs(imuRoll) - kinematicDeg) <= 22) {
        const fused = round1(Math.min(MAX_LEAN_DEG, 0.65 * Math.abs(imuRoll) + 0.35 * kinematicDeg));
        if (turnSign < 0) {
          if (this.maxLeanLeftFused === null || fused > this.maxLeanLeftFused) {
            this.maxLeanLeftFused = fused;
          }
        } else {
          if (this.maxLeanRightFused === null || fused > this.maxLeanRightFused) {
            this.maxLeanRightFused = fused;
          }
        }
      } else if (imuSign !== 0) {
        this.imuRejectedCount += 1;
      }
    }
  }

  private computeZeroToHundredMs(): number | null {
    let bestMs: number | null = null;
    const n = this.samples.length;

    for (let i = 0; i < n; i += 1) {
      const start = this.samples[i];
      if (start.accuracyM > HIGH_QUALITY_SPLIT_ACCURACY_M) continue;
      if (start.speedKmh > ZERO_TO_100_START_MAX_KMH) continue;

      // Advance start index to the last sample still <= 3 km/h in this launch so stationary wait isn't counted
      let launchIdx = i;
      while (
        launchIdx + 1 < n &&
        this.samples[launchIdx + 1].segmentId === start.segmentId &&
        this.samples[launchIdx + 1].accuracyM <= HIGH_QUALITY_SPLIT_ACCURACY_M &&
        this.samples[launchIdx + 1].speedKmh <= ZERO_TO_100_START_MAX_KMH
      ) {
        launchIdx += 1;
      }

      const launch = this.samples[launchIdx];
      for (let j = launchIdx + 1; j < n; j += 1) {
        const cur = this.samples[j];
        if (cur.segmentId !== launch.segmentId) break;
        if (cur.accuracyM > HIGH_QUALITY_SPLIT_ACCURACY_M) break;

        if (cur.speedKmh >= ZERO_TO_100_TARGET_KMH) {
          const prev = this.samples[j - 1];
          const dv = cur.speedKmh - prev.speedKmh;
          const frac = dv > 0 ? Math.max(0, Math.min(1, (ZERO_TO_100_TARGET_KMH - prev.speedKmh) / dv)) : 1;
          const exactHitMs = prev.timestampMs + frac * (cur.timestampMs - prev.timestampMs);
          const elapsed = Math.round(exactHitMs - launch.timestampMs);
          if (elapsed >= 1_500 && elapsed <= 120_000) {
            if (bestMs === null || elapsed < bestMs) {
              bestMs = elapsed;
            }
          }
          break;
        }
        // If rider slows back to <= 3 km/h before reaching 100, abandon this launch attempt
        if (cur.speedKmh <= ZERO_TO_100_START_MAX_KMH) break;
      }
      i = launchIdx;
    }

    return bestMs;
  }

  private computeBestDistanceSplitMs(targetM: 100 | 200 | 400 | 1000): number | null {
    const bounds = DISTANCE_SPLIT_BOUNDS[targetM];
    let bestMs: number | null = null;
    const n = this.samples.length;

    let segStart = 0;
    while (segStart < n) {
      const segId = this.samples[segStart].segmentId;
      let segEnd = segStart;
      while (segEnd < n && this.samples[segEnd].segmentId === segId) {
        segEnd += 1;
      }

      // High-quality contiguous slice
      const hq = this.samples
        .slice(segStart, segEnd)
        .filter((s) => s.accuracyM <= HIGH_QUALITY_SPLIT_ACCURACY_M);

      let right = 0;
      for (let left = 0; left < hq.length; left += 1) {
        const startDist = hq[left].cumDistanceM;
        while (right < hq.length && hq[right].cumDistanceM - startDist < targetM) {
          right += 1;
        }
        if (right >= hq.length) break;
        if (right === left) continue;

        const prev = hq[right - 1];
        const cur = hq[right];
        const segDeltaM = cur.cumDistanceM - prev.cumDistanceM;
        const neededM = startDist + targetM - prev.cumDistanceM;
        const frac = segDeltaM > 0 ? Math.max(0, Math.min(1, neededM / segDeltaM)) : 1;
        const hitTs = prev.timestampMs + frac * (cur.timestampMs - prev.timestampMs);
        const dtMs = Math.round(hitTs - hq[left].timestampMs);
        if (dtMs >= bounds.minMs && dtMs <= bounds.maxMs) {
          if (bestMs === null || dtMs < bestMs) {
            bestMs = dtMs;
          }
        }
      }

      segStart = segEnd;
    }

    return bestMs;
  }

  private resolveLean(): {
    left: number | null;
    right: number | null;
    method: LeanEstimationMethod;
  } {
    if (this.maxLeanLeftFused !== null || this.maxLeanRightFused !== null) {
      return {
        left: this.maxLeanLeftFused,
        right: this.maxLeanRightFused,
        method: "gps_imu_fused",
      };
    }
    if (this.maxLeanLeftKinematic !== null || this.maxLeanRightKinematic !== null) {
      return {
        left: this.maxLeanLeftKinematic,
        right: this.maxLeanRightKinematic,
        method: "gps_kinematic_estimate",
      };
    }
    return { left: null, right: null, method: "unavailable" };
  }

  private computeActiveDurationMs(nowMs: number): number {
    if (this.startedAtMs === null) return 0;
    const extraPause =
      this.paused && this.pauseStartedAtMs !== null ? Math.max(0, nowMs - this.pauseStartedAtMs) : 0;
    return Math.max(0, nowMs - this.startedAtMs - (this.pausedMs + extraPause));
  }

  private computeAvgSpeedKmh(activeDurationMs: number): number | null {
    if (this.totalDistanceM < 10 || activeDurationMs < 2_000) return null;
    const kmh = (this.totalDistanceM / (activeDurationMs / 1000)) * 3.6;
    if (!Number.isFinite(kmh) || kmh > 380) return null;
    return round1(kmh);
  }

  getLiveSnapshot(nowMs: number): DriveTelemetryLiveSnapshot {
    const activeMs = this.computeActiveDurationMs(nowMs);
    const lean = this.resolveLean();
    const extraPause =
      this.paused && this.pauseStartedAtMs !== null ? Math.max(0, nowMs - this.pauseStartedAtMs) : 0;
    return {
      recording: this.recording,
      paused: this.paused,
      startedAtMs: this.startedAtMs,
      elapsedMs: activeMs,
      pausedMs: this.pausedMs + extraPause,
      distanceM: Math.round(this.totalDistanceM),
      avgSpeedKmh: this.computeAvgSpeedKmh(activeMs),
      topSpeedKmh: this.topSpeedKmh,
      zeroToHundredMs: this.computeZeroToHundredMs(),
      best100mMs: this.computeBestDistanceSplitMs(100),
      best200mMs: this.computeBestDistanceSplitMs(200),
      best400mMs: this.computeBestDistanceSplitMs(400),
      best1000mMs: this.computeBestDistanceSplitMs(1000),
      maxLeanLeftDeg: lean.left,
      maxLeanRightDeg: lean.right,
      leanEstimationMethod: lean.method,
      gpsSampleCount: this.gpsSampleCount,
      validSampleCount: this.samples.length,
      rejectedSampleCount: this.rejectedSampleCount,
      imuSupported: this.imuSupported,
      imuPermissionGranted: this.imuPermissionGranted,
    };
  }

  /**
   * Computes the final immutable summary upon explicit user Finish (or explicit Interrupted save).
   * Never auto-invoked without user confirmation.
   */
  finish(
    nowMs: number,
    options: {
      title: string;
      status?: DriveStatus;
      sessionId?: string | null;
      vehicleId?: string | null;
      interruptionReason?: string | null;
    },
  ): DriveTelemetrySummary {
    if (this.paused) {
      this.markResumed(nowMs);
    }
    const startedMs = this.startedAtMs ?? nowMs;
    const endedMs = Math.max(startedMs, nowMs);
    const activeDurationMs = Math.min(86_400_000, this.computeActiveDurationMs(endedMs));
    const lean = this.resolveLean();

    const qualityNotes: string[] = [];
    if (!this.imuSupported) {
      qualityNotes.push("imu_unsupported");
    } else if (!this.imuPermissionGranted) {
      qualityNotes.push("imu_permission_denied_or_skipped");
    }
    if (lean.method === "gps_kinematic_estimate") {
      qualityNotes.push("lean_gps_kinematic_estimate_only");
    } else if (lean.method === "unavailable") {
      qualityNotes.push("lean_insufficient_cornering_data");
    }
    if (this.imuRejectedCount > 0) {
      qualityNotes.push("imu_inconsistent_readings_rejected");
    }
    if (this.rejectedSampleCount > 0) {
      qualityNotes.push("low_accuracy_or_spike_gps_rejected");
    }
    if (this.pausedMs > 0 || this.interruptionReason || options.status === "interrupted") {
      qualityNotes.push("foreground_interruption_occurred");
    }

    // Simplify recorded valid GPS coordinates into <= 250 point LineString
    let routeGeometry: { type: "LineString"; coordinates: [number, number][] } | null = null;
    if (this.samples.length >= 2) {
      const simplified = simplifyRouteWaypoints(
        this.samples.map((s) => [s.lng, s.lat] as [number, number]),
        MAX_STORED_ROUTE_POINTS,
      );
      if (simplified.length >= 2) {
        routeGeometry = { type: "LineString", coordinates: simplified };
      }
    }

    const summary: DriveTelemetrySummary = {
      title: options.title.trim().slice(0, 120) || "Perjalanan",
      status: options.status ?? (this.interruptionReason ? "interrupted" : "finished"),
      session_id: options.sessionId ?? null,
      vehicle_id: options.vehicleId ?? null,
      started_at: new Date(startedMs).toISOString(),
      ended_at: new Date(endedMs).toISOString(),
      duration_ms: activeDurationMs,
      paused_ms: Math.min(86_400_000, this.pausedMs),
      distance_m: Math.min(2_000_000, Math.round(this.totalDistanceM)),
      avg_speed_kmh: this.computeAvgSpeedKmh(activeDurationMs),
      top_speed_kmh: this.topSpeedKmh,
      zero_to_hundred_ms: this.computeZeroToHundredMs(),
      best_100m_ms: this.computeBestDistanceSplitMs(100),
      best_200m_ms: this.computeBestDistanceSplitMs(200),
      best_400m_ms: this.computeBestDistanceSplitMs(400),
      best_1000m_ms: this.computeBestDistanceSplitMs(1000),
      max_lean_left_deg: lean.left,
      max_lean_right_deg: lean.right,
      lean_estimation_method: lean.method,
      gps_sample_count: this.gpsSampleCount,
      valid_sample_count: this.samples.length,
      rejected_sample_count: this.rejectedSampleCount,
      imu_supported: this.imuSupported,
      imu_permission_granted: this.imuPermissionGranted,
      interruption_reason: options.interruptionReason ?? this.interruptionReason,
      quality_notes: qualityNotes,
      route_geometry: routeGeometry,
    };

    this.recording = false;
    return summary;
  }
}
