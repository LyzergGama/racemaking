"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { LocateFixed, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Button, PlaceholderTag, TechLabel } from "@/components/ui";
import { backendConfigured } from "@/lib/env";
import type { MapProviderConfig } from "@/lib/map/provider";
import { DiscoveryBoundaryOverlay } from "./DiscoveryBoundaryOverlay";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { DiscoveryMarkersLayer } from "./DiscoveryMarkersLayer";
import { DiscoveryPanel } from "./DiscoveryPanel";
import { VenueGeometryOverlay } from "./VenueGeometryOverlay";
import { geodesicCircleBounds } from "./discovery/circle";
import type { MapStatus } from "./discovery/mapStatus";
import { groupIntoSpots } from "./discovery/spots";
import {
  DEFAULT_SORT,
  NO_FILTERS,
  activeFilterCount,
  type DiscoveryFilters as Filters,
  type DiscoveryOrigin,
  type DiscoverySort,
  type PublicSession,
} from "./discovery/types";
import { useNearbyDiscovery } from "./discovery/useDiscovery";
import { useVenueGeometry } from "./discovery/useVenueGeometry";

const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
const grid = {
  backgroundImage: "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)",
  backgroundSize: "48px 48px",
};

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
  const filtersId = useId();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<DiscoverySort>(DEFAULT_SORT);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedSpotKey, setSelectedSpotKey] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const framedOriginRef = useRef<number | null>(null);

  // Discovery is strictly anchored to one-shot device GPS and NEVER attaches to map moveend/pan/zoom events (ADR 0018).
  const { originState, origin, state, refreshLocation, retryLocation, retryDiscovery } = useNearbyDiscovery(
    filters,
    sort,
    backendConfigured,
  );
  const spots = useMemo(() => (state.result ? groupIntoSpots(state.result.sessions, sort) : []), [state.result, sort]);

  const selectedVenueSession = useMemo(
    () => spots.flatMap((p) => p.sessions).find((x) => x.id === selectedSessionId && x.venueId) ?? null,
    [spots, selectedSessionId],
  );
  const venueGeometry = useVenueGeometry(selectedVenueSession?.id ?? null, backendConfigured);

  // Frame the fixed 100 km circle ONCE per newly acquired GPS origin (never on user pan/zoom).
  useEffect(() => {
    if (!map || !origin) return;
    if (framedOriginRef.current === origin.acquiredAt) return;
    framedOriginRef.current = origin.acquiredAt;
    frameBoundary(map, origin, 500);
  }, [map, origin]);

  const onReady = useCallback((m: MapLibreMap) => {
    setMap(m);
    return () => {
      setMap(null);
      framedOriginRef.current = null;
    };
  }, []);

  const clearSelection = () => {
    setSelectedSpotKey(null);
    setSelectedSessionId(null);
  };

  const back = () => {
    const spot = spots.find((s) => s.key === selectedSpotKey);
    if (selectedSessionId && spot && spot.sessions.length > 1) setSelectedSessionId(null);
    else clearSelection();
  };

  const onSelectSpot = useCallback(
    (key: string) => {
      const spot = spots.find((s) => s.key === key);
      setSelectedSpotKey(key);
      setSelectedSessionId(spot && spot.sessions.length === 1 ? spot.sessions[0].id : null);
    },
    [spots],
  );

  const onSelectSession = (s: PublicSession) => {
    const spot = spots.find((p) => p.sessions.some((x) => x.id === s.id));
    setSelectedSpotKey(spot?.key ?? null);
    setSelectedSessionId(s.id);
    map?.easeTo({ center: [s.lon, s.lat], duration: 400 });
  };

  const changeFilters = (next: Filters) => {
    setFilters(next);
    clearSelection();
  };

  const changeSort = (next: DiscoverySort) => {
    setSort(next);
    clearSelection();
  };

  /** Camera-only Re-center: moves camera back to the active origin and 100 km boundary. Zero GPS calls, zero RPC calls. */
  const onRecenter = () => {
    if (!map || !origin) return;
    frameBoundary(map, origin, 450);
  };

  /** Refresh Location: obtains fresh one-shot foreground GPS and establishes a new 100 km discovery boundary. */
  const onRefreshLocation = () => {
    clearSelection();
    refreshLocation();
  };

  const retryMap = () => {
    framedOriginRef.current = null;
    setMapStatus("loading");
    setMap(null);
    setMapAttempt((n) => n + 1);
  };

  const nFilters = activeFilterCount(filters);
  const locating = originState.status === "locating";

  return (
    <div
      className="relative h-full min-h-[480px] bg-obsidian [--map-bottom-inset:13rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:20rem]"
      style={provider ? undefined : grid}
    >
      {provider ? <MapCanvas key={mapAttempt} provider={provider} onReady={onReady} onStatus={setMapStatus} /> : null}
      {provider && backendConfigured && <DiscoveryBoundaryOverlay map={map} origin={origin} />}
      {provider && backendConfigured && (
        <DiscoveryMarkersLayer
          map={map}
          result={state.result}
          sort={sort}
          selectedSpotKey={selectedSpotKey}
          onSelectSpot={onSelectSpot}
        />
      )}

      <div className="pointer-events-none absolute left-3 right-14 top-3 z-20 flex flex-col items-start gap-2 md:right-auto md:max-w-[calc(100%-24rem)]">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-11 items-center border border-signal/60 bg-graphite px-3 font-mono text-[11px] uppercase tracking-widest text-bone">
            {t("map.radiusBadge")}
          </span>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            disabled={!backendConfigured}
            onClick={() => setFiltersOpen((o) => !o)}
            className="inline-flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-sm text-bone hover:border-ash disabled:opacity-40"
          >
            <SlidersHorizontal size={16} aria-hidden />
            <span>
              {t("map.filter")}
              {nFilters > 0 ? ` (${nFilters})` : ""}
            </span>
          </button>
          <button
            type="button"
            disabled={!map || !origin}
            onClick={onRecenter}
            className="inline-flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-sm text-bone hover:border-ash disabled:opacity-40"
          >
            <LocateFixed size={16} aria-hidden />
            <span>{t("map.recenter")}</span>
          </button>
          <button
            type="button"
            disabled={!backendConfigured || locating}
            onClick={onRefreshLocation}
            className="inline-flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-sm text-bone hover:border-ash disabled:opacity-40"
          >
            <RefreshCw size={16} aria-hidden className={locating ? "animate-spin" : undefined} />
            <span>{locating ? t("map.refreshingLocation") : t("map.refreshLocation")}</span>
          </button>
        </div>

        {backendConfigured && filtersOpen && (
          <div className="pointer-events-auto w-full max-w-sm">
            <DiscoveryFilters id={filtersId} filters={filters} onChange={changeFilters} sort={sort} onSortChange={changeSort} />
          </div>
        )}

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {!provider && (
            <>
              <PlaceholderTag label={t("placeholder.label")} />
              <TechLabel>{t("map.notConfigured")}</TechLabel>
            </>
          )}
          {provider && !filtersOpen && mapStatus === "degraded" && (
            <p role="status" className="border border-line bg-graphite px-2 py-1 text-xs text-ash">
              {t("map.degraded")}
            </p>
          )}
        </div>
      </div>

      {provider && mapStatus === "failed" && (
        <div
          role="alert"
          className="absolute inset-x-6 top-1/3 z-20 mx-auto max-w-sm border border-signal bg-graphite p-4 text-center md:mr-[22rem]"
        >
          <p className="font-display text-2xl">{t("map.failed")}</p>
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
        selectedSpotKey={selectedSpotKey}
        selectedSessionId={selectedSessionId}
        onSelect={onSelectSession}
        onBack={back}
        onRetryDiscovery={retryDiscovery}
        onRetryLocation={retryLocation}
      />
    </div>
  );
}
