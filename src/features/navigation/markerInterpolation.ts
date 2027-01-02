import { haversineM } from "@/lib/geo/distance";
import { normalizeHeading } from "./geo";
import { NAV_GPS_MAX_USABLE_ACCURACY_M, NAV_GPS_STALE_TIMEOUT_MS } from "./gps";

/**
 * Pure visual GPS marker interpolation & requestAnimationFrame animation controller.
 *
 * Strict separation contract:
 *   - Consumes real validated GPS fixes (and optional route-snapped display coords) for VISUAL rendering ONLY.
 *   - NEVER fabricates fixes, NEVER extrapolates past t = 1, and NEVER feeds interpolated coordinates
 *     into routing, NavigationTracker, arrival verification, or backend persistence.
 */

export const MARKER_MIN_DURATION_MS = 220;
export const MARKER_DEFAULT_DURATION_MS = 950;
export const MARKER_MAX_DURATION_MS = 1400;
export const MARKER_SNAP_JUMP_DISTANCE_M = 300;
export const MARKER_STALE_GAP_SNAP_MS = 8_000;
export const MARKER_POOR_ACCURACY_SNAP_M = 150;
export const MARKER_JITTER_DEADBAND_M = 0.4;
export const MARKER_ACCURACY_DEADBAND_M = 1.0;
export const MARKER_HEADING_DEADBAND_DEG = 1.5;
export const MARKER_STALE_VISUAL_TIMEOUT_MS = NAV_GPS_STALE_TIMEOUT_MS;

export type VisualGpsTarget = {
  /** Visual marker longitude (raw or route-snapped for on-route display). */
  lng: number;
  /** Visual marker latitude (raw or route-snapped for on-route display). */
  lat: number;
  /** Center longitude of the GPS accuracy ring (always derived from raw GPS fix). */
  accuracyLng: number;
  /** Center latitude of the GPS accuracy ring (always derived from raw GPS fix). */
  accuracyLat: number;
  /** Horizontal accuracy radius in meters from the actual GPS fix. */
  accuracyM: number;
  /** Heading/bearing in degrees [0, 360), or null when unavailable. */
  headingDeg: number | null;
  /** Monotonic timestamp of the actual GPS fix (ms). */
  fixMonoMs: number;
  /** Wall-clock timestamp of the actual GPS fix (ms). */
  fixTimestampMs: number;
  /** Optional speed in m/s from the actual GPS fix. */
  speedMps: number | null;
};

export type InterpolatedMarkerFrame = {
  lng: number;
  lat: number;
  accuracyLng: number;
  accuracyLat: number;
  accuracyM: number;
  headingDeg: number | null;
  /** True while interpolating toward the latest real GPS fix; false when settled or frozen. */
  animating: boolean;
  /** True when GPS signal is lost or has gone stale. */
  stale: boolean;
};

export type PushTargetOptions = {
  /** When true (e.g., prefers-reduced-motion), snap directly to the new valid coordinate without animating. */
  reducedMotion?: boolean;
  /** Optional explicit duration override in ms (clamped when provided). */
  durationMs?: number;
};

/**
 * Computes the shortest signed angular delta in degrees (-180, 180] from `fromDeg` to `toDeg`.
 * Handles arbitrary angles and 360°/0° wraparound cleanly.
 */
export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  const from = normalizeHeading(fromDeg);
  const to = normalizeHeading(toDeg);
  let delta = to - from;
  if (delta > 180) delta -= 360;
  if (delta <= -180) delta += 360;
  return delta;
}

/**
 * Interpolates smoothly along the shortest arc between two bearings for `t` in [0, 1].
 * Never fabricates a heading when `toDeg` is null.
 */
export function interpolateHeadingDeg(
  fromDeg: number | null,
  toDeg: number | null,
  t: number,
): number | null {
  if (toDeg === null || !Number.isFinite(toDeg)) return null;
  const target = normalizeHeading(toDeg);
  if (fromDeg === null || !Number.isFinite(fromDeg)) return target;
  const clamped = Math.max(0, Math.min(1, t));
  const delta = shortestAngleDeltaDeg(fromDeg, target);
  return normalizeHeading(fromDeg + delta * clamped);
}

/**
 * Monotonic smooth progress curve on [0, 1] tuned for 1 Hz GNSS:
 * blends linear velocity continuity (35%) with ease-out-quad deceleration (65%) so consecutive
 * GPS updates glide continuously while stops decelerate softly without overshoot.
 */
export function easeMarkerProgress(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const easeOutQuad = 1 - (1 - c) * (1 - c);
  return 0.35 * c + 0.65 * easeOutQuad;
}

export function isValidVisualTarget(target: VisualGpsTarget): boolean {
  return (
    Number.isFinite(target.lng) &&
    Number.isFinite(target.lat) &&
    target.lng >= -180 &&
    target.lng <= 180 &&
    target.lat >= -90 &&
    target.lat <= 90 &&
    Number.isFinite(target.accuracyLng) &&
    Number.isFinite(target.accuracyLat) &&
    target.accuracyLng >= -180 &&
    target.accuracyLng <= 180 &&
    target.accuracyLat >= -90 &&
    target.accuracyLat <= 90 &&
    Number.isFinite(target.accuracyM) &&
    target.accuracyM >= 0 &&
    target.accuracyM <= NAV_GPS_MAX_USABLE_ACCURACY_M &&
    Number.isFinite(target.fixMonoMs) &&
    Number.isFinite(target.fixTimestampMs) &&
    (target.headingDeg === null || Number.isFinite(target.headingDeg))
  );
}

type VisualPose = {
  lng: number;
  lat: number;
  accuracyLng: number;
  accuracyLat: number;
  accuracyM: number;
  headingDeg: number | null;
};

function poseFromTarget(t: VisualGpsTarget): VisualPose {
  return {
    lng: t.lng,
    lat: t.lat,
    accuracyLng: t.accuracyLng,
    accuracyLat: t.accuracyLat,
    accuracyM: t.accuracyM,
    headingDeg: t.headingDeg !== null ? normalizeHeading(t.headingDeg) : null,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Stateful, deterministic GPS marker interpolation engine (no timers, no DOM).
 * Evaluates exact visual coordinates at any monotonic timestamp `nowMonoMs`.
 */
export class GpsMarkerInterpolator {
  private from: VisualPose | null = null;
  private to: VisualPose | null = null;
  private animStartMonoMs = 0;
  private animDurationMs = 0;
  private lastFixMonoMs: number | null = null;
  private lastFixTimestampMs: number | null = null;
  private lastReceivedMonoMs: number | null = null;
  private stale = false;

  getLastDurationMs(): number {
    return this.animDurationMs;
  }

  hasPosition(): boolean {
    return this.to !== null;
  }

  /**
   * Accepts a new real GPS target at monotonic render time `nowMonoMs`.
   * Returns `{ accepted, frame }` where `accepted` is false if the target was invalid, stale/out-of-order,
   * or an exact duplicate of the active target.
   */
  pushTarget(
    target: VisualGpsTarget,
    nowMonoMs: number,
    options: PushTargetOptions = {},
  ): { accepted: boolean; snapped: boolean; frame: InterpolatedMarkerFrame | null } {
    if (!isValidVisualTarget(target)) {
      return { accepted: false, snapped: false, frame: this.sample(nowMonoMs) };
    }

    // Reject strictly older / out-of-order fixes
    if (
      (this.lastFixMonoMs !== null && target.fixMonoMs < this.lastFixMonoMs) ||
      (this.lastFixTimestampMs !== null && target.fixTimestampMs < this.lastFixTimestampMs)
    ) {
      return { accepted: false, snapped: false, frame: this.sample(nowMonoMs) };
    }

    const nextPose = poseFromTarget(target);

    // First valid fix: snap immediately (never slide in from origin [0, 0])
    if (!this.to || !this.from) {
      this.from = nextPose;
      this.to = nextPose;
      this.animStartMonoMs = nowMonoMs;
      this.animDurationMs = 0;
      this.lastFixMonoMs = target.fixMonoMs;
      this.lastFixTimestampMs = target.fixTimestampMs;
      this.lastReceivedMonoMs = nowMonoMs;
      this.stale = false;
      return {
        accepted: true,
        snapped: true,
        frame: { ...nextPose, animating: false, stale: false },
      };
    }

    const sameFixTimestamp =
      this.lastFixMonoMs === target.fixMonoMs && this.lastFixTimestampMs === target.fixTimestampMs;

    // Sample current visual pose seamlessly BEFORE overwriting target (prevents backward snap on mid-flight updates)
    const currentFrame = this.sample(nowMonoMs)!;
    const currentPose: VisualPose = {
      lng: currentFrame.lng,
      lat: currentFrame.lat,
      accuracyLng: currentFrame.accuracyLng,
      accuracyLat: currentFrame.accuracyLat,
      accuracyM: currentFrame.accuracyM,
      headingDeg: currentFrame.headingDeg,
    };

    const dispToTargetM = haversineM([this.to.lng, this.to.lat], [nextPose.lng, nextPose.lat]);
    const accCenterToTargetM = haversineM(
      [this.to.accuracyLng, this.to.accuracyLat],
      [nextPose.accuracyLng, nextPose.accuracyLat],
    );
    const accDeltaToTargetM = Math.abs(this.to.accuracyM - nextPose.accuracyM);
    const headingDeltaToTargetDeg =
      this.to.headingDeg !== null && nextPose.headingDeg !== null
        ? Math.abs(shortestAngleDeltaDeg(this.to.headingDeg, nextPose.headingDeg))
        : this.to.headingDeg === nextPose.headingDeg
          ? 0
          : 180;

    // Ignore exact duplicate React re-renders with identical target & same fix timestamp
    // (unless reducedMotion/snap is explicitly requested while an animation is still running)
    if (
      sameFixTimestamp &&
      !this.stale &&
      !(options.reducedMotion && this.animDurationMs > 0) &&
      dispToTargetM < 1e-3 &&
      accCenterToTargetM < 1e-3 &&
      accDeltaToTargetM < 1e-3 &&
      headingDeltaToTargetDeg < 1e-3
    ) {
      return { accepted: false, snapped: false, frame: currentFrame };
    }

    const fixGapMs = this.lastFixMonoMs !== null ? Math.max(0, target.fixMonoMs - this.lastFixMonoMs) : 0;
    const visualDispM = haversineM([currentPose.lng, currentPose.lat], [nextPose.lng, nextPose.lat]);
    const visualAccCenterDispM = haversineM(
      [currentPose.accuracyLng, currentPose.accuracyLat],
      [nextPose.accuracyLng, nextPose.accuracyLat],
    );
    const visualAccDeltaM = Math.abs(currentPose.accuracyM - nextPose.accuracyM);
    const visualHeadingDeltaDeg =
      currentPose.headingDeg !== null && nextPose.headingDeg !== null
        ? Math.abs(shortestAngleDeltaDeg(currentPose.headingDeg, nextPose.headingDeg))
        : currentPose.headingDeg === nextPose.headingDeg
          ? 0
          : 180;

    this.lastFixMonoMs = target.fixMonoMs;
    this.lastFixTimestampMs = target.fixTimestampMs;
    this.lastReceivedMonoMs = nowMonoMs;
    const wasStale = this.stale;
    this.stale = false;

    const shouldSnap =
      Boolean(options.reducedMotion) ||
      wasStale ||
      visualDispM > MARKER_SNAP_JUMP_DISTANCE_M ||
      fixGapMs > MARKER_STALE_GAP_SNAP_MS ||
      target.accuracyM > MARKER_POOR_ACCURACY_SNAP_M ||
      (visualDispM < MARKER_JITTER_DEADBAND_M &&
        visualAccCenterDispM < MARKER_JITTER_DEADBAND_M &&
        visualAccDeltaM < MARKER_ACCURACY_DEADBAND_M &&
        visualHeadingDeltaDeg < MARKER_HEADING_DEADBAND_DEG);

    if (shouldSnap) {
      this.from = nextPose;
      this.to = nextPose;
      this.animStartMonoMs = nowMonoMs;
      this.animDurationMs = 0;
      return {
        accepted: true,
        snapped: true,
        frame: { ...nextPose, animating: false, stale: false },
      };
    }

    // Adaptive duration matching actual GNSS update cadence so 1 Hz fixes flow continuously
    const computedDurationMs =
      typeof options.durationMs === "number" && Number.isFinite(options.durationMs)
        ? Math.max(0, Math.min(MARKER_MAX_DURATION_MS, options.durationMs))
        : fixGapMs > 0
          ? Math.max(MARKER_MIN_DURATION_MS, Math.min(MARKER_MAX_DURATION_MS, Math.round(fixGapMs * 0.95)))
          : sameFixTimestamp
            ? 320
            : MARKER_DEFAULT_DURATION_MS;

    this.from = currentPose;
    this.to = nextPose;
    this.animStartMonoMs = nowMonoMs;
    this.animDurationMs = computedDurationMs;

    return {
      accepted: true,
      snapped: false,
      frame: {
        ...currentPose,
        headingDeg:
          nextPose.headingDeg === null
            ? null
            : currentPose.headingDeg === null
              ? nextPose.headingDeg
              : currentPose.headingDeg,
        animating: computedDurationMs > 0,
        stale: false,
      },
    };
  }

  /**
   * Evaluates the visual marker state at monotonic render timestamp `nowMonoMs`.
   * Strictly clamped to [0, 1] — NEVER extrapolates beyond the latest actual GPS fix.
   */
  sample(nowMonoMs: number): InterpolatedMarkerFrame | null {
    if (!this.to || !this.from) return null;

    if (
      !this.stale &&
      this.lastReceivedMonoMs !== null &&
      nowMonoMs - this.lastReceivedMonoMs > MARKER_STALE_VISUAL_TIMEOUT_MS
    ) {
      this.freeze(nowMonoMs);
    }

    if (this.stale || this.animDurationMs <= 0) {
      return {
        ...this.to,
        animating: false,
        stale: this.stale,
      };
    }

    const elapsed = Math.max(0, nowMonoMs - this.animStartMonoMs);
    const rawT = Math.min(1, elapsed / this.animDurationMs);
    if (rawT >= 1) {
      this.from = this.to;
      this.animDurationMs = 0;
      return {
        ...this.to,
        animating: false,
        stale: false,
      };
    }

    const p = easeMarkerProgress(rawT);
    return {
      lng: lerp(this.from.lng, this.to.lng, p),
      lat: lerp(this.from.lat, this.to.lat, p),
      accuracyLng: lerp(this.from.accuracyLng, this.to.accuracyLng, p),
      accuracyLat: lerp(this.from.accuracyLat, this.to.accuracyLat, p),
      accuracyM: lerp(this.from.accuracyM, this.to.accuracyM, p),
      headingDeg: interpolateHeadingDeg(this.from.headingDeg, this.to.headingDeg, p),
      animating: true,
      stale: false,
    };
  }

  /**
   * Freezes visual motion immediately at the current interpolated position (on GPS signal loss / stale timeout).
   * Never jumps forward to an unverified target or fabricates movement.
   */
  freeze(nowMonoMs: number): InterpolatedMarkerFrame | null {
    if (!this.to || !this.from) return null;

    let frozenPose: VisualPose = this.to;
    if (!this.stale && this.animDurationMs > 0) {
      const elapsed = Math.max(0, nowMonoMs - this.animStartMonoMs);
      const rawT = Math.min(1, elapsed / this.animDurationMs);
      const p = easeMarkerProgress(rawT);
      frozenPose = {
        lng: lerp(this.from.lng, this.to.lng, p),
        lat: lerp(this.from.lat, this.to.lat, p),
        accuracyLng: lerp(this.from.accuracyLng, this.to.accuracyLng, p),
        accuracyLat: lerp(this.from.accuracyLat, this.to.accuracyLat, p),
        accuracyM: lerp(this.from.accuracyM, this.to.accuracyM, p),
        headingDeg: interpolateHeadingDeg(this.from.headingDeg, this.to.headingDeg, p),
      };
    }

    this.from = frozenPose;
    this.to = frozenPose;
    this.animDurationMs = 0;
    this.stale = true;
    return { ...frozenPose, animating: false, stale: true };
  }

  /** Clears all visual marker state (navigation stopped/cancelled or position cleared). */
  reset(): void {
    this.from = null;
    this.to = null;
    this.animStartMonoMs = 0;
    this.animDurationMs = 0;
    this.lastFixMonoMs = null;
    this.lastFixTimestampMs = null;
    this.lastReceivedMonoMs = null;
    this.stale = false;
  }
}

export type GpsMarkerAnimatorEnv = {
  nowMono: () => number;
  requestFrame: (cb: FrameRequestCallback) => number;
  cancelFrame: (id: number) => void;
};

function defaultAnimatorEnv(): GpsMarkerAnimatorEnv {
  return {
    nowMono: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    requestFrame: (cb) =>
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(cb)
        : (setTimeout(() => cb(Date.now()), 16) as unknown as number),
    cancelFrame: (id) => {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(id);
      } else {
        clearTimeout(id);
      }
    },
  };
}

/**
 * Zero-re-render requestAnimationFrame loop controller for smooth MapLibre GPS marker updates.
 * Auto-stops as soon as the marker settles at the real GPS fix and cancels cleanly on stop/freeze/unmount.
 */
export class GpsMarkerAnimator {
  private readonly interpolator = new GpsMarkerInterpolator();
  private readonly env: GpsMarkerAnimatorEnv;
  private readonly onFrame: (frame: InterpolatedMarkerFrame) => void;
  private readonly onClear?: () => void;
  private rafId: number | null = null;
  private disposed = false;

  constructor(
    callbacks: {
      onFrame: (frame: InterpolatedMarkerFrame) => void;
      onClear?: () => void;
    },
    env: GpsMarkerAnimatorEnv = defaultAnimatorEnv(),
  ) {
    this.onFrame = callbacks.onFrame;
    this.onClear = callbacks.onClear;
    this.env = env;
  }

  isRunning(): boolean {
    return this.rafId !== null;
  }

  getLastDurationMs(): number {
    return this.interpolator.getLastDurationMs();
  }

  pushTarget(target: VisualGpsTarget, options?: PushTargetOptions): void {
    if (this.disposed) return;
    const now = this.env.nowMono();
    const { accepted, frame } = this.interpolator.pushTarget(target, now, options);
    if (!accepted || !frame) return;

    this.onFrame(frame);

    if (frame.animating) {
      this.ensureLoop();
    } else {
      this.cancelLoop();
    }
  }

  /** Immediately freezes the marker on GPS signal loss without fabricating forward motion. */
  freeze(): void {
    if (this.disposed) return;
    this.cancelLoop();
    const frozen = this.interpolator.freeze(this.env.nowMono());
    if (frozen) {
      this.onFrame(frozen);
    }
  }

  /** Cancels any active rAF loop (e.g., tab hidden) without discarding last valid position. */
  pauseLoop(): void {
    this.cancelLoop();
  }

  /** Re-emits the settled/current frame on tab resume or map style re-init. */
  syncNow(): void {
    if (this.disposed) return;
    const frame = this.interpolator.sample(this.env.nowMono());
    if (!frame) return;
    this.onFrame(frame);
    if (frame.animating) {
      this.ensureLoop();
    } else {
      this.cancelLoop();
    }
  }

  /** Cancels animation, clears interpolator state, and clears visual layers. */
  clear(): void {
    this.cancelLoop();
    this.interpolator.reset();
    if (!this.disposed) {
      this.onClear?.();
    }
  }

  /** Permanent cleanup on component unmount. */
  dispose(): void {
    this.disposed = true;
    this.cancelLoop();
    this.interpolator.reset();
  }

  private ensureLoop(): void {
    if (this.disposed || this.rafId !== null) return;
    this.rafId = this.env.requestFrame(this.tick);
  }

  private cancelLoop(): void {
    if (this.rafId !== null) {
      this.env.cancelFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick = (): void => {
    this.rafId = null;
    if (this.disposed) return;
    const frame = this.interpolator.sample(this.env.nowMono());
    if (!frame) return;

    this.onFrame(frame);

    if (frame.animating && !this.disposed) {
      this.rafId = this.env.requestFrame(this.tick);
    }
  };
}
