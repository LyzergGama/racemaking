import { describe, expect, it, vi } from "vitest";
import {
  easeMarkerProgress,
  GpsMarkerAnimator,
  GpsMarkerInterpolator,
  interpolateHeadingDeg,
  MARKER_MAX_DURATION_MS,
  MARKER_MIN_DURATION_MS,
  MARKER_STALE_VISUAL_TIMEOUT_MS,
  shortestAngleDeltaDeg,
  type InterpolatedMarkerFrame,
  type VisualGpsTarget,
} from "./markerInterpolation";

function makeTarget(overrides: Partial<VisualGpsTarget> = {}): VisualGpsTarget {
  const lng = overrides.lng ?? 106.8272;
  const lat = overrides.lat ?? -6.1754;
  return {
    lng,
    lat,
    accuracyLng: overrides.accuracyLng ?? lng,
    accuracyLat: overrides.accuracyLat ?? lat,
    accuracyM: 8,
    headingDeg: 90,
    fixMonoMs: 1000,
    fixTimestampMs: 1_700_000_001_000,
    speedMps: 12,
    ...overrides,
  };
}

describe("heading & easing helpers", () => {
  it("computes shortest signed angular delta across 360°/0° wraparound", () => {
    expect(shortestAngleDeltaDeg(350, 10)).toBeCloseTo(20, 6);
    expect(shortestAngleDeltaDeg(10, 350)).toBeCloseTo(-20, 6);
    expect(shortestAngleDeltaDeg(359, 1)).toBeCloseTo(2, 6);
    expect(shortestAngleDeltaDeg(1, 359)).toBeCloseTo(-2, 6);
    expect(shortestAngleDeltaDeg(0, 180)).toBeCloseTo(180, 6);
    expect(shortestAngleDeltaDeg(90, 90)).toBeCloseTo(0, 6);
  });

  it("interpolates headings smoothly across 360°/0° and never fabricates null headings", () => {
    // Clockwise wraparound: 350° -> 10° passes through 0°
    expect(interpolateHeadingDeg(350, 10, 0)).toBeCloseTo(350, 5);
    expect(interpolateHeadingDeg(350, 10, 0.5)).toBeCloseTo(0, 5);
    expect(interpolateHeadingDeg(350, 10, 0.75)).toBeCloseTo(5, 5);
    expect(interpolateHeadingDeg(350, 10, 1)).toBeCloseTo(10, 5);

    // Counter-clockwise wraparound: 10° -> 350° passes through 0°
    expect(interpolateHeadingDeg(10, 350, 0.5)).toBeCloseTo(0, 5);
    expect(interpolateHeadingDeg(10, 350, 0.75)).toBeCloseTo(355, 5);

    // Null handling: never fabricate when target heading is unavailable
    expect(interpolateHeadingDeg(90, null, 0.5)).toBeNull();
    expect(interpolateHeadingDeg(null, 45, 0.1)).toBeCloseTo(45, 5);
  });

  it("easeMarkerProgress is monotonic, clamped to [0, 1], and exact at boundaries", () => {
    expect(easeMarkerProgress(-0.5)).toBe(0);
    expect(easeMarkerProgress(0)).toBe(0);
    expect(easeMarkerProgress(1)).toBe(1);
    expect(easeMarkerProgress(1.5)).toBe(1);

    let prev = 0;
    for (let i = 1; i <= 20; i += 1) {
      const val = easeMarkerProgress(i / 20);
      expect(val).toBeGreaterThanOrEqual(prev);
      prev = val;
    }
  });
});

describe("GpsMarkerInterpolator", () => {
  it("snaps immediately on first valid GPS fix without sliding from origin", () => {
    const interp = new GpsMarkerInterpolator();
    const first = makeTarget({ lng: 106.8272, lat: -6.1754, headingDeg: 45, accuracyM: 9 });

    const res = interp.pushTarget(first, 1000);
    expect(res.accepted).toBe(true);
    expect(res.snapped).toBe(true);
    expect(res.frame).toEqual({
      lng: 106.8272,
      lat: -6.1754,
      accuracyLng: 106.8272,
      accuracyLat: -6.1754,
      accuracyM: 9,
      headingDeg: 45,
      animating: false,
      stale: false,
    });
  });

  it("smoothly interpolates consecutive valid fixes, heading wraparound, and accuracy without extrapolating past t = 1", () => {
    const interp = new GpsMarkerInterpolator();
    const fix1 = makeTarget({
      lng: 106.8272,
      lat: -6.1754,
      accuracyLng: 106.8272,
      accuracyLat: -6.1754,
      accuracyM: 12,
      headingDeg: 350,
      fixMonoMs: 1000,
      fixTimestampMs: 1_700_000_001_000,
    });
    const fix2 = makeTarget({
      lng: 106.8274,
      lat: -6.1752,
      accuracyLng: 106.8274,
      accuracyLat: -6.1752,
      accuracyM: 6,
      headingDeg: 10,
      fixMonoMs: 2000,
      fixTimestampMs: 1_700_000_002_000,
    });

    interp.pushTarget(fix1, 1000);
    const push2 = interp.pushTarget(fix2, 2000);
    expect(push2.accepted).toBe(true);
    expect(push2.snapped).toBe(false);
    expect(push2.frame?.animating).toBe(true);

    const dur = interp.getLastDurationMs();
    expect(dur).toBe(950); // 1000ms * 0.95

    // Mid-transition sample
    const mid = interp.sample(2000 + dur / 2)!;
    expect(mid.animating).toBe(true);
    expect(mid.stale).toBe(false);
    expect(mid.lng).toBeGreaterThan(fix1.lng);
    expect(mid.lng).toBeLessThan(fix2.lng);
    expect(mid.lat).toBeGreaterThan(fix1.lat);
    expect(mid.lat).toBeLessThan(fix2.lat);
    expect(mid.accuracyM).toBeLessThan(12);
    expect(mid.accuracyM).toBeGreaterThan(6);
    // Heading crossed 0° (between 350° and 10°, i.e., either >= 350 or <= 10)
    expect(mid.headingDeg !== null && (mid.headingDeg >= 350 || mid.headingDeg <= 10)).toBe(true);

    // Settled at end of duration
    const end = interp.sample(2000 + dur)!;
    expect(end.animating).toBe(false);
    expect(end.lng).toBe(fix2.lng);
    expect(end.lat).toBe(fix2.lat);
    expect(end.accuracyM).toBe(6);
    expect(end.headingDeg).toBe(10);

    // Never extrapolates beyond fix2 even 5 seconds later
    const later = interp.sample(2000 + dur + 5000)!;
    expect(later.animating).toBe(false);
    expect(later.lng).toBe(fix2.lng);
    expect(later.lat).toBe(fix2.lat);
  });

  it("retargets seamlessly mid-flight without snapping backward", () => {
    const interp = new GpsMarkerInterpolator();
    interp.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 1000, fixTimestampMs: 10_000 }), 1000);
    interp.pushTarget(makeTarget({ lng: 106.8272, lat: -6.175, fixMonoMs: 2000, fixTimestampMs: 11_000 }), 2000);

    const midBefore = interp.sample(2450)!;
    expect(midBefore.lng).toBeGreaterThan(106.827);
    expect(midBefore.lng).toBeLessThan(106.8272);

    // New fix arrives mid-animation at t = 2450
    const retarget = interp.pushTarget(
      makeTarget({ lng: 106.8274, lat: -6.175, fixMonoMs: 2450, fixTimestampMs: 11_450 }),
      2450,
    );
    expect(retarget.accepted).toBe(true);
    expect(retarget.snapped).toBe(false);
    // Starts right from current visual position (zero backward jump)
    expect(retarget.frame?.lng).toBeCloseTo(midBefore.lng, 8);

    const after = interp.sample(2600)!;
    expect(after.lng).toBeGreaterThan(midBefore.lng);
    expect(after.lng).toBeLessThan(106.8274);
  });

  it("clamps adaptive animation duration between min and max bounds", () => {
    const interp = new GpsMarkerInterpolator();
    interp.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 1000, fixTimestampMs: 10_000 }), 1000);

    // Rapid 100ms update -> clamped to min duration
    interp.pushTarget(makeTarget({ lng: 106.8271, lat: -6.175, fixMonoMs: 1100, fixTimestampMs: 10_100 }), 1100);
    expect(interp.getLastDurationMs()).toBe(MARKER_MIN_DURATION_MS);

    // Slow 4000ms update -> clamped to max duration
    interp.pushTarget(makeTarget({ lng: 106.8273, lat: -6.175, fixMonoMs: 5100, fixTimestampMs: 14_100 }), 5100);
    expect(interp.getLastDurationMs()).toBe(MARKER_MAX_DURATION_MS);
  });

  it("snaps immediately on sudden large jumps (> 300m) or long time gaps (> 8s)", () => {
    const interp = new GpsMarkerInterpolator();
    interp.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 1000, fixTimestampMs: 10_000 }), 1000);

    // Sudden 1 km relocation (e.g., tunnel exit)
    const jump = interp.pushTarget(
      makeTarget({ lng: 106.837, lat: -6.175, fixMonoMs: 2000, fixTimestampMs: 11_000 }),
      2000,
    );
    expect(jump.accepted).toBe(true);
    expect(jump.snapped).toBe(true);
    expect(jump.frame?.animating).toBe(false);
    expect(jump.frame?.lng).toBe(106.837);

    // Long 10s gap -> snap instead of gliding stale gap
    const gap = interp.pushTarget(
      makeTarget({ lng: 106.8372, lat: -6.175, fixMonoMs: 12_000, fixTimestampMs: 21_000 }),
      12_000,
    );
    expect(gap.accepted).toBe(true);
    expect(gap.snapped).toBe(true);
    expect(gap.frame?.animating).toBe(false);
  });

  it("snaps on poor GPS accuracy (> 150m) and rejects invalid/out-of-range coordinates", () => {
    const interp = new GpsMarkerInterpolator();
    const fix1 = makeTarget({ lng: 106.827, lat: -6.175, accuracyM: 8, fixMonoMs: 1000, fixTimestampMs: 10_000 });
    interp.pushTarget(fix1, 1000);

    // Invalid NaN / out-of-range / >500m accuracy fixes are ignored completely
    expect(interp.pushTarget(makeTarget({ lat: Number.NaN, fixMonoMs: 1500, fixTimestampMs: 10_500 }), 1500).accepted).toBe(false);
    expect(interp.pushTarget(makeTarget({ lat: 95, fixMonoMs: 1600, fixTimestampMs: 10_600 }), 1600).accepted).toBe(false);
    expect(interp.pushTarget(makeTarget({ accuracyM: 600, fixMonoMs: 1700, fixTimestampMs: 10_700 }), 1700).accepted).toBe(false);
    expect(interp.sample(1700)?.lat).toBe(fix1.lat);

    // Usable but poor accuracy (180m) snaps instead of gliding false motion
    const poor = interp.pushTarget(
      makeTarget({ lng: 106.8274, lat: -6.175, accuracyM: 180, fixMonoMs: 2000, fixTimestampMs: 11_000 }),
      2000,
    );
    expect(poor.accepted).toBe(true);
    expect(poor.snapped).toBe(true);
    expect(poor.frame?.accuracyM).toBe(180);
    expect(poor.frame?.animating).toBe(false);
  });

  it("rejects stale/out-of-order timestamps and ignores exact duplicate targets", () => {
    const interp = new GpsMarkerInterpolator();
    const fix1 = makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 2000, fixTimestampMs: 20_000 });
    interp.pushTarget(fix1, 2000);

    // Strictly older fixMonoMs
    expect(
      interp.pushTarget(makeTarget({ lng: 106.8272, fixMonoMs: 1500, fixTimestampMs: 21_000 }), 2500).accepted,
    ).toBe(false);

    // Strictly older wall fixTimestampMs
    expect(
      interp.pushTarget(makeTarget({ lng: 106.8272, fixMonoMs: 2500, fixTimestampMs: 19_000 }), 2500).accepted,
    ).toBe(false);

    // Exact duplicate target (e.g. unrelated React re-render)
    expect(interp.pushTarget(fix1, 2600).accepted).toBe(false);
  });

  it("suppresses micro-jitter when stationary and respects reducedMotion", () => {
    const interp = new GpsMarkerInterpolator();
    interp.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, headingDeg: 90, accuracyM: 8, fixMonoMs: 1000, fixTimestampMs: 10_000 }), 1000);

    // 0.1m jitter, 0.5° heading noise, 0.2m accuracy noise -> snap with zero animation
    const jitter = interp.pushTarget(
      makeTarget({
        lng: 106.8270008,
        lat: -6.1750005,
        accuracyLng: 106.8270008,
        accuracyLat: -6.1750005,
        headingDeg: 90.5,
        accuracyM: 8.2,
        fixMonoMs: 2000,
        fixTimestampMs: 11_000,
      }),
      2000,
    );
    expect(jitter.accepted).toBe(true);
    expect(jitter.snapped).toBe(true);
    expect(jitter.frame?.animating).toBe(false);

    // Reduced motion snaps even on normal 20m movement
    const reduced = interp.pushTarget(
      makeTarget({ lng: 106.8272, lat: -6.175, fixMonoMs: 3000, fixTimestampMs: 12_000 }),
      3000,
      { reducedMotion: true },
    );
    expect(reduced.accepted).toBe(true);
    expect(reduced.snapped).toBe(true);
    expect(reduced.frame?.animating).toBe(false);
  });

  it("freezes cleanly at current visual pose on GPS loss or stale timeout and recovers via snap", () => {
    const interp = new GpsMarkerInterpolator();
    interp.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 1000, fixTimestampMs: 10_000 }), 1000);
    interp.pushTarget(makeTarget({ lng: 106.8272, lat: -6.175, fixMonoMs: 2000, fixTimestampMs: 11_000 }), 2000);

    // Freeze mid-flight at 2300ms: must freeze right there and NOT jump ahead to 106.8272
    const frozen = interp.freeze(2300)!;
    expect(frozen.stale).toBe(true);
    expect(frozen.animating).toBe(false);
    expect(frozen.lng).toBeGreaterThan(106.827);
    expect(frozen.lng).toBeLessThan(106.8272);

    // Subsequent samples stay frozen at exact frozen position
    expect(interp.sample(5000)).toEqual(frozen);

    // Signal recovers with fresh fix -> snaps cleanly and clears stale
    const recovered = interp.pushTarget(
      makeTarget({ lng: 106.8273, lat: -6.175, fixMonoMs: 6000, fixTimestampMs: 15_000 }),
      6000,
    );
    expect(recovered.accepted).toBe(true);
    expect(recovered.snapped).toBe(true);
    expect(recovered.frame?.stale).toBe(false);
    expect(recovered.frame?.lng).toBe(106.8273);

    // Automatic stale guard when no fix arrives for > MARKER_STALE_VISUAL_TIMEOUT_MS
    const autoStale = interp.sample(6000 + MARKER_STALE_VISUAL_TIMEOUT_MS + 100)!;
    expect(autoStale.stale).toBe(true);
    expect(autoStale.animating).toBe(false);
  });
});

describe("GpsMarkerAnimator (rAF lifecycle)", () => {
  function createMockRaf() {
    let now = 1000;
    let nextId = 1;
    const queue = new Map<number, FrameRequestCallback>();
    const cancelled: number[] = [];

    const env = {
      nowMono: () => now,
      requestFrame: (cb: FrameRequestCallback) => {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancelFrame: (id: number) => {
        cancelled.push(id);
        queue.delete(id);
      },
    };

    const step = (deltaMs: number) => {
      now += deltaMs;
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) cb(now);
    };

    return {
      env,
      step,
      advance: (deltaMs: number) => {
        now += deltaMs;
      },
      pendingCount: () => queue.size,
      cancelled,
    };
  }

  it("drives smooth rAF frames between GPS fixes and auto-stops once settled", () => {
    const raf = createMockRaf();
    const frames: InterpolatedMarkerFrame[] = [];
    const animator = new GpsMarkerAnimator({ onFrame: (f) => frames.push(f) }, raf.env);

    // Fix 1 snaps: no rAF loop scheduled
    animator.pushTarget(makeTarget({ lng: 106.827, lat: -6.175, fixMonoMs: 1000, fixTimestampMs: 10_000 }));
    expect(frames).toHaveLength(1);
    expect(animator.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);

    // Fix 2 arrives 1000ms later -> starts single rAF loop
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8272, lat: -6.175, fixMonoMs: 2000, fixTimestampMs: 11_000 }));
    expect(animator.isRunning()).toBe(true);
    expect(raf.pendingCount()).toBe(1);

    // Step through intermediate frames
    raf.step(300);
    raf.step(300);
    expect(animator.isRunning()).toBe(true);
    expect(frames[frames.length - 1].lng).toBeGreaterThan(106.827);
    expect(frames[frames.length - 1].lng).toBeLessThan(106.8272);

    // Final step settles at exact real GPS target and stops rAF loop automatically
    raf.step(500);
    const last = frames[frames.length - 1];
    expect(last.lng).toBe(106.8272);
    expect(last.animating).toBe(false);
    expect(animator.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);
  });

  it("cancels rAF immediately on freeze(), pauseLoop(), clear(), and dispose()", () => {
    const raf = createMockRaf();
    const onFrame = vi.fn();
    const onClear = vi.fn();
    const animator = new GpsMarkerAnimator({ onFrame, onClear }, raf.env);

    animator.pushTarget(makeTarget({ lng: 106.827, fixMonoMs: 1000, fixTimestampMs: 10_000 }));
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8272, fixMonoMs: 2000, fixTimestampMs: 11_000 }));
    expect(animator.isRunning()).toBe(true);

    // Freeze on GPS loss cancels rAF and emits stale frame
    animator.freeze();
    expect(animator.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);
    expect(onFrame).toHaveBeenLastCalledWith(expect.objectContaining({ stale: true, animating: false }));

    // Recover and start animating again, then pauseLoop (tab hidden)
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8273, fixMonoMs: 3000, fixTimestampMs: 12_000 }));
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8275, fixMonoMs: 4000, fixTimestampMs: 13_000 }));
    expect(animator.isRunning()).toBe(true);

    animator.pauseLoop();
    expect(animator.isRunning()).toBe(false);

    // Clear resets state and invokes onClear
    animator.clear();
    expect(onClear).toHaveBeenCalledTimes(1);

    // Dispose cancels rAF and suppresses any subsequent pushTarget calls
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8276, fixMonoMs: 5000, fixTimestampMs: 14_000 }));
    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.8278, fixMonoMs: 6000, fixTimestampMs: 15_000 }));
    expect(animator.isRunning()).toBe(true);

    const callsBeforeDispose = onFrame.mock.calls.length;
    animator.dispose();
    expect(animator.isRunning()).toBe(false);
    expect(raf.pendingCount()).toBe(0);

    raf.advance(1000);
    animator.pushTarget(makeTarget({ lng: 106.828, fixMonoMs: 7000, fixTimestampMs: 16_000 }));
    expect(onFrame.mock.calls.length).toBe(callsBeforeDispose);
  });
});
