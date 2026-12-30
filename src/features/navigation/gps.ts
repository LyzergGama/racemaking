import { haversineM } from "@/lib/geo/distance";
import { bearingDeg, normalizeHeading, smoothHeadingDeg } from "./geo";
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
export const NAV_GPS_MAX_USABLE_ACCURACY_M = 500;
export const NAV_GPS_STALE_TIMEOUT_MS = 12_000;
export const NAV_GPS_MAX_FIX_AGE_MS = 15_000;
export const NAV_GPS_MAX_FUTURE_SKEW_MS = 10_000;
export const NAV_GPS_MAX_PLAUSIBLE_SPEED_MPS = 75; // 270 km/h upper plausibility bound
const COURSE_HEADING_MIN_SPEED_MPS = 1.5; // ~5.4 km/h
const COURSE_HEADING_MAX_ACCURACY_M = 35;
const CONSECUTIVE_JUMP_REACQUIRE = 3;

export type NavigationGpsEnv = {
  isSecureContext: boolean;
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch"> | null;
  nowMono: () => number;
  nowWall?: () => number;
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
    nowWall: () => Date.now(),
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

  const nowWall = env.nowWall ?? (() => Date.now());
  let stopped = false;
  let prevPos: LivePosition | null = null;
  let compassHeadingDeg: number | null = null;
  let consecutiveJumpCount = 0;
  let lastJumpCoord: [number, number] | null = null;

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
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        !Number.isFinite(accuracyM) ||
        accuracyM < 0 ||
        accuracyM > NAV_GPS_MAX_USABLE_ACCURACY_M
      ) {
        callbacks.onSignalError("lost");
        return;
      }

      const wallNow = nowWall();
      const rawTs = Number.isFinite(raw.timestamp) && raw.timestamp > 0 ? raw.timestamp : wallNow;
      // Reject cached/stale OS fixes (e.g., stale fix delivered immediately after unlocking screen)
      if (wallNow - rawTs > NAV_GPS_MAX_FIX_AGE_MS || rawTs - wallNow > NAV_GPS_MAX_FUTURE_SKEW_MS) {
        return;
      }

      const monoMs = env.nowMono();
      let displacementM = 0;
      let dtS = 0;

      // Multipath / teleport spike rejection (with 3-fix coherent re-acquisition after tunnels)
      if (prevPos) {
        displacementM = haversineM([prevPos.lng, prevPos.lat], [lng, lat]);
        dtS = Math.max(0, (monoMs - prevPos.monoMs) / 1000);
        const impliedSpeed = dtS > 0.05 ? displacementM / dtS : displacementM;
        const jumpFloorM = Math.max(80, accuracyM + prevPos.accuracyM);
        if (dtS < 30 && displacementM > jumpFloorM && impliedSpeed > NAV_GPS_MAX_PLAUSIBLE_SPEED_MPS) {
          if (lastJumpCoord && haversineM(lastJumpCoord, [lng, lat]) <= 150) {
            consecutiveJumpCount += 1;
          } else {
            consecutiveJumpCount = 1;
          }
          lastJumpCoord = [lng, lat];
          if (consecutiveJumpCount < CONSECUTIVE_JUMP_REACQUIRE) {
            // Drop single/double multipath jump outliers without corrupting HUD or tracker
            return;
          }
          // 3 coherent fixes at new location -> genuine post-tunnel relocation; reset continuity baseline
          prevPos = null;
          displacementM = 0;
          dtS = 0;
        }
        consecutiveJumpCount = 0;
        lastJumpCoord = null;
      }

      // Speed: prefer plausible native GNSS speed; otherwise derive conservatively above noise floor
      const nativeSpeed =
        typeof raw.coords.speed === "number" &&
        Number.isFinite(raw.coords.speed) &&
        raw.coords.speed >= 0 &&
        raw.coords.speed <= NAV_GPS_MAX_PLAUSIBLE_SPEED_MPS
          ? raw.coords.speed
          : null;

      let speedMps: number | null = nativeSpeed;
      if (speedMps === null && prevPos && dtS >= 0.5) {
        const noiseFloorM = Math.max(3, accuracyM * 0.4);
        if (displacementM > noiseFloorM) {
          const derived = displacementM / dtS;
          speedMps = derived <= NAV_GPS_MAX_PLAUSIBLE_SPEED_MPS ? derived : null;
        } else {
          speedMps = 0;
        }
      }

      // Light EMA smoothing on continuous speed to tame 1 Hz GNSS jitter without noticeable lag
      if (speedMps !== null && prevPos?.speedMps !== null && prevPos && dtS > 0 && dtS <= 5) {
        speedMps = speedMps * 0.65 + prevPos.speedMps * 0.35;
      }

      // Heading priority:
      //   1. Native GNSS heading when moving >= 1.5 m/s
      //   2. Course-over-ground when displacement clears combined accuracy jitter & moving >= 1.5 m/s
      //   3. Absolute device compass when stationary/slow, or last observed heading (never fabricated)
      let rawHeadingDeg: number | null =
        typeof raw.coords.heading === "number" &&
        Number.isFinite(raw.coords.heading) &&
        raw.coords.heading >= 0 &&
        (speedMps === null || speedMps >= COURSE_HEADING_MIN_SPEED_MPS)
          ? normalizeHeading(raw.coords.heading)
          : null;

      if (rawHeadingDeg === null && prevPos && accuracyM <= COURSE_HEADING_MAX_ACCURACY_M) {
        const minDispM = Math.max(5, Math.min(20, (accuracyM + prevPos.accuracyM) * 0.45));
        const movingFastEnough = speedMps !== null ? speedMps >= COURSE_HEADING_MIN_SPEED_MPS : dtS > 0 && displacementM / dtS >= COURSE_HEADING_MIN_SPEED_MPS;
        if (displacementM >= minDispM && movingFastEnough) {
          rawHeadingDeg = bearingDeg([prevPos.lng, prevPos.lat], [lng, lat]);
        }
      }

      let headingDeg: number | null;
      if (rawHeadingDeg !== null) {
        headingDeg =
          prevPos?.headingDeg !== null && prevPos && dtS > 0 && dtS <= 4
            ? smoothHeadingDeg(prevPos.headingDeg, rawHeadingDeg, 0.7)
            : rawHeadingDeg;
      } else {
        headingDeg = compassHeadingDeg ?? prevPos?.headingDeg ?? null;
      }

      const pos: LivePosition = {
        lat,
        lng,
        accuracyM: Math.round(accuracyM * 10) / 10,
        headingDeg,
        speedMps,
        timestampMs: rawTs,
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

type WakeLockSentinelLike = {
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
  removeEventListener?: (type: "release", listener: () => void) => void;
};
type WakeLockNavLike = { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/**
 * Prevents screen sleep during active navigation where supported; degrades gracefully with active=false.
 * Subscribes to sentinel `release` events so external OS releases (low power / screen lock) update state
 * accurately and allow clean re-acquisition on foreground resume.
 */
export async function requestNavigationWakeLock(
  nav: WakeLockNavLike | null = typeof navigator !== "undefined" ? (navigator as unknown as WakeLockNavLike) : null,
  onExternalRelease?: () => void,
): Promise<NavigationWakeLockHandle> {
  if (!nav?.wakeLock || typeof nav.wakeLock.request !== "function") {
    return { supported: false, active: false, release: async () => undefined };
  }
  try {
    const sentinel = await nav.wakeLock.request("screen");
    let manuallyReleased = false;
    const handle: NavigationWakeLockHandle = {
      supported: true,
      active: true,
      release: async () => {
        manuallyReleased = true;
        handle.active = false;
        sentinel.removeEventListener?.("release", onSentinelRelease);
        try {
          await sentinel.release();
        } catch {
          // Ignore already-released sentinel
        }
      },
    };
    const onSentinelRelease = () => {
      handle.active = false;
      if (!manuallyReleased) {
        onExternalRelease?.();
      }
    };
    sentinel.addEventListener?.("release", onSentinelRelease);
    return handle;
  } catch {
    return { supported: true, active: false, release: async () => undefined };
  }
}
