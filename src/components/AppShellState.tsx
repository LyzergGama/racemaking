"use client";

import { createContext, useContext, useState } from "react";
import {
  DEFAULT_SORT,
  NO_FILTERS,
  type DiscoveryFilters,
  type DiscoverySort,
} from "@/features/map/discovery/types";
import type { PlaceSearchResult } from "@/features/search/types";

export type MapCamera = {
  center: [number, number];
  zoom: number;
};

export type SheetSnap = "peek" | "half" | "full";

export type MapScreenMemory = {
  camera: MapCamera | null;
  framedOriginAt: number | null;
  filters: DiscoveryFilters;
  sort: DiscoverySort;
  selectedSpotKey: string | null;
  selectedSessionId: string | null;
  selectedPlace: PlaceSearchResult | null;
  sheetSnap: SheetSnap;
};

export type NearbyTabMemory = {
  filters: DiscoveryFilters;
  sort: DiscoverySort;
};

export type AppShellStore = {
  getScroll: (key: string) => number;
  setScroll: (key: string, top: number) => void;
  getMapMemory: () => MapScreenMemory;
  patchMapMemory: (patch: Partial<MapScreenMemory>) => void;
  getNearbyMemory: () => NearbyTabMemory;
  patchNearbyMemory: (patch: Partial<NearbyTabMemory>) => void;
  setPendingNavPlace: (place: PlaceSearchResult | null) => void;
  consumePendingNavPlace: () => PlaceSearchResult | null;
};

const MAX_SCROLL_KEYS = 40;

function createInitialMapMemory(): MapScreenMemory {
  return {
    camera: null,
    framedOriginAt: null,
    filters: { ...NO_FILTERS },
    sort: DEFAULT_SORT,
    selectedSpotKey: null,
    selectedSessionId: null,
    selectedPlace: null,
    sheetSnap: "peek",
  };
}

function createInitialNearbyMemory(): NearbyTabMemory {
  return {
    filters: { ...NO_FILTERS },
    sort: DEFAULT_SORT,
  };
}

/**
 * Pure in-memory client store shared across app routes while the SPA session is live.
 * Preserves scroll offsets, map camera (center/zoom), filters, selected place, and bottom-sheet snap state
 * across tab switches without ever writing to localStorage, sessionStorage, cookies, or URLs.
 * Cleared automatically on full page reload.
 */
export function createAppShellStore(): AppShellStore {
  const scrollMap = new Map<string, number>();
  let mapMemory = createInitialMapMemory();
  let nearbyMemory = createInitialNearbyMemory();
  let pendingNavPlace: PlaceSearchResult | null = null;

  return {
    getScroll(key: string) {
      return scrollMap.get(key) ?? 0;
    },
    setScroll(key: string, top: number) {
      if (!Number.isFinite(top) || top < 0) return;
      if (scrollMap.has(key)) scrollMap.delete(key);
      scrollMap.set(key, top);
      if (scrollMap.size > MAX_SCROLL_KEYS) {
        const oldest = scrollMap.keys().next().value;
        if (oldest !== undefined) scrollMap.delete(oldest);
      }
    },
    getMapMemory() {
      return mapMemory;
    },
    patchMapMemory(patch: Partial<MapScreenMemory>) {
      mapMemory = { ...mapMemory, ...patch };
    },
    getNearbyMemory() {
      return nearbyMemory;
    },
    patchNearbyMemory(patch: Partial<NearbyTabMemory>) {
      nearbyMemory = { ...nearbyMemory, ...patch };
    },
    setPendingNavPlace(place: PlaceSearchResult | null) {
      pendingNavPlace = place;
    },
    consumePendingNavPlace() {
      const next = pendingNavPlace;
      pendingNavPlace = null;
      return next;
    },
  };
}

let fallbackStore: AppShellStore = createAppShellStore();

const AppShellContext = createContext<AppShellStore | null>(null);

export function AppShellProvider({ children }: { children: React.ReactNode }) {
  const [value] = useState<AppShellStore>(() => createAppShellStore());
  return <AppShellContext.Provider value={value}>{children}</AppShellContext.Provider>;
}

export function useAppShellState(): AppShellStore {
  return useContext(AppShellContext) ?? fallbackStore;
}

/** Test-only helper to guarantee clean module memory between Vitest cases. */
export function resetAppShellMemoryForTests() {
  fallbackStore = createAppShellStore();
}
