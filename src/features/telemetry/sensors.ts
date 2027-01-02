"use client";

import type { ImuPermissionState, ImuSample } from "./types";

type RequestableSensorCtor = {
  requestPermission?: () => Promise<"granted" | "denied">;
};

export function detectImuSupport(): boolean {
  if (typeof window === "undefined") return false;
  return "DeviceMotionEvent" in window || "DeviceOrientationEvent" in window;
}

/**
 * Requests optional browser DeviceMotion / DeviceOrientation permission explicitly (e.g. iOS 13+ Safari).
 * Handles unsupported browsers and permission denials honestly without throwing or fabricating readings.
 */
export async function requestImuPermission(): Promise<ImuPermissionState> {
  if (!detectImuSupport()) return "unsupported";

  const motionCtor = (window as unknown as { DeviceMotionEvent?: RequestableSensorCtor }).DeviceMotionEvent;
  const orientCtor = (window as unknown as { DeviceOrientationEvent?: RequestableSensorCtor }).DeviceOrientationEvent;

  try {
    let denied = false;
    if (typeof motionCtor?.requestPermission === "function") {
      const res = await motionCtor.requestPermission();
      if (res !== "granted") denied = true;
    }
    if (!denied && typeof orientCtor?.requestPermission === "function") {
      const res = await orientCtor.requestPermission();
      if (res !== "granted") denied = true;
    }
    return denied ? "denied" : "granted";
  } catch {
    return "denied";
  }
}

export type ImuCollectorHandle = {
  stop: () => void;
};

/**
 * Collects foreground-only device motion & orientation readings for lean-angle estimation.
 * Never fabricates missing axes; pauses emission when tab is backgrounded.
 */
export function startImuCollector(handlers: {
  onSample: (sample: ImuSample) => void;
  minIntervalMs?: number;
}): ImuCollectorHandle {
  if (typeof window === "undefined" || !detectImuSupport()) {
    return { stop() {} };
  }

  const minIntervalMs = handlers.minIntervalMs ?? 120;
  let lastEmitMs = 0;
  let latestRollDeg: number | null = null;
  let latestLatAccel: number | null = null;
  let latestYawRate: number | null = null;
  let stopped = false;

  const emitIfReady = () => {
    if (stopped) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const now = Date.now();
    if (now - lastEmitMs < minIntervalMs) return;
    if (latestRollDeg === null && latestLatAccel === null && latestYawRate === null) return;
    lastEmitMs = now;
    handlers.onSample({
      timestampMs: now,
      rollDeg: latestRollDeg,
      lateralAccelMps2: latestLatAccel,
      yawRateDegS: latestYawRate,
    });
  };

  const onOrientation = (ev: DeviceOrientationEvent) => {
    // gamma is left-to-right tilt in degrees [-90, 90] in portrait orientation
    if (typeof ev.gamma === "number" && Number.isFinite(ev.gamma)) {
      const screenAngle =
        typeof window.screen?.orientation?.angle === "number" ? window.screen.orientation.angle : 0;
      let roll = ev.gamma;
      if (screenAngle === 90 && typeof ev.beta === "number" && Number.isFinite(ev.beta)) {
        roll = ev.beta;
      } else if (screenAngle === 270 && typeof ev.beta === "number" && Number.isFinite(ev.beta)) {
        roll = -ev.beta;
      }
      if (Math.abs(roll) <= 85) {
        latestRollDeg = Math.round(roll * 10) / 10;
        emitIfReady();
      }
    }
  };

  const onMotion = (ev: DeviceMotionEvent) => {
    const acc = ev.accelerationIncludingGravity;
    if (acc && typeof acc.x === "number" && Number.isFinite(acc.x)) {
      latestLatAccel = Math.round(acc.x * 100) / 100;
    }
    const rot = ev.rotationRate;
    if (rot && typeof rot.alpha === "number" && Number.isFinite(rot.alpha)) {
      latestYawRate = Math.round(rot.alpha * 10) / 10;
    }
    emitIfReady();
  };

  window.addEventListener("deviceorientation", onOrientation, { passive: true });
  window.addEventListener("devicemotion", onMotion, { passive: true });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("deviceorientation", onOrientation);
      window.removeEventListener("devicemotion", onMotion);
    },
  };
}
