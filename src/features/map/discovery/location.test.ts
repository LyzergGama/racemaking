// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readDiscoveryLocationOnce } from "./location";
import { ensureDiscoveryOrigin, getOriginState, refreshDiscoveryOrigin, resetDiscoveryOriginForTests } from "./originStore";

const origGeolocation = navigator.geolocation;
const origSecure = window.isSecureContext;

function mockGeo(impl: Partial<Geolocation> | undefined) {
  Object.defineProperty(navigator, "geolocation", { value: impl, configurable: true });
}
function mockSecure(v: boolean) {
  Object.defineProperty(window, "isSecureContext", { value: v, configurable: true });
}

afterEach(() => {
  mockGeo(origGeolocation);
  mockSecure(origSecure);
  resetDiscoveryOriginForTests();
  vi.restoreAllMocks();
});

describe("readDiscoveryLocationOnce", () => {
  it("fails closed as insecure when not in a secure context without touching geolocation", async () => {
    const getCurrentPosition = vi.fn();
    mockSecure(false);
    mockGeo({ getCurrentPosition });
    expect(await readDiscoveryLocationOnce()).toEqual({ ok: false, reason: "insecure" });
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("fails closed as unsupported when geolocation is missing", async () => {
    mockSecure(true);
    mockGeo(undefined);
    expect(await readDiscoveryLocationOnce()).toEqual({ ok: false, reason: "unsupported" });
  });

  it("reads one-shot foreground position via getCurrentPosition and never calls watchPosition", async () => {
    mockSecure(true);
    const watchPosition = vi.fn();
    const getCurrentPosition = vi.fn((ok: PositionCallback, _err?: PositionErrorCallback | null, _opts?: PositionOptions) => {
      ok({ coords: { latitude: -6.2, longitude: 106.82 } } as GeolocationPosition);
    });
    mockGeo({ getCurrentPosition, watchPosition });

    const r = await readDiscoveryLocationOnce({ now: () => 42_000 });
    expect(r).toEqual({ ok: true, origin: { lat: -6.2, lng: 106.82, acquiredAt: 42_000 } });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition.mock.calls[0][2]).toEqual({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 0 });
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it("maps permission denied, timeout, unavailable, and malformed coordinates cleanly", async () => {
    mockSecure(true);
    for (const [code, expected] of [[1, "denied"], [2, "unavailable"], [3, "timeout"]] as const) {
      mockGeo({ getCurrentPosition: (_ok, err) => err?.({ code } as GeolocationPositionError) });
      expect(await readDiscoveryLocationOnce()).toEqual({ ok: false, reason: expected });
    }
    mockGeo({ getCurrentPosition: (ok) => ok({ coords: { latitude: NaN, longitude: 106.82 } } as GeolocationPosition) });
    expect(await readDiscoveryLocationOnce()).toEqual({ ok: false, reason: "unavailable" });
    mockGeo({ getCurrentPosition: (ok) => ok({ coords: { latitude: 95, longitude: 106.82 } } as GeolocationPosition) });
    expect(await readDiscoveryLocationOnce()).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("originStore (in-memory only)", () => {
  it("keeps origin in memory only, reuses it on ensure, and replaces it on refresh", async () => {
    const lsSet = vi.spyOn(Storage.prototype, "setItem");
    let seq = 0;
    const reader = vi.fn(async () => ({ ok: true as const, origin: { lat: -6.2 - seq * 0.1, lng: 106.82, acquiredAt: ++seq * 1000 } }));

    expect(getOriginState().status).toBe("idle");
    const first = await ensureDiscoveryOrigin(reader);
    expect(first.ok).toBe(true);
    expect(getOriginState()).toEqual({ status: "ready", origin: { lat: -6.2, lng: 106.82, acquiredAt: 1000 }, reason: null });

    // ensure reuses the active in-memory origin without a second GPS call
    const reused = await ensureDiscoveryOrigin(reader);
    expect(reused).toEqual(first);
    expect(reader).toHaveBeenCalledTimes(1);

    // refresh obtains a fresh one-shot GPS reading
    const refreshed = await refreshDiscoveryOrigin(reader);
    expect(refreshed.ok).toBe(true);
    expect(reader).toHaveBeenCalledTimes(2);
    expect(getOriginState().origin?.acquiredAt).toBe(2000);
    expect(lsSet).not.toHaveBeenCalled();
  });

  it("fails closed (clears origin to null) when GPS fails on entry or refresh", async () => {
    const okReader = vi.fn(async () => ({ ok: true as const, origin: { lat: -6.2, lng: 106.82, acquiredAt: 1000 } }));
    const failReader = vi.fn(async () => ({ ok: false as const, reason: "denied" as const }));

    await ensureDiscoveryOrigin(okReader);
    expect(getOriginState().status).toBe("ready");

    await refreshDiscoveryOrigin(failReader);
    expect(getOriginState()).toEqual({ status: "error", origin: null, reason: "denied" });
  });
});
