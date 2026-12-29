import type { DiscoveryOrigin } from "./types";

/**
 * Dedicated one-shot foreground device GPS reader for Phase 7 nearby discovery (ADR 0018).
 * Deliberately separate from src/features/arrival/location.ts (which stays untouched for check-in).
 *
 * Rules:
 *  - One-shot navigator.geolocation.getCurrentPosition ONLY. Never watchPosition, never background tracking.
 *  - Exact coordinates are returned for in-memory use only; never persisted to storage, cookies, URLs, or logs.
 *  - Fails closed on insecure context, unsupported API, permission denial, timeout, unavailability, or malformed coordinates.
 */
export type LocationFailureReason = "unsupported" | "insecure" | "denied" | "unavailable" | "timeout";

export type DiscoveryLocationReading =
  | { ok: true; origin: DiscoveryOrigin }
  | { ok: false; reason: LocationFailureReason };

export type DiscoveryLocationReader = () => Promise<DiscoveryLocationReading>;

const DEFAULT_TIMEOUT_MS = 15_000;

function validCoords(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function readDiscoveryLocationOnce(opts?: { timeoutMs?: number; now?: () => number }): Promise<DiscoveryLocationReading> {
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return Promise.resolve({ ok: false, reason: "insecure" });
  }
  if (typeof navigator === "undefined" || !navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== "function") {
    return Promise.resolve({ ok: false, reason: "unsupported" });
  }
  const timeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const clock = opts?.now ?? Date.now;
  return new Promise((resolve) => {
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          if (!validCoords(lat, lng)) {
            resolve({ ok: false, reason: "unavailable" });
            return;
          }
          resolve({ ok: true, origin: { lat, lng, acquiredAt: clock() } });
        },
        (err) => {
          const code = typeof err?.code === "number" ? err.code : 2;
          resolve({ ok: false, reason: code === 1 ? "denied" : code === 3 ? "timeout" : "unavailable" });
        },
        { enableHighAccuracy: false, timeout, maximumAge: 0 },
      );
    } catch {
      resolve({ ok: false, reason: "unavailable" });
    }
  });
}
