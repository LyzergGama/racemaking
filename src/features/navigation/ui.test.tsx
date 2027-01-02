// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import type { LiveSessionClient } from "@/features/live-session/client";
import type { NavApiResult, NavigationApiClient } from "./client";
import type { NavigationGpsCallbacks, NavigationGpsHandle, NavigationWakeLockHandle } from "./gps";
import { NavigationScreen } from "./NavigationScreen";
import type { LivePosition, NavigationDestination, NavigationRoute } from "./types";

const DEST: NavigationDestination = {
  label: "Sirkuit Internasional Sentul, Bogor",
  lat: -6.53,
  lng: 106.855,
  source: "photon",
  placeId: "sentul-1",
};

const ROUTE_A: NavigationRoute = {
  provider: "osrm",
  profile: "motorcycle",
  avoidTolls: true,
  tollAvoidanceEnforced: true,
  distanceM: 1105,
  durationS: 120,
  coordinates: [
    [106.85, -6.535],
    [106.8525, -6.535],
    [106.855, -6.535],
    [106.855, -6.5325],
    [106.855, -6.53],
  ],
  steps: [
    {
      index: 0,
      maneuverType: "depart",
      modifier: "straight",
      roadName: "Jl. Alternatif Sentul",
      instruction: "",
      distanceM: 552,
      durationS: 60,
      location: [106.85, -6.535],
      bearingAfterDeg: 90,
      exitNumber: null,
      geometryIndex: 0,
    },
    {
      index: 1,
      maneuverType: "turn",
      modifier: "left",
      roadName: "Jl. MH Thamrin",
      instruction: "",
      distanceM: 553,
      durationS: 60,
      location: [106.855, -6.535],
      bearingAfterDeg: 0,
      exitNumber: null,
      geometryIndex: 2,
    },
    {
      index: 2,
      maneuverType: "arrive",
      modifier: null,
      roadName: "Sirkuit Sentul",
      instruction: "",
      distanceM: 0,
      durationS: 0,
      location: [106.855, -6.53],
      bearingAfterDeg: null,
      exitNumber: null,
      geometryIndex: 4,
    },
  ],
  fetchedAtMs: 1_700_000_000_000,
};

const ROUTE_REROUTED: NavigationRoute = {
  provider: "osrm",
  profile: "motorcycle",
  avoidTolls: true,
  tollAvoidanceEnforced: true,
  distanceM: 980,
  durationS: 95,
  coordinates: [
    [106.8525, -6.5365],
    [106.855, -6.5365],
    [106.855, -6.53],
  ],
  steps: [
    {
      index: 0,
      maneuverType: "depart",
      modifier: "straight",
      roadName: "Jl. Raya Babakan",
      instruction: "",
      distanceM: 280,
      durationS: 30,
      location: [106.8525, -6.5365],
      bearingAfterDeg: 90,
      exitNumber: null,
      geometryIndex: 0,
    },
    {
      index: 1,
      maneuverType: "turn",
      modifier: "right",
      roadName: "Jl. Baru Sirkuit",
      instruction: "",
      distanceM: 700,
      durationS: 65,
      location: [106.855, -6.5365],
      bearingAfterDeg: 0,
      exitNumber: null,
      geometryIndex: 1,
    },
    {
      index: 2,
      maneuverType: "arrive",
      modifier: null,
      roadName: "Sirkuit Sentul",
      instruction: "",
      distanceM: 0,
      durationS: 0,
      location: [106.855, -6.53],
      bearingAfterDeg: null,
      exitNumber: null,
      geometryIndex: 2,
    },
  ],
  fetchedAtMs: 1_700_000_010_000,
};

function makeFix(lng: number, lat: number, monoMs: number, speedMps = 12, headingDeg = 90): LivePosition {
  return {
    lat,
    lng,
    accuracyM: 6,
    headingDeg,
    speedMps,
    timestampMs: 1_700_000_000_000 + monoMs,
    monoMs,
  };
}

function wrap(ui: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("NavigationScreen UI integration & acceptance regression suite", () => {
  it("shows GPS permission denied alert and allows retrying GPS", async () => {
    const user = userEvent.setup();
    let gpsStarts = 0;
    let activeCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsStarts += 1;
      activeCb = cb;
      if (gpsStarts === 1) {
        cb.onSignalError("denied");
      }
      return { stop: vi.fn() };
    };

    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
    };

    wrap(<NavigationScreen provider={null} apiClient={apiClient} gpsStarter={gpsStarter} />);
    expect(screen.getAllByText(/Izin GPS ditolak/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /Coba lagi GPS/i }));
    expect(gpsStarts).toBe(2);

    act(() => {
      activeCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });
    expect(screen.getByText(/GPS ±6 m/i)).toBeTruthy();
  });

  it("handles full navigation lifecycle: search, preview, mode switch, turn-by-turn, automatic rerouting, Wake Lock, and arrival", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    };

    const wakeRelease = vi.fn(async () => undefined);
    const wakeLockRequester = vi.fn(
      async (): Promise<NavigationWakeLockHandle> => ({
        supported: true,
        active: true,
        release: wakeRelease,
      }),
    );

    let routeCall = 0;
    const calculateRoute = vi.fn(async (req: Parameters<NavigationApiClient["calculateRoute"]>[0]) => {
      routeCall += 1;
      if (routeCall >= 3) {
        return { ok: true as const, data: ROUTE_REROUTED };
      }
      return {
        ok: true as const,
        data: { ...ROUTE_A, profile: req.profile, avoidTolls: req.avoidTolls },
      };
    });

    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [DEST] })),
      calculateRoute,
    };

    wrap(
      <NavigationScreen
        provider={null}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        wakeLockRequester={wakeLockRequester}
      />,
    );

    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });
    expect(screen.getByText(/GPS ±6 m/i)).toBeTruthy();

    const input = screen.getByRole("textbox", { name: /Cari tujuan/i });
    await user.type(input, "Sentul");
    await user.click(screen.getByRole("button", { name: /^CARI$/i }));

    const resultBtn = await screen.findByRole("button", { name: /Sirkuit Internasional Sentul/i });
    await user.click(resultBtn);

    await waitFor(() => {
      expect(screen.getByTestId("preview-distance").textContent).toBe("1,1 km");
    });
    expect(screen.getByTestId("preview-duration").textContent).toBe("2 mnt");
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /Mobil/i }));
    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledTimes(2);
    });
    expect(calculateRoute).toHaveBeenLastCalledWith(
      expect.objectContaining({ profile: "car", avoidTolls: false }),
      expect.any(AbortSignal),
    );

    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(wakeLockRequester).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kiri ke Jl. MH Thamrin");
    expect(screen.getByTestId("nav-speed-kmh").textContent).toBe("43");

    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.535, 3000, 15, 90), "locked");
    });
    expect(screen.getByTestId("nav-speed-kmh").textContent).toBe("54");

    // Deviate > 150 m off-route for >= 4 s -> automatic rerouting to ROUTE_REROUTED
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.5365, 5000, 12, 180), "locked");
    });
    act(() => {
      gpsCb!.onPosition(makeFix(106.8526, -6.5365, 9500, 12, 90), "locked");
    });

    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kanan ke Jl. Baru Sirkuit");
    });

    // Advance along rerouted path then arrive within 35 m -> arrival & Wake Lock release
    act(() => {
      gpsCb!.onPosition(makeFix(106.855, -6.5335, 20_000, 12, 0), "locked");
    });
    act(() => {
      gpsCb!.onPosition(makeFix(106.855, -6.53005, 30_000, 3, 0), "locked");
    });
    expect(screen.getByText(/TIBA DI TUJUAN/i)).toBeTruthy();
    expect(wakeRelease).toHaveBeenCalledTimes(1);
  });

  it("shows explicit warnings for unsupported motorcycle routing and unenforced toll avoidance, and supports Stop vs Cancel", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    };
    const wakeRelease = vi.fn(async () => undefined);
    const wakeLockRequester = vi.fn(
      async (): Promise<NavigationWakeLockHandle> => ({
        supported: true,
        active: true,
        release: wakeRelease,
      }),
    );

    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [DEST] })),
      calculateRoute: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, code: "motorcycle_profile_unsupported" })
        .mockResolvedValueOnce({ ok: true, data: { ...ROUTE_A, tollAvoidanceEnforced: false } })
        .mockResolvedValueOnce({
          ok: true,
          data: { ...ROUTE_A, profile: "motor_scooter", avoidTolls: true, hasToll: true, tollAvoidanceEnforced: false },
        }),
    };

    wrap(
      <NavigationScreen
        provider={null}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        wakeLockRequester={wakeLockRequester}
      />,
    );

    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });

    await user.type(screen.getByRole("textbox", { name: /Cari tujuan/i }), "Sentul");
    await user.click(screen.getByRole("button", { name: /^CARI$/i }));
    await user.click(await screen.findByRole("button", { name: /Sirkuit Internasional Sentul/i }));

    expect(await screen.findByText(/belum menyediakan profil khusus sepeda motor/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Coba hitung ulang/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeTruthy();
    });
    // Honest warning because tollAvoidanceEnforced === false
    expect(screen.getByText(/tidak mendukung atau tidak mengonfirmasi filter hindari tol/i)).toBeTruthy();

    // Switch to Skutik (motor_scooter) -> defaults avoidTolls:true and surfaces explicit routeContainsTollWarning when hasToll:true
    await user.click(screen.getByRole("button", { name: /Skutik/i }));
    await waitFor(() => {
      expect(apiClient.calculateRoute).toHaveBeenCalledWith(
        expect.objectContaining({ profile: "motor_scooter", avoidTolls: true }),
        expect.any(AbortSignal),
      );
    });
    expect(screen.getByText(/rute yang dikembalikan masih melewati jalan tol/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(screen.getByText(/rute yang dikembalikan masih melewati jalan tol/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Hentikan/i }));
    expect(wakeRelease).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    await user.click(screen.getByRole("button", { name: /^Batal$/i }));
    expect(screen.getByRole("textbox", { name: /Cari tujuan/i })).toBeTruthy();
  });

  it("prevents stale preview responses, cancels in-flight reroutes on return to original route, pauses on permanent failure, and re-acquires Wake Lock after external release", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    };

    let externalWakeRelease: (() => void) | undefined;
    const wakeLockRequester = vi.fn(
      async (_nav: unknown, onExtRel?: () => void): Promise<NavigationWakeLockHandle> => {
        externalWakeRelease = onExtRel;
        return { supported: true, active: true, release: vi.fn(async () => undefined) };
      },
    );

    // Deferred resolvers to simulate out-of-order network responses!
    let resolveSlowFirstRoute!: (v: NavApiResult<NavigationRoute>) => void;
    let resolveSlowReroute!: (v: NavApiResult<NavigationRoute>) => void;
    let callIdx = 0;

    const calculateRoute = vi.fn(async (req: Parameters<NavigationApiClient["calculateRoute"]>[0]) => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<NavApiResult<NavigationRoute>>((resolve) => {
          resolveSlowFirstRoute = resolve;
        });
      }
      if (callIdx === 2) {
        // Newer car route resolves fast BEFORE older motorcycle route!
        return { ok: true as const, data: { ...ROUTE_A, profile: req.profile, distanceM: 2200 } };
      }
      if (callIdx === 3) {
        // Slow in-flight reroute that should be cancelled when rider returns to original route!
        return new Promise<NavApiResult<NavigationRoute>>((resolve) => {
          resolveSlowReroute = resolve;
        });
      }
      // Subsequent reroute returns permanent no_route_found -> pauses auto-rerouting & preserves active route
      return { ok: false as const, code: "no_route_found" as const };
    });

    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [DEST] })),
      calculateRoute,
    };

    wrap(
      <NavigationScreen
        provider={null}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        wakeLockRequester={wakeLockRequester}
      />,
    );

    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });

    await user.type(screen.getByRole("textbox", { name: /Cari tujuan/i }), "Sentul");
    await user.click(screen.getByRole("button", { name: /^CARI$/i }));
    await user.click(await screen.findByRole("button", { name: /Sirkuit Internasional Sentul/i }));

    // Immediately switch to Mobil before call #1 resolves -> call #2 resolves with 2,2 km
    await user.click(screen.getByRole("button", { name: /Mobil/i }));
    await waitFor(() => {
      expect(screen.getByTestId("preview-distance").textContent).toBe("2,2 km");
    });

    // Now stale call #1 resolves with 1,1 km -> MUST NOT overwrite newer 2,2 km route!
    await act(async () => {
      resolveSlowFirstRoute({ ok: true, data: ROUTE_A });
    });
    expect(screen.getByTestId("preview-distance").textContent).toBe("2,2 km");

    // Start navigation -> Wake Lock acquired
    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(wakeLockRequester).toHaveBeenCalledTimes(1);

    // Simulate OS externally releasing Wake Lock -> state updates, then visibility return re-acquires it!
    act(() => {
      externalWakeRelease?.();
    });
    expect(screen.getByText(/Wake Lock tidak aktif/i)).toBeTruthy();

    act(() => {
      gpsCb!.onVisibilityChange?.(false);
    });
    await waitFor(() => {
      expect(wakeLockRequester).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText(/Browser kembali ke depan/i)).toBeTruthy();

    // Go off-route -> call #3 in flight ("Menghitung ulang rute…")
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.5365, 5000, 12, 180), "locked");
      gpsCb!.onPosition(makeFix(106.8526, -6.5365, 9500, 12, 90), "locked");
    });
    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledTimes(3);
    });
    expect(screen.getByText(/Menghitung ulang rute/i)).toBeTruthy();

    // Rider immediately returns onto original route (2 fixes on-route) -> cancels in-flight reroute!
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.535, 11_000, 12, 90), "locked");
      gpsCb!.onPosition(makeFix(106.8528, -6.535, 12_000, 12, 90), "locked");
    });
    expect(screen.queryByText(/Menghitung ulang rute/i)).toBeNull();

    // Late stale response from cancelled call #3 arrives -> MUST NOT replace original route!
    await act(async () => {
      resolveSlowReroute({ ok: true, data: ROUTE_REROUTED });
    });
    expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kiri ke Jl. MH Thamrin");

    // Go off-route again after cooldown -> call #4 fails with permanent no_route_found -> preserves active route & pauses auto-reroute
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.5368, 25_000, 12, 180), "locked");
      gpsCb!.onPosition(makeFix(106.8526, -6.5368, 29_500, 12, 90), "locked");
    });
    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledTimes(4);
    });
    await waitFor(() => {
      expect(screen.getByText(/Hitung ulang otomatis dijeda/i)).toBeTruthy();
    });
    // Original active route instruction stays intact!
    expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kiri ke Jl. MH Thamrin");
  });

  it("preloads authorized session destination without auto-activating GPS until user explicitly starts, then routes and navigates", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = vi.fn((cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    });
    const calculateRoute = vi.fn(async (req: Parameters<NavigationApiClient["calculateRoute"]>[0]) => ({
      ok: true as const,
      data: { ...ROUTE_A, profile: req.profile, avoidTolls: req.avoidTolls },
    }));
    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
      calculateRoute,
    };
    const wakeLockRequester = vi.fn(
      async (): Promise<NavigationWakeLockHandle> => ({
        supported: true,
        active: true,
        release: vi.fn(async () => undefined),
      }),
    );

    const sessionTarget = {
      sessionId: "11111111-1111-4111-8111-111111111111",
      role: "participant" as const,
      sessionTitle: "Sentul Track Session",
      backHref: "/sessions/joined/11111111-1111-4111-8111-111111111111",
      endsAt: "2099-01-01T00:00:00Z",
      serverNow: Date.parse("2026-12-30T10:00:00Z"),
      source: "venue" as const,
      defaultVehicleMode: "car" as const,
      destination: {
        label: "Sirkuit Internasional Sentul · Sentul Track Session",
        lat: -6.53,
        lng: 106.855,
        source: "session_venue",
      },
    };

    wrap(
      <NavigationScreen
        provider={null}
        initialSessionTarget={sessionTarget}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        wakeLockRequester={wakeLockRequester}
      />,
    );

    // 1. Preloaded destination shown, GPS MUST NOT be automatically activated, route MUST NOT be requested, Wake Lock MUST NOT be acquired
    expect(screen.getByText(/TUJUAN SESI · VENUE TERVERIFIKASI/i)).toBeTruthy();
    expect(screen.getByText("Sirkuit Internasional Sentul · Sentul Track Session")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Kembali ke sesi/i }).getAttribute("href")).toBe(sessionTarget.backHref);
    expect(gpsStarter).not.toHaveBeenCalled();
    expect(calculateRoute).not.toHaveBeenCalled();
    expect(wakeLockRequester).not.toHaveBeenCalled();

    // Switching mode before activating GPS must NOT activate GPS or request routes
    await user.click(screen.getByRole("button", { name: /^Motor$/i }));
    expect(gpsStarter).not.toHaveBeenCalled();
    expect(calculateRoute).not.toHaveBeenCalled();

    // 2. User explicitly clicks "AKTIFKAN GPS & HITUNG RUTE" -> GPS activates
    await user.click(screen.getByRole("button", { name: /AKTIFKAN GPS & HITUNG RUTE/i }));
    expect(gpsStarter).toHaveBeenCalledTimes(1);
    expect(wakeLockRequester).not.toHaveBeenCalled();

    // 3. First GPS fix triggers route calculation to exact preloaded session coordinates
    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });
    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: { lat: -6.535, lng: 106.85 },
          destination: { lat: -6.53, lng: 106.855 },
          profile: "motorcycle",
          avoidTolls: true,
        }),
        expect.any(AbortSignal),
      );
    });

    // 4. Active turn-by-turn guidance ONLY starts after user explicitly clicks MULAI NAVIGASI
    await user.click(await screen.findByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(wakeLockRequester).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kiri ke Jl. MH Thamrin");
  });

  it("handles GPS permission denial cleanly after explicit start on a preloaded session", async () => {
    const user = userEvent.setup();
    const gpsStarter = vi.fn((cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      cb.onSignalError("denied");
      return { stop: vi.fn() };
    });
    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
    };

    wrap(
      <NavigationScreen
        provider={null}
        initialSessionTarget={{
          sessionId: "11111111-1111-4111-8111-111111111111",
          role: "organizer",
          sessionTitle: "Morning Convoy",
          backHref: "/sessions/11111111-1111-4111-8111-111111111111",
          endsAt: "2099-01-01T00:00:00Z",
          serverNow: Date.parse("2026-12-30T10:00:00Z"),
          source: "meeting_point",
          destination: {
            label: "Morning Convoy · Rest Area KM 38",
            lat: -6.535,
            lng: 106.85,
            source: "session_meeting_point",
          },
        }}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
      />,
    );

    expect(gpsStarter).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /AKTIFKAN GPS & HITUNG RUTE/i }));
    expect(gpsStarter).toHaveBeenCalledTimes(1);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/Izin GPS ditolak/i);
    expect(screen.getAllByRole("button", { name: /Coba lagi GPS/i }).length).toBeGreaterThanOrEqual(1);
  });

  it("shows fail-closed session access errors without activating GPS or leaking coordinates", () => {
    const gpsStarter = vi.fn();
    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
    };

    const { rerender } = wrap(
      <NavigationScreen
        provider={null}
        initialSessionError={{ reason: "unauthorized" }}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
      />,
    );
    expect(gpsStarter).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/Akses tujuan sesi tidak tersedia/i);
    expect(screen.queryByRole("link", { name: /Kembali ke sesi/i })).toBeNull();

    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationScreen
          key="missing"
          provider={null}
          initialSessionError={{
            reason: "missing_destination",
            backHref: "/sessions/11111111-1111-4111-8111-111111111111",
          }}
          apiClient={apiClient}
          gpsStarter={gpsStarter}
        />
      </NextIntlClientProvider>,
    );
    expect(gpsStarter).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/Tujuan sesi belum tersedia/i);
    expect(screen.getByRole("link", { name: /Kembali ke sesi/i })).toBeTruthy();
  });

  it("drops preloaded private session destination immediately when ends_at passes on the server clock", () => {
    vi.useFakeTimers();
    try {
      const gpsStarter = vi.fn();
      const apiClient: NavigationApiClient = {
        searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
        calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
      };
      const endsAt = "2026-12-30T10:00:05Z";
      const serverNow = Date.parse("2026-12-30T10:00:03Z");

      wrap(
        <NavigationScreen
          provider={null}
          initialSessionTarget={{
            sessionId: "11111111-1111-4111-8111-111111111111",
            role: "participant",
            sessionTitle: "Private Night Meet",
            backHref: "/sessions/joined/11111111-1111-4111-8111-111111111111",
            endsAt,
            serverNow,
            source: "meeting_point",
            destination: {
              label: "Private Night Meet",
              lat: -6.535,
              lng: 106.85,
              source: "session_meeting_point",
            },
          }}
          apiClient={apiClient}
          gpsStarter={gpsStarter}
        />,
      );

      expect(screen.getByText("Private Night Meet")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.queryByText("Private Night Meet")).toBeNull();
      expect(screen.getByRole("alert").textContent).toMatch(/Akses tujuan sesi sudah berakhir/i);
      expect(gpsStarter).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Live Session: keeps location sharing OFF by default, opens roster, displays vehicle details, and toggles opt-in sharing", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    };
    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [] })),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
    };

    const upsertLiveLocation = vi.fn(async () => ({ ok: true }));
    const stopLiveLocation = vi.fn(async () => undefined);
    const liveSessionClient: LiveSessionClient = {
      getSessionRoster: vi.fn(async () => ({
        failed: false,
        roster: {
          session_id: "11111111-1111-4111-8111-111111111111",
          status: "in_progress",
          session_kind: "group_ride",
          ends_at: "2099-01-01T00:00:00Z",
          server_now: new Date().toISOString(),
          is_organizer: false,
          organizer: {
            user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            role: "organizer" as const,
            username: "org_sentul",
            alias: "Org Sentul",
            is_me: false,
            vehicle_snapshot: null,
            is_sharing: false,
            live_location: null,
          },
          participants: [
            {
              participant_id: "44444444-4444-4444-8444-444444444444",
              user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              role: "participant" as const,
              username: "budi_r",
              alias: "Budi Rider",
              is_me: false,
              arrival_verified: false,
              vehicle_id: "33333333-3333-4333-8333-333333333333",
              vehicle_snapshot: {
                id: "33333333-3333-4333-8333-333333333333",
                kind: "motorcycle" as const,
                make: "Kawasaki",
                model: "ZX-25R",
                year: 2024,
                label: "2024 Kawasaki ZX-25R",
                cover_photo_path: null,
              },
              is_sharing: true,
              live_location: {
                lat: -6.533,
                lng: 106.854,
                accuracy_m: 7,
                heading_deg: 45,
                speed_mps: 14,
                route_progress_m: 620,
                off_route_distance_m: 2,
                is_off_route: false,
                is_behind: false,
                is_stationary: false,
                fix_recorded_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            },
          ],
        },
      })),
      upsertLiveLocation,
      stopLiveLocation,
      reportRouteAlert: vi.fn(async () => ({ sent: false })),
      signVehiclePhotos: vi.fn(async () => new Map()),
      subscribeLiveLocations: vi.fn(() => () => undefined),
    };

    wrap(
      <NavigationScreen
        provider={null}
        initialSessionTarget={{
          sessionId: "11111111-1111-4111-8111-111111111111",
          role: "participant",
          sessionTitle: "Morning Ride Sentul",
          backHref: "/sessions/joined/11111111-1111-4111-8111-111111111111",
          endsAt: "2099-01-01T00:00:00Z",
          serverNow: Date.parse("2026-12-30T10:00:00Z"),
          source: "meeting_point",
          destination: {
            label: "Sirkuit Sentul",
            lat: -6.53,
            lng: 106.855,
            source: "session_meeting_point",
          },
          plannedRouteCoords: ROUTE_A.coordinates,
        }}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        liveSessionClient={liveSessionClient}
      />,
    );

    const shareToggle = await screen.findByTestId("live-sharing-toggle");
    expect(shareToggle.getAttribute("aria-pressed")).toBe("false");
    expect(upsertLiveLocation).not.toHaveBeenCalled();

    // Open roster and tap teammate to view Garage vehicle snapshot details
    await user.click(screen.getByTestId("live-roster-toggle"));
    const teammateBtn = await screen.findByRole("button", { name: /Budi Rider/i });
    await user.click(teammateBtn);
    expect(await screen.findByText(/Kawasaki ZX-25R/i)).toBeTruthy();

    // Explicitly opt-in to sharing: stale fix (>20s old) must NOT publish, fresh fix publishes
    await user.click(shareToggle);
    expect(shareToggle.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(gpsCb).not.toBeNull());
    act(() => {
      gpsCb!.onPosition(makeFix(106.851, -6.535, 2000), "locked");
    });
    expect(upsertLiveLocation).not.toHaveBeenCalled();

    act(() => {
      gpsCb!.onPosition({ ...makeFix(106.851, -6.535, 3000), timestampMs: Date.now() }, "locked");
    });
    await waitFor(() => expect(upsertLiveLocation).toHaveBeenCalledTimes(1));

    // Opt-out immediately stops sharing
    await user.click(shareToggle);
    await waitFor(() => expect(stopLiveLocation).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111"));
  });

  it("Drive Telemetry: replaces Stop with Finish when approaching destination, never auto-saves on arrival, and persists on explicit Finish", async () => {
    const user = userEvent.setup();
    let gpsCb: NavigationGpsCallbacks | null = null;
    const gpsStarter = (cb: NavigationGpsCallbacks): NavigationGpsHandle => {
      gpsCb = cb;
      return { stop: vi.fn() };
    };
    const apiClient: NavigationApiClient = {
      searchDestinations: vi.fn(async () => ({ ok: true as const, data: [DEST] })),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: ROUTE_A })),
    };
    const driveSaver = vi.fn(async () => ({
      ok: true as const,
      driveId: "99999999-9999-4999-8999-999999999999",
    }));

    wrap(
      <NavigationScreen
        provider={null}
        apiClient={apiClient}
        gpsStarter={gpsStarter}
        driveSaver={driveSaver}
      />,
    );

    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000, 0, 90), "locked");
    });

    await user.type(screen.getByRole("textbox", { name: /Cari tujuan/i }), "Sentul");
    await user.click(screen.getByRole("button", { name: /^CARI$/i }));
    await user.click(await screen.findByRole("button", { name: /Sirkuit Internasional Sentul/i }));

    await waitFor(() => expect(screen.getByTestId("preview-distance")).toBeTruthy());

    // Start explicit navigation drive (telemetry opt-in checkbox is enabled by default)
    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(screen.getByTestId("nav-telemetry-recording-badge")).toBeTruthy();
    expect(screen.queryByTestId("nav-finish-drive")).toBeNull();
    expect(screen.getByRole("button", { name: /Hentikan/i })).toBeTruthy();

    // Advance raw GPS along route: mid-route (>150m away) still shows Stop
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.535, 20_000, 15, 90), "locked");
    });
    expect(screen.queryByTestId("nav-finish-drive")).toBeNull();

    // Approach within ~110m of destination (-6.531, 106.855): Finish replaces Stop
    act(() => {
      gpsCb!.onPosition(makeFix(106.855, -6.531, 45_000, 12, 0), "locked");
    });
    const finishBtn = await screen.findByTestId("nav-finish-drive");
    expect(finishBtn).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Hentikan/i })).toBeNull();

    // Even when arriving directly at destination, Finish is NEVER automatic
    act(() => {
      gpsCb!.onPosition(makeFix(106.855, -6.53, 55_000, 2, 0), "locked");
    });
    expect(driveSaver).not.toHaveBeenCalled();
    expect(screen.queryByTestId("drive-summary-modal")).toBeNull();

    // Explicit user-triggered Finish calculates, displays modal, and saves summary
    await user.click(screen.getByTestId("nav-finish-drive"));
    expect(await screen.findByTestId("drive-summary-modal")).toBeTruthy();
    await waitFor(() => expect(driveSaver).toHaveBeenCalledTimes(1));
  });
});

