// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../messages/id.json";
import { GlobalPlaceSearch } from "./GlobalPlaceSearch";
import type { PlaceSearchFetcher } from "./client";
import type { PlaceSearchResult } from "./types";
import { focusMapOnPlace } from "@/features/map/SelectedPlaceOverlay";
import { SessionForm } from "@/features/sessions/SessionForm";
import type { Map as MapLibreMap } from "maplibre-gl";

// Stub MeetingPointPicker so SessionForm integration test runs deterministically in jsdom
vi.mock("@/features/sessions/MeetingPointPicker", () => ({
  MeetingPointPicker: ({ value }: { value: { lat: number; lng: number } | null }) => (
    <div data-testid="mock-meeting-point-picker">{value ? `${value.lat},${value.lng}` : "none"}</div>
  ),
}));

const SENTUL: PlaceSearchResult = {
  name: "Sirkuit Internasional Sentul",
  subtitle: "Kab. Bogor, Jawa Barat, Indonesia",
  label: "Sirkuit Internasional Sentul, Kab. Bogor, Jawa Barat, Indonesia",
  lat: -6.5352,
  lng: 106.8581,
  source: "maptiler",
  placeId: "poi.sentul",
  category: "circuit",
  countryCode: "id",
  attribution: "© MapTiler © OpenStreetMap contributors",
};

const TOKYO: PlaceSearchResult = {
  name: "Tokyo",
  subtitle: "Japan",
  label: "Tokyo, Japan",
  lat: 35.6762,
  lng: 139.6503,
  source: "maptiler",
  placeId: "city.tokyo",
  category: "city",
  countryCode: "jp",
  bbox: [138.94, 35.53, 139.92, 35.89],
  attribution: "© MapTiler © OpenStreetMap contributors",
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("GlobalPlaceSearch component & usePlaceSearch hook", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("debounces input, prevents duplicate fetches, and never requests GPS permission", async () => {
    vi.useFakeTimers();
    const getCurrentPosition = vi.fn();
    const watchPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition, watchPosition },
    });

    const fetcher = vi.fn<PlaceSearchFetcher>(async () => ({
      ok: true,
      data: {
        results: [SENTUL],
        provider: "maptiler",
        fallbackUsed: false,
        attribution: SENTUL.attribution,
      },
    }));
    const onSelect = vi.fn();

    renderWithIntl(
      <GlobalPlaceSearch
        fetcher={fetcher}
        debounceMs={200}
        proximity={{ lat: -6.2, lng: 106.8 }}
        onSelect={onSelect}
      />,
    );

    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Se" } });
    fireEvent.change(input, { target: { value: "Sen" } });
    fireEvent.change(input, { target: { value: "Sentul" } });

    expect(fetcher).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toEqual({
      query: "Sentul",
      limit: 6,
      proximity: { lat: -6.2, lng: 106.8 },
    });

    // Pressing Enter again with identical query must NOT trigger a duplicate request
    fireEvent.keyDown(input, { key: "Enter" });
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Search MUST NEVER prompt for GPS permission
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();

    // Selecting option via keyboard ArrowDown + Enter invokes onSelect and fills input without firing new fetch
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(SENTUL);
    expect((input as HTMLInputElement).value).toBe("Sirkuit Internasional Sentul");

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not auto-fire search or open dropdown when mounted with restored initialQuery", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<PlaceSearchFetcher>(async () => ({
      ok: true,
      data: { results: [TOKYO], provider: "maptiler", fallbackUsed: false, attribution: TOKYO.attribution },
    }));

    renderWithIntl(
      <GlobalPlaceSearch
        fetcher={fetcher}
        debounceMs={150}
        initialQuery="Tokyo"
        onSelect={vi.fn()}
      />,
    );

    const input = screen.getByRole("combobox") as HTMLInputElement;
    expect(input.value).toBe("Tokyo");

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();

    // Editing the input clears the skipped initial query and triggers search normally
    fireEvent.change(input, { target: { value: "Tokyo Station" } });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("aborts obsolete in-flight requests and ignores stale out-of-order responses", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: Array<(value: Awaited<ReturnType<PlaceSearchFetcher>>) => void> = [];

    const fetcher = vi.fn<PlaceSearchFetcher>(async (_req, signal) => {
      if (signal) signals.push(signal);
      return await new Promise((resolve) => {
        resolvers.push(resolve);
      });
    });

    renderWithIntl(<GlobalPlaceSearch fetcher={fetcher} debounceMs={10} onSelect={vi.fn()} />);
    const input = screen.getByRole("combobox");

    fireEvent.change(input, { target: { value: "Sentul" } });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

    fireEvent.change(input, { target: { value: "Tokyo" } });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));

    // Request #1 must have been aborted when request #2 launched
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // Resolve request #2 ("Tokyo") FIRST
    await act(async () => {
      resolvers[1]({
        ok: true,
        data: { results: [TOKYO], provider: "maptiler", fallbackUsed: false, attribution: TOKYO.attribution },
      });
    });
    expect(await screen.findByRole("option", { name: /Tokyo/i })).toBeTruthy();

    // Now resolve stale request #1 ("Sentul") AFTERWARDS — must be ignored!
    await act(async () => {
      resolvers[0]({
        ok: true,
        data: { results: [SENTUL], provider: "maptiler", fallbackUsed: false, attribution: SENTUL.attribution },
      });
    });

    expect(screen.getByRole("option", { name: /Tokyo/i })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Sentul/i })).toBeNull();
  });

  it("displays empty state, fallback attribution badge, error with working Retry, and Clear callback", async () => {
    let call = 0;
    const fetcher = vi.fn<PlaceSearchFetcher>(async () => {
      call += 1;
      if (call === 1) {
        return { ok: false, code: "provider_unavailable", message: "down" };
      }
      if (call === 2) {
        return {
          ok: true,
          data: {
            results: [
              {
                ...SENTUL,
                source: "photon",
                attribution: "Search by Photon · © OpenStreetMap contributors",
              },
            ],
            provider: "photon",
            fallbackUsed: true,
            attribution: "Search by Photon · © OpenStreetMap contributors",
          },
        };
      }
      return { ok: true, data: { results: [], provider: "maptiler", fallbackUsed: false } };
    });

    const onClear = vi.fn();
    renderWithIntl(<GlobalPlaceSearch fetcher={fetcher} debounceMs={10} onSelect={vi.fn()} onClear={onClear} />);
    const input = screen.getByRole("combobox");

    fireEvent.change(input, { target: { value: "Sentul" } });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Pencarian tempat sementara tidak dapat dijangkau");

    // Clicking Retry forces a fresh request and surfaces Photon fallback badge + attribution
    fireEvent.click(screen.getByRole("button", { name: /Coba lagi/i }));
    expect(await screen.findByRole("option", { name: /Sirkuit Internasional Sentul/i })).toBeTruthy();
    expect(screen.getByText(/Search by Photon/i)).toBeTruthy();
    expect(screen.getByText(/Cadangan/i)).toBeTruthy();

    // Clicking Clear clears input and fires onClear
    fireEvent.click(screen.getByRole("button", { name: /Hapus pencarian/i }));
    expect((input as HTMLInputElement).value).toBe("");
    expect(onClear).toHaveBeenCalledTimes(1);

    // Empty result state
    fireEvent.change(input, { target: { value: "XyzNoMatchPlace" } });
    expect(await screen.findByText(/Tempat tidak ditemukan/i)).toBeTruthy();
  });

  it("supports Escape to dismiss dropdown cleanly", async () => {
    const fetcher = vi.fn<PlaceSearchFetcher>(async () => ({
      ok: true,
      data: { results: [SENTUL], provider: "maptiler", fallbackUsed: false },
    }));
    renderWithIntl(<GlobalPlaceSearch fetcher={fetcher} debounceMs={10} onSelect={vi.fn()} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Sentul" } });
    expect(await screen.findByRole("option", { name: /Sentul/i })).toBeTruthy();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("focusMapOnPlace camera-only map helper", () => {
  it("frames bbox places with fitBounds and point places with flyTo or jumpTo (reduced motion)", () => {
    const fitBounds = vi.fn();
    const flyTo = vi.fn();
    const jumpTo = vi.fn();
    const easeTo = vi.fn();
    const mapStub = { fitBounds, flyTo, jumpTo, easeTo } as unknown as MapLibreMap;

    // Wide bbox (Tokyo) -> fitBounds
    focusMapOnPlace(mapStub, TOKYO);
    expect(fitBounds).toHaveBeenCalledTimes(1);
    expect(fitBounds.mock.calls[0][0]).toEqual([
      [138.94, 35.53],
      [139.92, 35.89],
    ]);

    // Point / circuit without bbox (Sentul) -> flyTo
    focusMapOnPlace(mapStub, SENTUL);
    expect(flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [106.8581, -6.5352], zoom: 15.2 }),
    );

    // Respects prefers-reduced-motion: reduce -> jumpTo
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    focusMapOnPlace(mapStub, SENTUL);
    expect(jumpTo).toHaveBeenCalledWith({ center: [106.8581, -6.5352], zoom: 15.2 });
  });
});

describe("SessionForm place search integration", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("updates hidden meeting-point lat/lng and suggests areaLabel when selecting a place on CREATE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            results: [SENTUL],
            provider: "maptiler",
            fallbackUsed: false,
            attribution: SENTUL.attribution,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const { container } = renderWithIntl(
      <SessionForm mode="create" provider={null} trackOptions={[]} rideVenues={[]} venuesFailed={false} />,
    );

    const searchContainer = screen.getByTestId("create-place-search");
    const input = searchContainer.querySelector("input")!;
    fireEvent.change(input, { target: { value: "Sentul" } });

    const option = await screen.findByRole("option", { name: /Sirkuit Internasional Sentul/i });
    fireEvent.click(option);

    const latInput = container.querySelector<HTMLInputElement>('input[name="lat"]')!;
    const lngInput = container.querySelector<HTMLInputElement>('input[name="lng"]')!;
    const areaInput = container.querySelector<HTMLInputElement>('input[name="areaLabel"]')!;

    expect(latInput.value).toBe("-6.5352");
    expect(lngInput.value).toBe("106.8581");
    expect(areaInput.value).toBe("Kab. Bogor");
    expect(screen.getByTestId("mock-meeting-point-picker").textContent).toBe("-6.5352,106.8581");

    // Existing user-typed areaLabel must NOT be overwritten when picking another place
    fireEvent.change(areaInput, { target: { value: "Sentul Selatan" } });
    fireEvent.change(input, { target: { value: "Tokyo" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ results: [TOKYO], provider: "maptiler", fallbackUsed: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    fireEvent.keyDown(input, { key: "Enter" });
    const tokyoOpt = await screen.findByRole("option", { name: /Tokyo/i });
    fireEvent.click(tokyoOpt);
    expect(latInput.value).toBe("35.6762");
    expect(lngInput.value).toBe("139.6503");
    expect(areaInput.value).toBe("Sentul Selatan");
  });
});
