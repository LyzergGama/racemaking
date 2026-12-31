/**
 * Dedicated one-shot foreground device GPS reader for A-to-B route creation origin capture.
 *
 * Security & privacy rules:
 *  - Invoked ONLY when the user explicitly selects "Current Location" as the route starting point.
 *  - Uses one-shot `navigator.geolocation.getCurrentPosition` ONLY — NEVER `watchPosition` or background tracking.
 *  - Captures origin coordinates once at creation time; NEVER silently substitutes a fake location on denial/failure.
 *  - Isolated from Phase 7 discovery (`src/features/map/discovery/location.ts`) and check-in (`src/features/arrival/location.ts`).
 */

export type RouteOriginLocationFailure = "unsupported" | "insecure" | "denied" | "unavailable" | "timeout";

export type RouteOriginLocationResult =
  | { ok: true; lat: number; lng: number; accuracyM: number | null }
  | { ok: false; reason: RouteOriginLocationFailure };

export type RouteOriginLocationReader = () => Promise<RouteOriginLocationResult>;

const DEFAULT_TIMEOUT_MS = 15_000;

function validLatLng(lat: unknown, lng: unknown): lat is number {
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

export function readRouteOriginLocationOnce(opts?: { timeoutMs?: number }): Promise<RouteOriginLocationResult> {
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return Promise.resolve({ ok: false, reason: "insecure" });
  }
  if (
    typeof navigator === "undefined" ||
    !navigator.geolocation ||
    typeof navigator.geolocation.getCurrentPosition !== "function"
  ) {
    return Promise.resolve({ ok: false, reason: "unsupported" });
  }

  const timeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos?.coords?.latitude;
          const lng = pos?.coords?.longitude;
          if (!validLatLng(lat, lng)) {
            resolve({ ok: false, reason: "unavailable" });
            return;
          }
          const rawAcc = pos?.coords?.accuracy;
          const accuracyM = typeof rawAcc === "number" && Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;
          resolve({ ok: true, lat, lng, accuracyM });
        },
        (err) => {
          const code = typeof err?.code === "number" ? err.code : 2;
          resolve({
            ok: false,
            reason: code === 1 ? "denied" : code === 3 ? "timeout" : "unavailable",
          });
        },
        { enableHighAccuracy: true, timeout, maximumAge: 0 },
      );
    } catch {
      resolve({ ok: false, reason: "unavailable" });
    }
  });
}
