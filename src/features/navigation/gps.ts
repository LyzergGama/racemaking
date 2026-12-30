import { haversineM } from "@/lib/geo/distance";
import { bearingDeg, normalizeHeading } from "./geo";
import type { GpsSignalState, LivePosition } from "./types";

/**
 * Foreground-only live GPS, heading/compass, visibility pause, and Screen Wake Lock helper
 * for standalone RaceMAKING In-App GPS Navigation.
 *
 * Strictly isolated from:
 *   - src/features/map/discovery/location.ts (one-shot 100 km discovery)
 *   - src/features/arrival/location.ts (one-shot check-in)
 *   - src/features/timing/capture.ts (closed-circuit RACE timing)
 *
 * Privacy contract:
 *   - Foreground browser tab only: ignores updates when document.visibilityState === "hidden".
 *   - Coordinates stay in memory only; never persisted or broadcast.
 */

export const NAV_GPS_LOCKED_ACCURACY_M = 20;
export const NAV_GPS_STALE_TIMEOUT_MS = 12_000;
const COURSE_HEADING_MIN_DISPLACEMENT_M = 3.0;

export type NavigationGpsEnv = {
  isSecureContext: boolean;
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch"> | null;
  nowMono: () => number;
  addVisibilityListener?: (fn: () => void) => () => void;
  isHidden?: () => boolean;
  addOrientationListener?: (fn: (headingDeg: number) => void) => () => void;
};

export type NavigationGpsCallbacks = {
  onPosition: (pos: LivePosition, quality: Extract<GpsSignalState, "locked" | "weak">) => void;
  onSignalError: (state: Extract<GpsSignalState, "denied" | "lost" | "unsupported" | "insecure">) => void;
  onVisibilityChange?: (hidden: boolean) => void;
};

export type NavigationGpsHandle = {
  stop: () => void;
};

function defaultNavGpsEnv(): NavigationGpsEnv {
  const win = typeof window !== "undefined" ? window : null;
  const doc = typeof document !== "undefined" ? document : null;
  const nav = typeof navigator !== "undefined" ? navigator : null;

  const addOrientationListener = win
    ? (fn: (headingDeg: number) => void) => {
        const handler = (ev: Event) => {
          const e = ev as DeviceOrientationEvent & { webkitCompassHeading?: number };
          if (typeof e.webkitCompassHeading === "number" && Number.isFinite(e.webkitCompassHeading)) {
            fn(normalizeHeading(e.webkitCompassHeading));
            return;
          }
          if (e.absolute && typeof e.alpha === "number" && Number.isFinite(e.alpha)) {
            fn(normalizeHeading(360 - e.alpha));
          }
        };
        win.addEventListener("deviceorientationabsolute", handler);
        win.addEventListener("deviceorientation", handler);
        return () => {
          win.removeEventListener("deviceorientationabsolute", handler);
          win.removeEventListener("deviceorientation", handler);
        };
      }
    : undefined;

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
    addOrientationListener,
  };
}

export function startNavigationGps(
  callbacks: NavigationGpsCallbacks,
  env: NavigationGpsEnv = defaultNavGpsEnv(),
): NavigationGpsHandle {
  if (!env.isSecureContext) {
    callbacks.onSignalError("insecure");
    return { stop: () => undefined };
  }
  if (!env.geolocation) {
    callbacks.onSignalError("unsupported");
    return { stop: () => undefined };
  }

  let stopped = false;
  let prevPos: LivePosition | null = null;
  let compassHeadingDeg: number | null = null;

  const removeOrientation = env.addOrientationListener?.((deg) => {
    compassHeadingDeg = deg;
  });

  const watchId = env.geolocation.watchPosition(
    (raw) => {
      if (stopped) return;
      if (env.isHidden?.()) return; // Foreground only

      const lat = raw.coords.latitude;
      const lng = raw.coords.longitude;
      const accuracyM = raw.coords.accuracy;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(accuracyM) || accuracyM < 0) {
        callbacks.onSignalError("lost");
        return;
      }

      const monoMs = env.nowMono();
      const timestampMs = Number.isFinite(raw.timestamp) && raw.timestamp > 0 ? raw.timestamp : Date.now();

      // Speed: prefer native GNSS speed when present, else derive from consecutive fixes
      let speedMps: number | null =
        typeof raw.coords.speed === "number" && Number.isFinite(raw.coords.speed) && raw.coords.speed >= 0
          ? raw.coords.speed
          : null;

      let displacementM = 0;
      if (prevPos) {
        displacementM = haversineM([prevPos.lng, prevPos.lat], [lng, lat]);
        const dtS = (monoMs - prevPos.monoMs) / 1000;
        if (speedMps === null && dtS > 0.2) {
          speedMps = displacementM / dtS;
        }
      }

      // Heading priority: native GNSS heading (when moving) -> course-over-ground -> previous heading / device compass
      let headingDeg: number | null =
        typeof raw.coords.heading === "number" &&
        Number.isFinite(raw.coords.heading) &&
        raw.coords.heading >= 0 &&
        (speedMps === null || speedMps >= 1.0)
          ? normalizeHeading(raw.coords.heading)
          : null;

      if (headingDeg === null && prevPos && displacementM >= COURSE_HEADING_MIN_DISPLACEMENT_M) {
        headingDeg = bearingDeg([prevPos.lng, prevPos.lat], [lng, lat]);
      }
      if (headingDeg === null) {
        headingDeg = compassHeadingDeg ?? prevPos?.headingDeg ?? null;
      }

      const pos: LivePosition = {
        lat,
        lng,
        accuracyM: Math.round(accuracyM * 10) / 10,
        headingDeg,
        speedMps,
        timestampMs,
        monoMs,
      };
      prevPos = pos;

      const quality: Extract<GpsSignalState, "locked" | "weak"> =
        accuracyM <= NAV_GPS_LOCKED_ACCURACY_M ? "locked" : "weak";
      callbacks.onPosition(pos, quality);
    },
    (err) => {
      if (stopped) return;
      callbacks.onSignalError(err.code === 1 ? "denied" : "lost");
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
      removeOrientation?.();
    },
  };
}

export type NavigationWakeLockHandle = {
  supported: boolean;
  active: boolean;
  release: () => Promise<void>;
};

type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockNavLike = { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/** Prevents screen sleep during active navigation where supported; degrades gracefully with active=false. */
export async function requestNavigationWakeLock(
  nav: WakeLockNavLike | null = typeof navigator !== "undefined" ? (navigator as unknown as WakeLockNavLike) : null,
): Promise<NavigationWakeLockHandle> {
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
