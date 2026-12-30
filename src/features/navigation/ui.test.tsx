// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import type { NavigationApiClient } from "./client";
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

describe("NavigationScreen UI integration", () => {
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
      // 3rd call is the automatic reroute after going off-route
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

    // 1. Lock live GPS position
    act(() => {
      gpsCb!.onPosition(makeFix(106.85, -6.535, 1000), "locked");
    });
    expect(screen.getByText(/GPS ±6 m/i)).toBeTruthy();

    // 2. Search and select destination
    const input = screen.getByRole("textbox", { name: /Cari tujuan/i });
    await user.type(input, "Sentul");
    await user.click(screen.getByRole("button", { name: /^CARI$/i }));

    const resultBtn = await screen.findByRole("button", { name: /Sirkuit Internasional Sentul/i });
    await user.click(resultBtn);

    // 3. Route preview loads with distance, duration, ETA
    await waitFor(() => {
      expect(screen.getByTestId("preview-distance").textContent).toBe("1,1 km");
    });
    expect(screen.getByTestId("preview-duration").textContent).toBe("2 mnt");
    expect(calculateRoute).toHaveBeenCalledTimes(1);

    // 4. Switch to car mode -> recalculates route with profile="car", avoidTolls=false
    await user.click(screen.getByRole("button", { name: /Mobil/i }));
    await waitFor(() => {
      expect(calculateRoute).toHaveBeenCalledTimes(2);
    });
    expect(calculateRoute).toHaveBeenLastCalledWith(
      expect.objectContaining({ profile: "car", avoidTolls: false }),
      expect.any(AbortSignal),
    );

    // 5. Start navigation -> acquires Wake Lock & shows turn-by-turn HUD
    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    expect(wakeLockRequester).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("nav-maneuver-instruction").textContent).toContain("Belok kiri ke Jl. MH Thamrin");
    expect(screen.getByTestId("nav-speed-kmh").textContent).toBe("43");

    // 6. Move along route -> remaining distance decreases
    act(() => {
      gpsCb!.onPosition(makeFix(106.8525, -6.535, 3000, 15, 90), "locked");
    });
    expect(screen.getByTestId("nav-speed-kmh").textContent).toBe("54");

    // 7. Deviate > 150 m off-route for >= 4 s -> triggers automatic rerouting to ROUTE_REROUTED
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

    // 8. Drive to destination -> transitions to Arrived & releases Wake Lock
    act(() => {
      gpsCb!.onPosition(makeFix(106.855, -6.53005, 30_000, 3, 0), "locked");
    });
    expect(screen.getByText(/TIBA DI TUJUAN/i)).toBeTruthy();
    expect(wakeRelease).toHaveBeenCalledTimes(1);
  });

  it("supports distinct Stop (returns to preview) and Cancel (returns to idle) actions plus routing error alerts", async () => {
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
        .mockResolvedValueOnce({ ok: false, code: "routing_not_configured" })
        .mockResolvedValueOnce({ ok: true, data: ROUTE_A }),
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

    // First route call fails with routing_not_configured -> clear alert shown
    expect(await screen.findByText(/Layanan perhitungan rute belum dikonfigurasi/i)).toBeTruthy();

    // Retry succeeds -> Start -> Stop returns to preview -> Cancel returns to idle
    await user.click(screen.getByRole("button", { name: /Coba hitung ulang/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    await user.click(screen.getByRole("button", { name: /Hentikan/i }));
    expect(wakeRelease).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /MULAI NAVIGASI/i }));
    await user.click(screen.getByRole("button", { name: /^Batal$/i }));
    expect(screen.getByRole("textbox", { name: /Cari tujuan/i })).toBeTruthy();
  });
});
