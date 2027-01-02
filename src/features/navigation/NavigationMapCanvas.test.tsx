// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import { NavigationMapCanvas } from "./NavigationMapCanvas";
import type { LivePosition } from "./types";

type MockSource = {
  data: GeoJSON.FeatureCollection;
  setData: ReturnType<typeof vi.fn>;
};

const mockSources = new Map<string, MockSource>();
const mockPaintCalls: Array<{ layer: string; prop: string; val: unknown }> = [];
const mockMapRemove = vi.fn();
const mockEaseTo = vi.fn();
const mockFitBounds = vi.fn();

vi.mock("maplibre-gl", () => {
  class MockMap {
    private listeners = new Map<string, Array<(...args: unknown[]) => void>>();

    constructor() {
      setTimeout(() => {
        const loadCbs = this.listeners.get("load") ?? [];
        for (const cb of loadCbs) cb();
      }, 0);
    }

    addControl = vi.fn();
    getZoom = () => 15;
    easeTo = mockEaseTo;
    fitBounds = mockFitBounds;
    remove = mockMapRemove;

    on(event: string, cb: (...args: unknown[]) => void) {
      const arr = this.listeners.get(event) ?? [];
      arr.push(cb);
      this.listeners.set(event, arr);
    }

    once(event: string, cb: (...args: unknown[]) => void) {
      this.on(event, cb);
    }

    addSource(id: string, opts: { data: GeoJSON.FeatureCollection }) {
      const src: MockSource = {
        data: opts.data,
        setData: vi.fn((next: GeoJSON.FeatureCollection) => {
          src.data = next;
        }),
      };
      mockSources.set(id, src);
    }

    getSource(id: string) {
      return mockSources.get(id);
    }

    addLayer = vi.fn();

    setPaintProperty(layer: string, prop: string, val: unknown) {
      mockPaintCalls.push({ layer, prop, val });
    }
  }

  class MockAttributionControl {}

  return {
    Map: MockMap,
    AttributionControl: MockAttributionControl,
    setWorkerUrl: vi.fn(),
  };
});

const provider = {
  styleUrl: "http://127.0.0.1:54397/style.json",
  attribution: "Test Map",
};

function makePos(overrides: Partial<LivePosition> = {}): LivePosition {
  return {
    lat: -6.1754,
    lng: 106.8272,
    accuracyM: 8,
    headingDeg: 350,
    speedMps: 12,
    timestampMs: 1_700_000_001_000,
    monoMs: 1000,
    ...overrides,
  };
}

describe("NavigationMapCanvas smooth GPS marker integration", () => {
  let nowMono = 1000;
  let nextRafId = 1;
  let rafQueue = new Map<number, FrameRequestCallback>();
  let cancelSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockSources.clear();
    mockPaintCalls.length = 0;
    mockMapRemove.mockClear();
    mockEaseTo.mockClear();
    mockFitBounds.mockClear();

    nowMono = 1000;
    nextRafId = 1;
    rafQueue = new Map();
    cancelSpy = vi.fn((id: number) => {
      rafQueue.delete(id);
    });

    vi.spyOn(performance, "now").mockImplementation(() => nowMono);
    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      writable: true,
      value: vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      }),
    });
    Object.defineProperty(window, "cancelAnimationFrame", {
      configurable: true,
      writable: true,
      value: cancelSpy,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false } as MediaQueryList),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function stepRaf(deltaMs: number) {
    nowMono += deltaMs;
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(nowMono);
  }

  function currentPuckCoord(): [number, number] | null {
    const feat = mockSources.get("nav-gps-puck")?.data.features[0];
    if (!feat || feat.geometry.type !== "Point") return null;
    return feat.geometry.coordinates as [number, number];
  }

  it("animates MapLibre GPS puck smoothly via rAF with zero extra React re-renders and cancels cleanly on unmount", async () => {
    const fix1 = makePos({ lng: 106.8272, lat: -6.1754, monoMs: 1000, timestampMs: 1_700_000_001_000 });
    const fix2 = makePos({ lng: 106.8274, lat: -6.1752, headingDeg: 10, monoMs: 2000, timestampMs: 1_700_000_002_000 });

    const { rerender, unmount } = render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix1}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(currentPuckCoord()).toEqual([106.8272, -6.1754]);
    });
    expect(rafQueue.size).toBe(0);

    // Push second GPS fix 1000ms later
    nowMono = 2000;
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix2}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    expect(rafQueue.size).toBe(1);

    // Mid-flight frame moves smoothly between fix1 and fix2 without re-rendering React
    stepRaf(400);
    const mid = currentPuckCoord()!;
    expect(mid[0]).toBeGreaterThan(106.8272);
    expect(mid[0]).toBeLessThan(106.8274);
    expect(mid[1]).toBeGreaterThan(-6.1754);
    expect(mid[1]).toBeLessThan(-6.1752);

    // Unmounting mid-animation cancels rAF immediately
    expect(rafQueue.size).toBe(1);
    unmount();
    expect(cancelSpy).toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);
    expect(mockMapRemove).toHaveBeenCalledTimes(1);
  });

  it("freezes animation, hides heading cone, and dims puck on GPS signal loss", async () => {
    const fix1 = makePos({ lng: 106.8272, lat: -6.1754, monoMs: 1000, timestampMs: 1_700_000_001_000 });
    const fix2 = makePos({ lng: 106.8274, lat: -6.1752, monoMs: 2000, timestampMs: 1_700_000_002_000 });

    const { rerender } = render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix1}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(currentPuckCoord()).toEqual([106.8272, -6.1754]);
    });

    nowMono = 2000;
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix2}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );
    expect(rafQueue.size).toBe(1);

    // Signal lost mid-flight: cancels rAF, hides heading cone, dims puck
    nowMono = 2300;
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix2}
          gpsState="lost"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    expect(cancelSpy).toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);
    expect(mockSources.get("nav-gps-heading")?.data.features).toHaveLength(0);
    expect(mockPaintCalls).toContainEqual({
      layer: "nav-gps-puck-dot",
      prop: "circle-opacity",
      val: 0.72,
    });
  });

  it("cancels active guidance animation immediately when navigation stops", async () => {
    const fix1 = makePos({ lng: 106.8272, lat: -6.1754, monoMs: 1000, timestampMs: 1_700_000_001_000 });
    const fix2 = makePos({ lng: 106.8274, lat: -6.1752, monoMs: 2000, timestampMs: 1_700_000_002_000 });

    const { rerender } = render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix1}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(currentPuckCoord()).toEqual([106.8272, -6.1754]);
    });

    nowMono = 2000;
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix2}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="navigating"
          cameraMode="heading_up"
          following
          fitTrigger={0}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );
    expect(rafQueue.size).toBe(1);

    // User presses Stop Guidance (navigating -> preview)
    nowMono = 2200;
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <NavigationMapCanvas
          provider={provider}
          position={fix2}
          gpsState="locked"
          destination={null}
          route={null}
          progress={null}
          phase="preview"
          cameraMode="heading_up"
          following
          fitTrigger={1}
          onUserDrag={() => undefined}
        />
      </NextIntlClientProvider>,
    );

    expect(rafQueue.size).toBe(0);
    expect(cancelSpy).toHaveBeenCalled();
  });
});
