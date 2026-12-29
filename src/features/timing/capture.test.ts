import { describe, expect, it, vi } from "vitest";
import { requestScreenWakeLock, startForegroundGps } from "./capture";

describe("foreground GPS capture", () => {
  it("fails closed when not in secure context or geolocation is missing", () => {
    const onQualityError = vi.fn();
    startForegroundGps(
      { armMonoMs: 0, onFix: vi.fn(), onQualityError },
      { isSecureContext: false, geolocation: null, nowMono: () => 0 },
    );
    expect(onQualityError).toHaveBeenCalledWith("insecure");

    onQualityError.mockClear();
    startForegroundGps(
      { armMonoMs: 0, onFix: vi.fn(), onQualityError },
      { isSecureContext: true, geolocation: null, nowMono: () => 0 },
    );
    expect(onQualityError).toHaveBeenCalledWith("unsupported");
  });

  it("emits foreground-only fixes with relative monotonic ms, drops background fixes, and clears watch on stop", () => {
    let successCb: PositionCallback | null = null;
    let errorCb: PositionErrorCallback | null = null;
    let visCb: (() => void) | null = null;
    let hidden = false;
    let now = 1500;

    const clearWatch = vi.fn();
    const watchPosition = vi.fn((ok: PositionCallback, err?: PositionErrorCallback | null) => {
      successCb = ok;
      errorCb = err ?? null;
      return 42;
    });
    const removeVis = vi.fn();
    const onFix = vi.fn();
    const onQualityError = vi.fn();
    const onVisibilityChange = vi.fn();

    const handle = startForegroundGps(
      { armMonoMs: 1000, onFix, onQualityError, onVisibilityChange },
      {
        isSecureContext: true,
        geolocation: { watchPosition, clearWatch },
        nowMono: () => now,
        isHidden: () => hidden,
        addVisibilityListener: (fn) => {
          visCb = fn;
          return removeVis;
        },
      },
    );

    expect(watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 10000,
    });

    // Foreground fix accepted
    successCb!({
      coords: { latitude: -6.535, longitude: 106.85, accuracy: 4.5 } as GeolocationCoordinates,
      timestamp: 1735000001000,
      toJSON: () => ({}),
    });
    expect(onFix).toHaveBeenCalledTimes(1);
    expect(onFix).toHaveBeenCalledWith({
      t_mono_ms: 500,
      t_gps_ms: 1735000001000,
      lat: -6.535,
      lng: 106.85,
      acc_m: 4.5,
    });

    // Backgrounded tab: fix strictly dropped & visibility callback invoked
    hidden = true;
    visCb!();
    expect(onVisibilityChange).toHaveBeenCalledWith(true);
    now = 2500;
    successCb!({
      coords: { latitude: -6.534, longitude: 106.85, accuracy: 4.5 } as GeolocationCoordinates,
      timestamp: 1735000002000,
      toJSON: () => ({}),
    });
    expect(onFix).toHaveBeenCalledTimes(1);

    // Permission denied vs timeout error classification
    errorCb!({ code: 1, message: "denied" } as GeolocationPositionError);
    expect(onQualityError).toHaveBeenCalledWith("denied");
    errorCb!({ code: 3, message: "timeout" } as GeolocationPositionError);
    expect(onQualityError).toHaveBeenCalledWith("lost");

    handle.stop();
    expect(clearWatch).toHaveBeenCalledWith(42);
    expect(removeVis).toHaveBeenCalledTimes(1);
  });

  it("handles Wake Lock supported, unsupported, and denied gracefully", async () => {
    const unsupported = await requestScreenWakeLock({});
    expect(unsupported).toMatchObject({ supported: false, active: false });

    const release = vi.fn(async () => undefined);
    const active = await requestScreenWakeLock({
      wakeLock: { request: vi.fn(async () => ({ release })) },
    });
    expect(active).toMatchObject({ supported: true, active: true });
    await active.release();
    expect(release).toHaveBeenCalledTimes(1);

    const denied = await requestScreenWakeLock({
      wakeLock: { request: vi.fn(async () => { throw new Error("NotAllowedError"); }) },
    });
    expect(denied).toMatchObject({ supported: true, active: false });
  });
});
