"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { LocateFixed, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useAppShellState, type MapCamera, type SheetSnap } from "@/components/AppShellState";
import { Button, PlaceholderTag, TechLabel } from "@/components/ui";
import { cn } from "@/lib/cn";
import { backendConfigured } from "@/lib/env";
import type { MapProviderConfig } from "@/lib/map/provider";
import { GlobalPlaceSearch } from "@/features/search/GlobalPlaceSearch";
import type { PlaceSearchResult } from "@/features/search/types";
import type { SessionKind } from "@/features/sessions/lifecycle";
import { getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import { DiscoveryBoundaryOverlay } from "./DiscoveryBoundaryOverlay";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { DiscoveryMarkersLayer } from "./DiscoveryMarkersLayer";
import { DiscoveryPanel } from "./DiscoveryPanel";
import { MapWorldHud } from "./MapWorldHud";
import { QuickJoinPopup } from "./QuickJoinPopup";
import { focusMapOnPlace, SelectedPlaceCard, SelectedPlaceOverlay } from "./SelectedPlaceOverlay";
import { SessionTypeFilterBar, type MapTypeFilterValue } from "./SessionTypeFilterBar";
import { VenueGeometryOverlay } from "./VenueGeometryOverlay";
import { geodesicCircleBounds } from "./discovery/circle";
import type { MapStatus } from "./discovery/mapStatus";
import { useSessionQuickPreview, useSessionsMapMeta } from "./discovery/quickPreview";
import { groupIntoSpots } from "./discovery/spots";
import {
  activeFilterCount,
  isCompeteCategory,
  type DiscoveryFilters as Filters,
  type DiscoveryOrigin,
  type DiscoveryResult,
  type DiscoverySort,
  type PublicSession,
} from "./discovery/types";
import { useNearbyDiscovery } from "./discovery/useDiscovery";
import { useVenueGeometry } from "./discovery/useVenueGeometry";

const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });

function frameBoundary(map: MapLibreMap, origin: DiscoveryOrigin, duration: number) {
  try {
    map.fitBounds(geodesicCircleBounds(origin), {
      padding: { top: 72, bottom: 72, left: 32, right: 32 },
      duration,
      maxZoom: 11,
    });
  } catch {
    // Map may not be ready or container zero-sized in headless tests: fall back to easeTo center
    try {
      map.easeTo({ center: [origin.lng, origin.lat], zoom: 9, duration });
    } catch {
      // ignore
    }
  }
}

export function MapScreen({ provider }: { provider: MapProviderConfig | null }) {
  const t = useTranslations();
  const router = useRouter();
  const filtersId = useId();
  const shellStore = useAppShellState();
  const [initialMapMemory] = useState(() => shellStore.getMapMemory());
  const [hudCamera, setHudCamera] = useState<MapCamera | null>(initialMapMemory.camera);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [filters, setFilters] = useState<Filters>(initialMapMemory.filters);
  const [sort, setSort] = useState<DiscoverySort>(initialMapMemory.sort);
  const [typeFilter, setTypeFilter] = useState<MapTypeFilterValue>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedSpotKey, setSelectedSpotKey] = useState<string | null>(initialMapMemory.selectedSpotKey);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialMapMemory.selectedSessionId);
  const [quickJoinOpen, setQuickJoinOpen] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<PlaceSearchResult | null>(initialMapMemory.selectedPlace);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>(initialMapMemory.sheetSnap);
  const framedOriginRef = useRef<number | null>(initialMapMemory.framedOriginAt);
  const hasRestoredCameraRef = useRef<boolean>(initialMapMemory.camera !== null);

  // Discovery is strictly anchored to one-shot device GPS and NEVER attaches to map moveend/pan/zoom/search events (ADR 0018).
  const { originState, origin, state, refreshLocation, retryLocation, retryDiscovery } = useNearbyDiscovery(
    filters,
    sort,
    backendConfigured,
  );

  const rawSessions = useMemo(() => state.result?.sessions ?? [], [state.result]);
  const mapMeta = useSessionsMapMeta(rawSessions, backendConfigured);

  // Counts per 9-kind session type (for filter chips & legend)
  const countsByKind = useMemo(() => {
    const counts = new Map<SessionKind, number>();
    for (const s of rawSessions) {
      const k = getSessionVisualIdentity(mapMeta.get(s.id)?.sessionKind ?? null, s.category).kind;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [rawSessions, mapMeta]);

  // Client-side 9-kind filter: zero extra sessions_nearby RPC calls
  const filteredResult = useMemo<DiscoveryResult | null>(() => {
    if (!state.result) return null;
    if (typeFilter === "all") return state.result;
    const sessions = state.result.sessions.filter((s) => {
      if (typeFilter === "ride") return !isCompeteCategory(s.category);
      if (typeFilter === "compete") return isCompeteCategory(s.category);
      const kind = getSessionVisualIdentity(mapMeta.get(s.id)?.sessionKind ?? null, s.category).kind;
      return kind === typeFilter;
    });
    return { ...state.result, sessions };
  }, [state.result, typeFilter, mapMeta]);

  const spots = useMemo(
    () => (filteredResult ? groupIntoSpots(filteredResult.sessions, sort) : []),
    [filteredResult, sort],
  );

  const selectedSession = useMemo(
    () => spots.flatMap((p) => p.sessions).find((x) => x.id === selectedSessionId) ?? null,
    [spots, selectedSessionId],
  );

  const selectedVenueSession = useMemo(
    () => (selectedSession?.venueId ? selectedSession : null),
    [selectedSession],
  );
  const venueGeometry = useVenueGeometry(selectedVenueSession?.id ?? null, backendConfigured);
  const quickPreview = useSessionQuickPreview(selectedSessionId, backendConfigured);

  // Close filter popover or Quick Join popup with Escape key.
  useEffect(() => {
    if (!filtersOpen && !quickJoinOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (filtersOpen) setFiltersOpen(false);
        else if (quickJoinOpen) {
          setQuickJoinOpen(false);
          setSelectedSpotKey(null);
          setSelectedSessionId(null);
          shellStore.patchMapMemory({ selectedSpotKey: null, selectedSessionId: null });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filtersOpen, quickJoinOpen, shellStore]);

  // Frame the fixed 100 km circle ONCE per newly acquired GPS origin (never on user pan/zoom or camera restoration).
  useEffect(() => {
    if (!map || !origin) return;
    if (framedOriginRef.current === origin.acquiredAt) {
      // Returning from another tab with a saved camera: keep the user's exact viewport untouched.
      if (hasRestoredCameraRef.current) return;
    }
    framedOriginRef.current = origin.acquiredAt;
    hasRestoredCameraRef.current = false;
    shellStore.patchMapMemory({ framedOriginAt: origin.acquiredAt });
    frameBoundary(map, origin, 500);
  }, [map, origin, shellStore]);

  const handleCameraChange = useCallback(
    (camera: MapCamera) => {
      setHudCamera(camera);
      shellStore.patchMapMemory({ camera });
    },
    [shellStore],
  );

  const handleSheetSnapChange = useCallback(
    (next: SheetSnap) => {
      setSheetSnap(next);
      shellStore.patchMapMemory({ sheetSnap: next });
    },
    [shellStore],
  );

  const onReady = useCallback((m: MapLibreMap) => {
    setMap(m);
    return () => {
      setMap(null);
    };
  }, []);

  const clearSelection = useCallback(() => {
    setQuickJoinOpen(false);
    setSelectedSpotKey(null);
    setSelectedSessionId(null);
    shellStore.patchMapMemory({ selectedSpotKey: null, selectedSessionId: null });
  }, [shellStore]);

  const handleSelectPlace = useCallback(
    (place: PlaceSearchResult) => {
      setFiltersOpen(false);
      setQuickJoinOpen(false);
      setSelectedPlace(place);
      shellStore.patchMapMemory({ selectedPlace: place });
      if (map) {
        focusMapOnPlace(map, place);
      }
    },
    [map, shellStore],
  );

  const [searchResetKey, setSearchResetKey] = useState(0);

  const handleClearPlace = useCallback(() => {
    setSelectedPlace(null);
    shellStore.patchMapMemory({ selectedPlace: null });
  }, [shellStore]);

  const handleClearPlaceFromCard = useCallback(() => {
    setSelectedPlace(null);
    shellStore.patchMapMemory({ selectedPlace: null });
    setSearchResetKey((k) => k + 1);
  }, [shellStore]);

  const handleNavigateToPlace = useCallback(
    (place: PlaceSearchResult) => {
      shellStore.setPendingNavPlace(place);
      router.push("/navigate");
    },
    [shellStore, router],
  );

  const back = useCallback(() => {
    const spot = spots.find((s) => s.key === selectedSpotKey);
    if (selectedSessionId && spot && spot.sessions.length > 1) {
      setQuickJoinOpen(false);
      setSelectedSessionId(null);
      shellStore.patchMapMemory({ selectedSessionId: null });
    } else {
      clearSelection();
    }
  }, [spots, selectedSpotKey, selectedSessionId, shellStore, clearSelection]);

  const onSelectSpot = useCallback(
    (key: string) => {
      const spot = spots.find((s) => s.key === key);
      const isSingle = Boolean(spot && spot.sessions.length === 1);
      const nextSessionId = isSingle && spot ? spot.sessions[0].id : null;
      setFiltersOpen(false);
      setSelectedSpotKey(key);
      setSelectedSessionId(nextSessionId);
      setQuickJoinOpen(isSingle);
      shellStore.patchMapMemory({ selectedSpotKey: key, selectedSessionId: nextSessionId });

      if (isSingle && spot) {
        map?.easeTo({ center: [spot.lon, spot.lat], duration: 350 });
      } else {
        setSheetSnap((cur) => {
          const next = cur === "peek" ? "half" : cur;
          shellStore.patchMapMemory({ sheetSnap: next });
          return next;
        });
      }
    },
    [spots, map, shellStore],
  );

  const onSelectSession = useCallback(
    (s: PublicSession) => {
      const spot = spots.find((p) => p.sessions.some((x) => x.id === s.id));
      const nextSpotKey = spot?.key ?? null;
      setQuickJoinOpen(false);
      setSelectedSpotKey(nextSpotKey);
      setSelectedSessionId(s.id);
      shellStore.patchMapMemory({ selectedSpotKey: nextSpotKey, selectedSessionId: s.id });
      setSheetSnap((cur) => {
        const next = cur === "peek" ? "half" : cur;
        shellStore.patchMapMemory({ sheetSnap: next });
        return next;
      });
      map?.easeTo({ center: [s.lon, s.lat], duration: 400 });
    },
    [spots, map, shellStore],
  );

  const changeFilters = useCallback(
    (next: Filters) => {
      setFilters(next);
      shellStore.patchMapMemory({ filters: next });
      clearSelection();
    },
    [shellStore, clearSelection],
  );

  const changeSort = useCallback(
    (next: DiscoverySort) => {
      setSort(next);
      shellStore.patchMapMemory({ sort: next });
      clearSelection();
    },
    [shellStore, clearSelection],
  );

  const changeTypeFilter = useCallback(
    (next: MapTypeFilterValue) => {
      setTypeFilter(next);
      clearSelection();
    },
    [clearSelection],
  );

  /** Camera-only Re-center: moves camera back to the active origin and 100 km boundary. Zero GPS calls, zero RPC calls. */
  const onRecenter = useCallback(() => {
    if (!map || !origin) return;
    frameBoundary(map, origin, 450);
  }, [map, origin]);

  /** Refresh Location: obtains fresh one-shot foreground GPS and establishes a new 100 km discovery boundary. */
  const onRefreshLocation = useCallback(() => {
    clearSelection();
    hasRestoredCameraRef.current = false;
    refreshLocation();
  }, [clearSelection, refreshLocation]);

  const retryMap = useCallback(() => {
    framedOriginRef.current = null;
    hasRestoredCameraRef.current = false;
    setMapStatus("loading");
    setMap(null);
    setMapAttempt((n) => n + 1);
  }, []);

  const nFilters = activeFilterCount(filters);
  const locating = originState.status === "locating";
  // Passive proximity bias from already-acquired discovery origin (never requests GPS just to search).
  const searchProximity = useMemo(
    () => (origin ? { lat: origin.lat, lng: origin.lng } : null),
    [origin],
  );
  // Ensure location-required retry CTA is immediately readable on phones without dragging.
  const effectiveSheetSnap: SheetSnap =
    originState.status === "error" && sheetSnap === "peek" ? "half" : sheetSnap;

  return (
    <div
      className={cn(
        "relative h-full min-h-[480px] overflow-hidden bg-obsidian [--map-bottom-inset:12rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:20rem]",
        !provider && "rm-grid-bg",
      )}
    >
      {provider ? (
        <MapCanvas
          key={mapAttempt}
          provider={provider}
          initialCamera={initialMapMemory.camera}
          onCameraChange={handleCameraChange}
          onReady={onReady}
          onStatus={setMapStatus}
        />
      ) : null}
      {provider && backendConfigured && <DiscoveryBoundaryOverlay map={map} origin={origin} />}
      {provider && backendConfigured && (
        <DiscoveryMarkersLayer
          map={map}
          result={filteredResult}
          sort={sort}
          selectedSpotKey={selectedSpotKey}
          mapMeta={mapMeta}
          onSelectSpot={onSelectSpot}
        />
      )}
      {provider && <SelectedPlaceOverlay map={map} place={selectedPlace} />}

      <div className="pt-safe pointer-events-none absolute left-3 right-14 top-3 z-20 flex flex-col items-start gap-2 md:right-auto md:max-w-[calc(100%-24rem)]">
        <div className="pointer-events-auto w-full max-w-md">
          <GlobalPlaceSearch
            key={searchResetKey}
            variant="map-overlay"
            proximity={searchProximity}
            initialQuery={selectedPlace?.name ?? selectedPlace?.label ?? ""}
            onSelect={handleSelectPlace}
            onClear={handleClearPlace}
            testId="map-place-search"
          />
        </div>

        <div className="no-scrollbar pointer-events-auto flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pr-2 sm:flex-wrap sm:gap-2 sm:pr-0">
          <span className="inline-flex min-h-11 shrink-0 items-center gap-2 border border-signal/80 bg-obsidian/92 px-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-bone shadow-lg backdrop-blur-md sm:px-3">
            <span
              className={origin ? "rm-status-pulse h-1.5 w-1.5 bg-acid" : "h-1.5 w-1.5 bg-signal"}
              aria-hidden
            />
            {t("map.radiusBadge")}
          </span>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            disabled={!backendConfigured}
            onClick={() => setFiltersOpen((o) => !o)}
            className={cn(
              "rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 border bg-graphite/95 px-2.5 font-mono text-xs uppercase tracking-wider text-bone shadow-lg backdrop-blur-md hover:border-signal disabled:cursor-not-allowed disabled:opacity-40 sm:gap-2 sm:px-3",
              filtersOpen || nFilters > 0 ? "border-signal bg-obsidian/95 text-signal rm-glow-signal" : "border-line",
            )}
          >
            <SlidersHorizontal size={15} aria-hidden />
            <span>
              {t("map.filter")}
              {nFilters > 0 ? ` (${nFilters})` : ""}
            </span>
          </button>
          <button
            type="button"
            disabled={!map || !origin}
            onClick={onRecenter}
            className="rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 border border-line bg-graphite/95 px-2.5 font-mono text-xs uppercase tracking-wider text-bone shadow-lg backdrop-blur-md hover:border-signal disabled:cursor-not-allowed disabled:opacity-40 sm:gap-2 sm:px-3"
          >
            <LocateFixed size={15} aria-hidden />
            <span>{t("map.recenter")}</span>
          </button>
          <button
            type="button"
            disabled={!backendConfigured || locating}
            onClick={onRefreshLocation}
            className="rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 border border-line bg-graphite/95 px-2.5 font-mono text-xs uppercase tracking-wider text-bone shadow-lg backdrop-blur-md hover:border-signal disabled:cursor-not-allowed disabled:opacity-40 sm:gap-2 sm:px-3"
          >
            <RefreshCw size={15} aria-hidden className={locating ? "animate-spin" : undefined} />
            <span>{locating ? t("map.refreshingLocation") : t("map.refreshLocation")}</span>
          </button>
        </div>

        {backendConfigured && !filtersOpen && !selectedPlace && (
          <SessionTypeFilterBar
            value={typeFilter}
            onChange={changeTypeFilter}
            countsByKind={countsByKind}
          />
        )}

        {backendConfigured && filtersOpen && (
          <div className="rm-dropdown-in pointer-events-auto w-full max-w-sm shadow-2xl">
            <DiscoveryFilters id={filtersId} filters={filters} onChange={changeFilters} sort={sort} onSortChange={changeSort} />
          </div>
        )}

        {selectedPlace && !filtersOpen && (
          <SelectedPlaceCard
            place={selectedPlace}
            showDiscoveryNote={backendConfigured && Boolean(origin)}
            onClear={handleClearPlaceFromCard}
            onNavigate={handleNavigateToPlace}
          />
        )}

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {!provider && (
            <>
              <PlaceholderTag label={t("placeholder.label")} />
              <TechLabel>{t("map.notConfigured")}</TechLabel>
            </>
          )}
          {provider && !filtersOpen && mapStatus === "degraded" && (
            <p role="status" className="border border-line bg-graphite/95 px-2.5 py-1 font-mono text-xs text-ash backdrop-blur-md">
              {t("map.degraded")}
            </p>
          )}
        </div>
      </div>

      {/* Compact native-style Quick Join popup when tapping a single session marker on the map */}
      {quickJoinOpen && selectedSession && (
        <div className="pointer-events-none absolute inset-x-3 bottom-[calc(8.75rem+env(safe-area-inset-bottom))] z-30 flex justify-center md:bottom-5 md:left-4 md:right-[21.5rem] md:justify-start">
          <QuickJoinPopup
            key={selectedSession.id}
            session={selectedSession}
            mapMeta={mapMeta.get(selectedSession.id) ?? null}
            preview={quickPreview.preview}
            previewLoading={quickPreview.loading}
            venueGeometry={venueGeometry}
            onClose={clearSelection}
          />
        </div>
      )}

      <MapWorldHud
        camera={hudCamera}
        sessionCount={originState.status === "ready" && filteredResult ? filteredResult.sessions.length : null}
        originActive={Boolean(origin)}
      />

      {provider && mapStatus === "failed" && (
        <div
          role="alert"
          className="rm-sheet-enter rm-hud-panel rm-hud-brackets absolute inset-x-6 top-1/3 z-20 mx-auto max-w-sm border-signal p-4 text-center backdrop-blur-md md:mr-[22rem]"
        >
          <p className="font-display text-2xl tracking-wide">{t("map.failed")}</p>
          <p className="mt-1 text-sm text-ash">{t("map.failedHint")}</p>
          <Button type="button" className="mt-3" onClick={retryMap}>
            {t("map.retry")}
          </Button>
        </div>
      )}

      <VenueGeometryOverlay map={map} geometry={venueGeometry.geometry} />
      <DiscoveryPanel
        venueGeometry={venueGeometry}
        originState={originState}
        state={state}
        active={backendConfigured}
        sort={sort}
        onSortChange={changeSort}
        spots={spots}
        mapMeta={mapMeta}
        selectedQuickPreview={quickPreview.preview}
        selectedSpotKey={quickJoinOpen ? null : selectedSpotKey}
        selectedSessionId={quickJoinOpen ? null : selectedSessionId}
        onSelect={onSelectSession}
        onBack={back}
        onRetryDiscovery={retryDiscovery}
        onRetryLocation={retryLocation}
        sheetSnap={effectiveSheetSnap}
        onSheetSnapChange={handleSheetSnapChange}
      />
    </div>
  );
}

