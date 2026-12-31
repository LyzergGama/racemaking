// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../messages/id.json";
import type { NavigationApiClient } from "@/features/navigation/client";
import type { NavigationRoute } from "@/features/navigation/types";
import type { PlaceSearchFetcher } from "@/features/search/client";
import type { PlaceSearchResult } from "@/features/search/types";
import { RouteCreator } from "./RouteCreator";
import { readRouteOriginLocationOnce, type RouteOriginLocationReader } from "./location";

// Mock next/dynamic MapCanvas and Manual RouteEditor so tests run deterministically in jsdom
vi.mock("@/components/map/MapCanvas", () => ({
  MapCanvas: () => <div data-testid="mock-map-canvas" />,
}));
vi.mock("./RouteEditor", () => ({
  RouteEditor: ({ headerSlot }: { headerSlot?: React.ReactNode }) => (
    <div data-testid="manual-route-editor">
      {headerSlot}
      <span>Manual TerraDraw Editor Preserved</span>
    </div>
  ),
}));
vi.mock("./actions", () => ({
  createRoute: vi.fn(async () => ({})),
}));

const PROVIDER = {
  kind: "maptiler" as const,
  styleUrl: "http://127.0.0.1:54397/style.json",
};

const SHELL_BSD_4: PlaceSearchResult = {
  name: "Shell BSD 4",
  subtitle: "Tangerang Selatan, Banten, Indonesia",
  label: "Shell BSD 4, Tangerang Selatan, Banten, Indonesia",
  lat: -6.3022,
  lng: 106.6651,
  source: "maptiler",
  placeId: "poi.shell_bsd_4",
  category: "poi",
  countryCode: "id",
  attribution: "© MapTiler © OpenStreetMap contributors",
};

const SENTUL: PlaceSearchResult = {
  name: "Sirkuit Internasional Sentul",
  subtitle: "Kab. Bogor, Jawa Barat, Indonesia",
  label: "Sirkuit Internasional Sentul, Kab. Bogor, Jawa Barat, Indonesia",
  lat: -6.53,
  lng: 106.855,
  source: "maptiler",
  placeId: "poi.sentul",
  category: "circuit",
  countryCode: "id",
  attribution: "© MapTiler © OpenStreetMap contributors",
};

function makeRoute(overrides: Partial<NavigationRoute> = {}): NavigationRoute {
  // 140-vertex road route (triggers Douglas-Peucker simplification into <= 100 saved waypoints)
  const coords: [number, number][] = Array.from({ length: 140 }, (_, i) => {
    const t = i / 139;
    return [
      106.6651 + t * (106.855 - 106.6651) + Math.sin(t * Math.PI * 4) * 0.005,
      -6.3022 + t * (-6.53 - -6.3022),
    ];
  });
  return {
    provider: "valhalla",
    profile: "motorcycle",
    avoidTolls: true,
    tollAvoidanceEnforced: true,
    hasToll: false,
    distanceM: 38_400,
    durationS: 3_420,
    coordinates: coords,
    steps: [],
    fetchedAtMs: Date.now(),
    ...overrides,
  };
}

function makePlaceFetcher(): PlaceSearchFetcher {
  return vi.fn(async ({ query }) => {
    const q = query.toLowerCase();
    const results = q.includes("shell") ? [SHELL_BSD_4] : q.includes("sentul") ? [SENTUL] : [];
    return {
      ok: true as const,
      data: {
        results,
        provider: "maptiler",
        fallbackUsed: false,
        attribution: "© MapTiler © OpenStreetMap contributors",
      },
    };
  });
}

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("RouteCreator & AtoBRouteBuilder (Manual + A-to-B Route Creation)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("preserves Manual method by default and switches cleanly to A-to-B without requesting GPS on mount", () => {
    const locationReader = vi.fn<RouteOriginLocationReader>(async () => ({
      ok: true,
      lat: -6.3022,
      lng: 106.6651,
      accuracyM: 8,
    }));
    const routeClient: NavigationApiClient = {
      searchDestinations: vi.fn(),
      calculateRoute: vi.fn(),
    };

    renderWithIntl(
      <RouteCreator
        provider={PROVIDER}
        routeClient={routeClient}
        locationReader={locationReader}
        placeSearchFetcher={makePlaceFetcher()}
      />,
    );

    // Default Method A — Manual renders untouched
    expect(screen.getByTestId("manual-route-editor")).toBeTruthy();
    expect(screen.getByTestId("route-method-manual").getAttribute("aria-selected")).toBe("true");

    // Switch to Method B — A to B
    fireEvent.click(screen.getByTestId("route-method-atob"));
    expect(screen.getByTestId("atob-route-builder")).toBeTruthy();
    expect(screen.getByTestId("route-method-atob").getAttribute("aria-selected")).toBe("true");

    // Zero GPS calls or routing calls on tab switch
    expect(locationReader).not.toHaveBeenCalled();
    expect(routeClient.calculateRoute).not.toHaveBeenCalled();
  });

  it("handles Current Location GPS denial & unavailable states honestly without ever substituting a fake origin", async () => {
    const locationReader = vi
      .fn<RouteOriginLocationReader>()
      .mockResolvedValueOnce({ ok: false, reason: "denied" })
      .mockResolvedValueOnce({ ok: false, reason: "unavailable" })
      .mockResolvedValueOnce({ ok: true, lat: -6.3022, lng: 106.6651, accuracyM: 12 });

    const routeClient: NavigationApiClient = {
      searchDestinations: vi.fn(),
      calculateRoute: vi.fn(async () => ({ ok: true as const, data: makeRoute() })),
    };

    renderWithIntl(
      <RouteCreator
        provider={PROVIDER}
        initialMethod="a_to_b"
        routeClient={routeClient}
        locationReader={locationReader}
        placeSearchFetcher={makePlaceFetcher()}
      />,
    );

    // 1. Click Current Location -> GPS denied
    fireEvent.click(screen.getByTestId("atob-origin-current-btn"));
    await waitFor(() => expect(screen.getByTestId("atob-gps-error")).toBeTruthy());
    expect(screen.getByTestId("atob-gps-error").textContent).toContain("Izin lokasi ditolak");
    expect(screen.queryByTestId("atob-gps-locked")).toBeNull();
    expect(routeClient.calculateRoute).not.toHaveBeenCalled();

    // 2. Retry -> GPS unavailable
    fireEvent.click(within(screen.getByTestId("atob-gps-error")).getByRole("button", { name: /Coba lagi/i }));
    await waitFor(() =>
      expect(screen.getByTestId("atob-gps-error").textContent).toContain("Lokasi GPS tidak tersedia"),
    );
    expect(screen.queryByTestId("atob-gps-locked")).toBeNull();

    // 3. Retry -> GPS fix succeeds and locks snapshot coordinates (one-shot)
    fireEvent.click(within(screen.getByTestId("atob-gps-error")).getByRole("button", { name: /Coba lagi/i }));
    await waitFor(() => expect(screen.getByTestId("atob-gps-locked")).toBeTruthy());
    expect(screen.getByTestId("atob-gps-locked").textContent).toContain("-6.30220, 106.66510");
    expect(locationReader).toHaveBeenCalledTimes(3);
  });

  it("generates an A-to-B route from manually selected origin & destination, populates simplified waypoints & metadata, and supports profile change, swap, error & retry", async () => {
    const calculateRoute = vi
      .fn<NavigationApiClient["calculateRoute"]>()
      // 1st call fails (provider outage) to test error + retry
      .mockResolvedValueOnce({ ok: false, code: "provider_unavailable" })
      // 2nd call succeeds (motorcycle)
      .mockResolvedValueOnce({ ok: true, data: makeRoute({ hasToll: true }) })
      // 3rd call succeeds after switching to car
      .mockResolvedValueOnce({
        ok: true,
        data: makeRoute({ profile: "car", avoidTolls: false, distanceM: 34_100, durationS: 2_700 }),
      })
      // 4th call succeeds after swapping origin & destination
      .mockResolvedValueOnce({
        ok: true,
        data: makeRoute({ profile: "car", avoidTolls: false, distanceM: 35_200, durationS: 2_820 }),
      });

    const routeClient: NavigationApiClient = {
      searchDestinations: vi.fn(),
      calculateRoute,
    };

    renderWithIntl(
      <RouteCreator
        provider={PROVIDER}
        initialMethod="a_to_b"
        routeClient={routeClient}
        placeSearchFetcher={makePlaceFetcher()}
      />,
    );

    // Select Origin via GlobalPlaceSearch ("Shell BSD 4")
    const originBox = screen.getByTestId("atob-origin-search");
    fireEvent.change(within(originBox).getByRole("combobox"), { target: { value: "Shell BSD 4" } });
    const shellOpt = await within(originBox).findByRole("option", { name: /Shell BSD 4/i }, { timeout: 2000 });
    fireEvent.click(shellOpt);

    // Select Destination via GlobalPlaceSearch ("Sentul")
    const destBox = screen.getByTestId("atob-dest-search");
    fireEvent.change(within(destBox).getByRole("combobox"), { target: { value: "Sentul" } });
    const sentulOpt = await within(destBox).findByRole("option", { name: /Sirkuit Internasional Sentul/i }, { timeout: 2000 });
    fireEvent.click(sentulOpt);

    // 1st attempt fails -> honest error state with Retry button and disabled Save button
    await waitFor(() => expect(screen.getByTestId("atob-route-error")).toBeTruthy());
    expect(screen.getByRole("button", { name: /Simpan rute/i }).hasAttribute("disabled")).toBe(true);

    // Retry -> 2nd attempt succeeds!
    fireEvent.click(within(screen.getByTestId("atob-route-error")).getByRole("button", { name: /Coba lagi/i }));
    await waitFor(() => expect(screen.getByTestId("atob-route-summary")).toBeTruthy());

    expect(screen.getByTestId("atob-distance").textContent).toContain("38,4 km");
    expect(screen.getByTestId("atob-route-summary").textContent).toContain("ruas jalan tol");

    // Auto-suggested title & hidden simplified waypoints (<= 100 vertices from 140-vertex route)
    const titleInput = screen.getByLabelText(/Judul rute/i) as HTMLInputElement;
    expect(titleInput.value).toBe("Shell BSD 4 → Sirkuit Internasional Sentul");
    const hiddenWaypoints = document.querySelector('input[name="waypoints"]') as HTMLInputElement;
    const parsedWaypoints = JSON.parse(hiddenWaypoints.value) as number[][];
    expect(parsedWaypoints.length).toBeGreaterThanOrEqual(2);
    expect(parsedWaypoints.length).toBeLessThanOrEqual(100);
    expect(screen.getByRole("button", { name: /Simpan rute/i }).hasAttribute("disabled")).toBe(false);

    // Switch profile to Car -> recalculates with profile: "car", avoidTolls: false
    fireEvent.click(screen.getByRole("button", { name: /^Mobil$/i }));
    await waitFor(() => expect(screen.getByTestId("atob-distance").textContent).toContain("34,1 km"));
    expect(calculateRoute).toHaveBeenLastCalledWith(
      expect.objectContaining({ profile: "car", avoidTolls: false }),
      expect.any(AbortSignal),
    );

    // Swap origin & destination -> recalculates with inverted origin/destination
    fireEvent.click(screen.getByRole("button", { name: /Tukar A/i }));
    await waitFor(() => expect(screen.getByTestId("atob-distance").textContent).toContain("35,2 km"));
    expect(calculateRoute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        origin: { lat: -6.53, lng: 106.855 },
        destination: { lat: -6.3022, lng: 106.6651 },
      }),
      expect.any(AbortSignal),
    );
  });

  it("readRouteOriginLocationOnce uses one-shot getCurrentPosition only (never watchPosition) and maps denial/timeout cleanly", async () => {
    const watchSpy = vi.fn();
    const getCurrentPosition = vi
      .fn()
      .mockImplementationOnce((_ok: PositionCallback, err: PositionErrorCallback) => {
        err({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "denied" } as GeolocationPositionError);
      })
      .mockImplementationOnce((ok: PositionCallback) => {
        ok({
          coords: { latitude: -6.3022, longitude: 106.6651, accuracy: 9 },
        } as GeolocationPosition);
      });

    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition, watchPosition: watchSpy, clearWatch: vi.fn() },
    });

    const denied = await readRouteOriginLocationOnce();
    expect(denied).toEqual({ ok: false, reason: "denied" });

    const ok = await readRouteOriginLocationOnce();
    expect(ok).toEqual({ ok: true, lat: -6.3022, lng: 106.6651, accuracyM: 9 });

    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(watchSpy).not.toHaveBeenCalled();
  });
});
