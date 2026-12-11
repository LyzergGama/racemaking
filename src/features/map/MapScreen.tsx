"use client";
import dynamic from "next/dynamic";
import { useCallback, useId, useMemo, useState } from "react";
import { Search, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, TechLabel, PlaceholderTag } from "@/components/ui";
import { backendConfigured } from "@/lib/env";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { Map as MapLibreMap } from "maplibre-gl";
import { DiscoveryFilters } from "./DiscoveryFilters";
import { DiscoveryMarkersLayer } from "./DiscoveryMarkersLayer";
import { DiscoveryPanel } from "./DiscoveryPanel";
import { VenueGeometryOverlay } from "./VenueGeometryOverlay";
import { useVenueGeometry } from "./discovery/useVenueGeometry";
import { groupIntoSpots } from "./discovery/spots";
import { activeFilterCount, NO_FILTERS, type DiscoveryFilters as Filters, type PublicSession } from "./discovery/types";
import type { MapStatus } from "./discovery/mapStatus";
import { useDiscovery } from "./discovery/useDiscovery";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
const grid = { backgroundImage: "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)", backgroundSize: "48px 48px" };

export function MapScreen({ provider }: { provider: MapProviderConfig | null }) {
  const t = useTranslations();
  const filtersId = useId();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedSpotKey, setSelectedSpotKey] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const active = backendConfigured && map !== null;
  const { state, retry } = useDiscovery(map, filters, backendConfigured);
  const spots = useMemo(() => (state.result?.tier === "points" ? groupIntoSpots(state.result.sessions) : []), [state.result]);

  const selectedVenueSession = useMemo(() => spots.flatMap((p) => p.sessions).find((x) => x.id === selectedSessionId && x.venueId) ?? null, [spots, selectedSessionId]);
  const venueGeometry = useVenueGeometry(selectedVenueSession?.id ?? null, backendConfigured);

  const onReady = useCallback((m: MapLibreMap) => {
    setMap(m);
    return () => setMap(null);
  }, []);
  const clearSelection = () => {
    setSelectedSpotKey(null);
    setSelectedSessionId(null);
  };
  const back = () => {
    const spot = spots.find((s) => s.key === selectedSpotKey);
    if (selectedSessionId && spot && spot.sessions.length > 1) setSelectedSessionId(null); // from a preview back to that location's list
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
  const onZoomCell = useCallback(
    (lon: number, lat: number) => {
      if (map) map.easeTo({ center: [lon, lat], zoom: Math.min(map.getZoom() + 2, 20) });
    },
    [map],
  );
  const changeFilters = (next: Filters) => {
    setFilters(next);
    clearSelection();
  };
  const retryMap = () => {
    setMapStatus("loading");
    setMap(null);
    setMapAttempt((n) => n + 1);
  };
  const nFilters = activeFilterCount(filters);

  return (
    <div className="relative h-full min-h-[480px] bg-obsidian [--map-bottom-inset:11rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:20rem]" style={provider ? undefined : grid}>
      {provider ? <MapCanvas key={mapAttempt} provider={provider} onReady={onReady} onStatus={setMapStatus} /> : null}
      {provider && backendConfigured && (
        <DiscoveryMarkersLayer map={map} result={state.result} selectedSpotKey={selectedSpotKey} onSelectSpot={onSelectSpot} onZoomCell={onZoomCell} />
      )}
      <div className="absolute inset-x-3 top-3 z-10 flex gap-2 md:right-auto md:w-96">
        <div className="flex min-h-11 flex-1 items-center gap-2 border border-line bg-graphite px-3 text-ash"><Search size={16} aria-hidden /><span className="text-sm">{t("map.search")}</span></div>
        <button type="button" aria-expanded={filtersOpen} aria-controls={filtersId} disabled={!provider} onClick={() => setFiltersOpen((o) => !o)} className="flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-ash disabled:opacity-40">
          <SlidersHorizontal size={16} aria-hidden /><span className="text-sm">{t("map.filter")}{nFilters > 0 ? ` (${nFilters})` : ""}</span>
        </button>
      </div>
      {provider && filtersOpen && (
        <div className="absolute inset-x-3 top-[4.5rem] z-20 md:right-auto md:w-96"><DiscoveryFilters id={filtersId} filters={filters} onChange={changeFilters} /></div>
      )}
      <div className="absolute left-3 top-[4.5rem] z-10 flex flex-wrap items-center gap-2">
        {!provider && <><PlaceholderTag label={t("placeholder.label")} /><TechLabel>{t("map.notConfigured")}</TechLabel></>}
        {provider && !filtersOpen && mapStatus === "degraded" && <p role="status" className="border border-line bg-graphite px-2 py-1 text-xs text-ash">{t("map.degraded")}</p>}
      </div>
      {provider && mapStatus === "failed" && (
        <div role="alert" className="absolute inset-x-6 top-1/3 z-20 mx-auto max-w-sm border border-signal bg-graphite p-4 text-center md:mr-[22rem]">
          <p className="font-display text-2xl">{t("map.failed")}</p>
          <p className="mt-1 text-sm text-ash">{t("map.failedHint")}</p>
          <Button type="button" className="mt-3" onClick={retryMap}>{t("map.retry")}</Button>
        </div>
      )}
      <VenueGeometryOverlay map={map} geometry={venueGeometry.geometry} />
      <DiscoveryPanel
        venueGeometry={venueGeometry}
        state={state}
        active={active}
        spots={spots}
        selectedSpotKey={selectedSpotKey}
        selectedSessionId={selectedSessionId}
        onSelect={onSelectSession}
        onBack={back}
        onRetry={retry}
      />
    </div>
  );
}
