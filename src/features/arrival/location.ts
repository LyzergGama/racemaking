/**
 * ONE foreground position reading, only when the rider presses the check-in button. No watchPosition, no background use, nothing kept.
 * The browser shows its own permission prompt on the first call.
 */
export type Reading = { ok: true; lat: number; lng: number; accuracy: number } | { ok: false; reason: "unsupported" | "insecure" | "denied" | "unavailable" | "timeout" };

export function readPositionOnce(): Promise<Reading> {
  if (typeof window !== "undefined" && window.isSecureContext === false) return Promise.resolve({ ok: false, reason: "insecure" });
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve({ ok: false, reason: "unsupported" });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => resolve({ ok: false, reason: e.code === 1 ? "denied" : e.code === 3 ? "timeout" : "unavailable" }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}
