import type { GpsQuality, MotionSummary, TimingFix } from "./types";

/**
 * Foreground-only GPS, Wake Lock, visibility suspension, and optional motion-sensor helpers (ADR 0019 §9, §10).
 * Isolated from src/features/arrival/location.ts and src/features/map/discovery/location.ts.
 * NEVER tracks in background, NEVER auto-starts without explicit rider opt-in, and NEVER logs coordinates.
 */

export type GeolocationWatchEnv = {
  isSecureContext: boolean;
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch"> | null;
  nowMono: () => number;
  addVisibilityListener?: (fn: () => void) => () => void;
  isHidden?: () => boolean;
};

export type ForegroundGpsCallbacks = {
  /** Monotonic origin captured when run armed (t_mono_ms = nowMono() - armMonoMs >= 0). */
  armMonoMs: number;
  onFix: (fix: TimingFix) => void;
  onQualityError: (quality: Extract<GpsQuality, "denied" | "lost" | "unsupported" | "insecure">) => void;
  onVisibilityChange?: (hidden: boolean) => void;
};

export type ForegroundGpsHandle = {
  stop: () => void;
};

function defaultGeoEnv(): GeolocationWatchEnv {
  const win = typeof window !== "undefined" ? window : null;
  const doc = typeof document !== "undefined" ? document : null;
  const nav = typeof navigator !== "undefined" ? navigator : null;
  return {
    isSecureContext: win ? Boolean(win.isSecureContext) : false,
    geolocation: nav?.geolocation ?? null,
    nowMono: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    addVisibilityListener: doc
      ? (fn: () => void) => {
          doc.addEventListener("visibilitychange", fn);
          return () => doc.removeEventListener("visibilitychange", fn);
        }
      : undefined,
    isHidden: doc ? () => doc.visibilityState === "hidden" : () => false,
  };
}

export function startForegroundGps(
  callbacks: ForegroundGpsCallbacks,
  env: GeolocationWatchEnv = defaultGeoEnv(),
): ForegroundGpsHandle {
  if (!env.isSecureContext) {
    callbacks.onQualityError("insecure");
    return { stop: () => undefined };
  }
  if (!env.geolocation) {
    callbacks.onQualityError("unsupported");
    return { stop: () => undefined };
  }

  let stopped = false;

  const watchId = env.geolocation.watchPosition(
    (pos) => {
      if (stopped) return;
      if (env.isHidden?.()) return; // Strictly foreground-only: never accept fixes while backgrounded.
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc = pos.coords.accuracy;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(acc) || acc < 0) {
        callbacks.onQualityError("lost");
        return;
      }
      const tMono = Math.max(0, env.nowMono() - callbacks.armMonoMs);
      const tGps = Number.isFinite(pos.timestamp) && pos.timestamp >= 0 ? pos.timestamp : Date.now();
      callbacks.onFix({
        t_mono_ms: Math.round(tMono * 10) / 10,
        t_gps_ms: tGps,
        lat,
        lng,
        acc_m: Math.round(acc * 100) / 100,
      });
    },
    (err) => {
      if (stopped) return;
      if (err.code === 1) {
        callbacks.onQualityError("denied");
      } else {
        callbacks.onQualityError("lost");
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 10_000,
    },
  );

  const removeVis = env.addVisibilityListener?.(() => {
    if (stopped) return;
    callbacks.onVisibilityChange?.(Boolean(env.isHidden?.()));
  });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      env.geolocation?.clearWatch(watchId);
      removeVis?.();
    },
  };
}

export type WakeLockHandle = {
  supported: boolean;
  active: boolean;
  release: () => Promise<void>;
};

type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockNavLike = { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/** Requests Screen Wake Lock where supported; degrades gracefully with active=false so UI can warn rider. */
export async function requestScreenWakeLock(
  nav: WakeLockNavLike | null = typeof navigator !== "undefined" ? (navigator as unknown as WakeLockNavLike) : null,
): Promise<WakeLockHandle> {
  if (!nav?.wakeLock || typeof nav.wakeLock.request !== "function") {
    return { supported: false, active: false, release: async () => undefined };
  }
  try {
    const sentinel = await nav.wakeLock.request("screen");
    return {
      supported: true,
      active: true,
      release: async () => {
        try {
          await sentinel.release();
        } catch {
          // Ignore already-released sentinel
        }
      },
    };
  } catch {
    return { supported: true, active: false, release: async () => undefined };
  }
}

export type MotionCollectorHandle = {
  drainSummary: () => MotionSummary | null;
  stop: () => void;
};

/**
 * Optional advisory DeviceMotion scalar summary collector.
 * Never blocks timing if unavailable or permission denied; never stores raw time-series arrays.
 */
export function startMotionCollector(): MotionCollectorHandle {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return { drainSummary: () => null, stop: () => undefined };
  }

  let count = 0;
  let sumSq = 0;
  let peak = 0;
  let active = true;

  const handler = (ev: Event) => {
    if (!active) return;
    const dm = ev as DeviceMotionEvent;
    const a = dm.acceleration ?? dm.accelerationIncludingGravity;
    if (!a) return;
    const ax = a.x ?? 0;
    const ay = a.y ?? 0;
    const az = a.z ?? 0;
    const mag = Math.hypot(ax, ay, az);
    if (!Number.isFinite(mag)) return;
    count += 1;
    sumSq += mag * mag;
    if (mag > peak) peak = mag;
  };

  window.addEventListener("devicemotion", handler);

  return {
    drainSummary() {
      if (count === 0) return null;
      const summary: MotionSummary = {
        sample_count: count,
        rms_accel: Math.round(Math.sqrt(sumSq / count) * 100) / 100,
        peak_accel: Math.round(peak * 100) / 100,
        permission_granted: true,
      };
      count = 0;
      sumSq = 0;
      peak = 0;
      return summary;
    },
    stop() {
      if (!active) return;
      active = false;
      window.removeEventListener("devicemotion", handler);
    },
  };
}
