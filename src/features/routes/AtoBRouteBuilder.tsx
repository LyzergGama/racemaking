"use client";

import dynamic from "next/dynamic";
import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import {
  AlertTriangle,
  ArrowUpDown,
  Bike,
  Car,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Loader2,
  MapPin,
  RefreshCw,
  Route as RouteIcon,
  Search,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Field, TechLabel } from "@/components/ui";
import { MAP_COLORS } from "@/components/map/colors";
import { createNavigationApiClient, type NavigationApiClient } from "@/features/navigation/client";
import { formatNavDuration } from "@/features/navigation/instructions";
import type { NavigationErrorCode, NavigationRoute, VehicleMode } from "@/features/navigation/types";
import { GlobalPlaceSearch } from "@/features/search/GlobalPlaceSearch";
import type { PlaceSearchFetcher } from "@/features/search/client";
import type { PlaceSearchResult } from "@/features/search/types";
import { cn } from "@/lib/cn";
import { formatKm } from "@/lib/format";
import { ROUTE_LIMITS } from "@/lib/geo/constants";
import { waypointsSchema, type Waypoint } from "@/lib/geo/route";
import {
  simplifyRouteWaypoints,
  suggestAtoBRouteDescription,
  suggestAtoBRouteTitle,
} from "@/lib/geo/simplify";
import type { MapProviderConfig } from "@/lib/map/provider";
import { createRoute, type FormState } from "./actions";
import {
  readRouteOriginLocationOnce,
  type RouteOriginLocationFailure,
  type RouteOriginLocationReader,
} from "./location";

const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });

type RoutePoint = {
  lat: number;
  lng: number;
  label: string;
  source: "current_location" | "search" | "map_tap";
};

type OriginMode = "current" | "search";
type MapPickTarget = "origin" | "destination" | null;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function routingErrorKey(code: NavigationErrorCode): string {
  switch (code) {
    case "routing_not_configured":
      return "atob.err.routingNotConfigured";
    case "motorcycle_profile_unsupported":
      return "atob.err.motorcycleUnsupported";
    case "no_route_found":
      return "atob.err.noRouteFound";
    case "rate_limited":
      return "atob.err.rateLimited";
    case "network_error":
      return "atob.err.network";
    case "provider_unavailable":
    default:
      return "atob.err.unavailable";
  }
}

function isRetryableRouteError(code: NavigationErrorCode): boolean {
  return code === "network_error" || code === "provider_unavailable" || code === "rate_limited";
}

export type AtoBRouteBuilderProps = {
  provider: MapProviderConfig;
  headerSlot?: React.ReactNode;
  routeClient?: NavigationApiClient;
  locationReader?: RouteOriginLocationReader;
  placeSearchFetcher?: PlaceSearchFetcher;
};

export function AtoBRouteBuilder({
  provider,
  headerSlot,
  routeClient,
  locationReader = readRouteOriginLocationOnce,
  placeSearchFetcher,
}: AtoBRouteBuilderProps) {
  const t = useTranslations("routes");
  const tNav = useTranslations("navigation");
  const tt = useTranslations();

  const [client] = useState<NavigationApiClient>(() => routeClient ?? createNavigationApiClient());
  const [formState, formAction, saving] = useActionState(createRoute, {} as FormState);

  const [originMode, setOriginMode] = useState<OriginMode>("search");
  const [origin, setOrigin] = useState<RoutePoint | null>(null);
  const [destination, setDestination] = useState<RoutePoint | null>(null);
  const [originSearchKey, setOriginSearchKey] = useState(0);
  const [destSearchKey, setDestSearchKey] = useState(0);
  const [mapPickTarget, setMapPickTarget] = useState<MapPickTarget>(null);

  // One-shot GPS origin state (only requested when user explicitly clicks Current Location)
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<RouteOriginLocationFailure | null>(null);

  // Routing profile & preferences
  const [profile, setProfile] = useState<VehicleMode>("motorcycle");
  const [avoidTolls, setAvoidTolls] = useState(true);

  // Generated route state (keyed by request inputs so loading/reset derive cleanly without setState-in-effect)
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [routeResult, setRouteResult] = useState<{
    key: string;
    route: NavigationRoute | null;
    error: NavigationErrorCode | null;
  } | null>(null);

  const requestKey =
    origin && destination
      ? `${origin.lat},${origin.lng}|${destination.lat},${destination.lng}|${profile}|${avoidTolls ? 1 : 0}|${routeAttempt}`
      : null;

  const route = requestKey && routeResult?.key === requestKey ? routeResult.route : null;
  const routeError = requestKey && routeResult?.key === requestKey ? routeResult.error : null;
  const routeLoading = Boolean(requestKey && routeResult?.key !== requestKey);

  // Editable save metadata (auto-suggested on generation unless user edits manually)
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [descTouched, setDescTouched] = useState(false);

  // Mobile sheet height toggle so riders can inspect full map or fill form comfortably
  const [mobileExpanded, setMobileExpanded] = useState(true);

  const [map, setMap] = useState<MapLibreMap | null>(null);
  const mapPickTargetRef = useRef<MapPickTarget>(null);
  const destinationRef = useRef<RoutePoint | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const routeReqSeqRef = useRef(0);
  const gpsReqSeqRef = useRef(0);
  const titleTouchedRef = useRef(false);
  const descTouchedRef = useRef(false);

  useEffect(() => {
    mapPickTargetRef.current = mapPickTarget;
    destinationRef.current = destination;
    titleTouchedRef.current = titleTouched;
    descTouchedRef.current = descTouched;
  });

  useEffect(() => {
    return () => {
      gpsReqSeqRef.current += 1;
    };
  }, []);

  // Fit A-to-B generated geometry into public.routes 2..100 waypoint constraint via Douglas-Peucker simplification
  const simplifiedWaypoints: Waypoint[] = useMemo(() => {
    if (!route || route.coordinates.length < 2) return [];
    return simplifyRouteWaypoints(route.coordinates, ROUTE_LIMITS.maxWaypoints);
  }, [route]);

  const waypointCheck = useMemo(() => waypointsSchema.safeParse(simplifiedWaypoints), [simplifiedWaypoints]);
  const waypointProblem =
    simplifiedWaypoints.length > 0 && !waypointCheck.success
      ? waypointCheck.error.issues[0]?.message
      : undefined;

  const passiveProximity = useMemo(
    () => (origin ? { lat: origin.lat, lng: origin.lng } : null),
    [origin],
  );

  // Initialize MapLibre sources/layers and map click handler for picking destination/origin
  const onReady = useCallback((m: MapLibreMap) => {
    setMap(m);
    if (!m.getSource("atob-route")) {
      m.addSource("atob-route", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "atob-route-casing",
        type: "line",
        source: "atob-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": MAP_COLORS.obsidian, "line-width": 8 },
      });
      m.addLayer({
        id: "atob-route-line",
        type: "line",
        source: "atob-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": MAP_COLORS.signal, "line-width": 4.5 },
      });
    }
    if (!m.getSource("atob-pins")) {
      m.addSource("atob-pins", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "atob-pins-layer",
        type: "circle",
        source: "atob-pins",
        paint: {
          "circle-radius": 8,
          "circle-stroke-width": 2.5,
          "circle-stroke-color": MAP_COLORS.obsidian,
          "circle-color": ["match", ["get", "role"], "origin", MAP_COLORS.acid, MAP_COLORS.signal],
        },
      });
    }

    const onMapClick = (ev: MapMouseEvent) => {
      const target = mapPickTargetRef.current ?? (!destinationRef.current ? "destination" : null);
      if (!target) return;
      const lat = round6(ev.lngLat.lat);
      const lng = round6(ev.lngLat.lng);
      const coordsLabel = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      if (target === "origin") {
        setOriginMode("search");
        setGpsError(null);
        setOrigin({ lat, lng, label: coordsLabel, source: "map_tap" });
        setOriginSearchKey((k) => k + 1);
      } else {
        setDestination({ lat, lng, label: coordsLabel, source: "map_tap" });
        setDestSearchKey((k) => k + 1);
      }
      setMapPickTarget(null);
    };

    m.on("click", onMapClick);
    return () => {
      m.off("click", onMapClick);
      setMap(null);
    };
  }, []);

  // Update map cursor while in explicit map-pick mode
  useEffect(() => {
    if (!map) return;
    const canvas = map.getCanvas();
    if (canvas) {
      canvas.style.cursor = mapPickTarget ? "crosshair" : "";
    }
    return () => {
      if (canvas) canvas.style.cursor = "";
    };
  }, [map, mapPickTarget]);

  // Sync route geometry, A/B pins, and camera framing onto MapLibre
  useEffect(() => {
    if (!map) return;
    const routeSrc = map.getSource("atob-route") as GeoJSONSource | undefined;
    const pinsSrc = map.getSource("atob-pins") as GeoJSONSource | undefined;

    if (routeSrc) {
      routeSrc.setData(
        route && route.coordinates.length >= 2
          ? {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: route.coordinates },
            }
          : { type: "FeatureCollection", features: [] },
      );
    }

    const pinFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
    if (origin) {
      pinFeatures.push({
        type: "Feature",
        properties: { role: "origin" },
        geometry: { type: "Point", coordinates: [origin.lng, origin.lat] },
      });
    }
    if (destination) {
      pinFeatures.push({
        type: "Feature",
        properties: { role: "destination" },
        geometry: { type: "Point", coordinates: [destination.lng, destination.lat] },
      });
    }
    if (pinsSrc) {
      pinsSrc.setData({ type: "FeatureCollection", features: pinFeatures });
    }

    const duration = prefersReducedMotion() ? 0 : 450;
    try {
      if (route && route.coordinates.length >= 2) {
        let minLng = Infinity;
        let maxLng = -Infinity;
        let minLat = Infinity;
        let maxLat = -Infinity;
        for (const [lng, lat] of route.coordinates) {
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        map.fitBounds(
          [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
          { padding: 56, duration, maxZoom: 15 },
        );
      } else if (origin && destination) {
        map.fitBounds(
          [
            [Math.min(origin.lng, destination.lng), Math.min(origin.lat, destination.lat)],
            [Math.max(origin.lng, destination.lng), Math.max(origin.lat, destination.lat)],
          ],
          { padding: 72, duration, maxZoom: 15 },
        );
      } else if (origin || destination) {
        const pt = destination ?? origin!;
        map.easeTo({ center: [pt.lng, pt.lat], zoom: Math.max(map.getZoom(), 13.5), duration });
      }
    } catch {
      // ignore in zero-sized headless containers
    }
  }, [map, origin, destination, route]);

  // One-shot Current Location capture ONLY when explicitly triggered by user
  const handleSelectCurrentLocation = useCallback(async () => {
    const reqId = ++gpsReqSeqRef.current;
    setOriginMode("current");
    setMapPickTarget(null);
    setGpsError(null);
    setGpsLoading(true);
    const res = await locationReader();
    if (reqId !== gpsReqSeqRef.current) return;
    setGpsLoading(false);
    if (!res.ok) {
      // Never substitute a default or fake location when GPS fails/is denied
      setOrigin(null);
      setGpsError(res.reason);
      return;
    }
    setGpsError(null);
    setOrigin({
      lat: round6(res.lat),
      lng: round6(res.lng),
      label: t("atob.originCurrent"),
      source: "current_location",
    });
  }, [locationReader, t]);

  const handleSelectOriginModeSearch = useCallback(() => {
    gpsReqSeqRef.current += 1;
    setOriginMode("search");
    setGpsError(null);
    setGpsLoading(false);
    if (origin?.source === "current_location") {
      setOrigin(null);
    }
  }, [origin]);

  const handleOriginPlaceSelect = useCallback((place: PlaceSearchResult) => {
    setGpsError(null);
    setMapPickTarget(null);
    setOrigin({
      lat: round6(place.lat),
      lng: round6(place.lng),
      label: place.name ?? place.label,
      source: "search",
    });
  }, []);

  const handleDestPlaceSelect = useCallback((place: PlaceSearchResult) => {
    setMapPickTarget(null);
    setDestination({
      lat: round6(place.lat),
      lng: round6(place.lng),
      label: place.name ?? place.label,
      source: "search",
    });
  }, []);

  const handleSwapPoints = useCallback(() => {
    if (!origin || !destination) return;
    const prevOrigin = origin;
    const prevDest = destination;
    setOriginMode("search");
    setGpsError(null);
    setOrigin({ ...prevDest, source: prevDest.source === "current_location" ? "search" : prevDest.source });
    setDestination({ ...prevOrigin, source: prevOrigin.source === "current_location" ? "search" : prevOrigin.source });
    setOriginSearchKey((k) => k + 1);
    setDestSearchKey((k) => k + 1);
  }, [origin, destination]);

  const handleProfileChange = useCallback((next: VehicleMode) => {
    setProfile(next);
    setAvoidTolls(next === "motorcycle" || next === "motor_scooter");
  }, []);

  // Calculate route via existing /api/navigation/route whenever origin, destination, profile, tolls, or manual retry change
  useEffect(() => {
    routeAbortRef.current?.abort();
    routeAbortRef.current = null;

    if (!origin || !destination || !requestKey) {
      routeReqSeqRef.current += 1;
      return;
    }

    const seq = ++routeReqSeqRef.current;
    const controller = new AbortController();
    routeAbortRef.current = controller;
    const currentKey = requestKey;

    (async () => {
      try {
        const res = await client.calculateRoute(
          {
            origin: { lat: origin.lat, lng: origin.lng },
            destination: { lat: destination.lat, lng: destination.lng },
            profile,
            avoidTolls,
          },
          controller.signal,
        );

        if (controller.signal.aborted || seq !== routeReqSeqRef.current) return;

        if (!res.ok) {
          setRouteResult({ key: currentKey, route: null, error: res.code });
          return;
        }

        setRouteResult({ key: currentKey, route: res.data, error: null });

        const modeLabel = tNav(
          profile === "car" ? "mode.car" : profile === "motor_scooter" ? "mode.motorScooter" : "mode.motorcycle",
        );
        if (!titleTouchedRef.current) {
          setTitle(suggestAtoBRouteTitle(origin.label, destination.label));
        }
        if (!descTouchedRef.current) {
          setDescription(
            suggestAtoBRouteDescription({
              originLabel: origin.label,
              destLabel: destination.label,
              profileLabel: modeLabel,
              distanceLabel: formatKm(res.data.distanceM),
              durationLabel: formatNavDuration(res.data.durationS),
            }),
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || seq !== routeReqSeqRef.current) return;
        setRouteResult({ key: currentKey, route: null, error: "network_error" });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [client, origin, destination, profile, avoidTolls, requestKey, tNav]);

  const canSave = Boolean(route && !routeLoading && waypointCheck.success && title.trim().length > 0 && !saving);

  return (
    <div
      data-testid="atob-route-builder"
      className={cn(
        "relative h-full min-h-[540px] bg-obsidian md:[--map-bottom-inset:0px] md:[--map-right-inset:24rem]",
        mobileExpanded ? "[--map-bottom-inset:62dvh]" : "[--map-bottom-inset:13rem]",
      )}
    >
      <MapCanvas provider={provider} onReady={onReady} />

      {/* Active map-pick banner */}
      {mapPickTarget && (
        <div
          role="status"
          className="pt-safe pointer-events-none absolute inset-x-3 top-3 z-20 md:right-[25rem]"
        >
          <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-between gap-2 border border-acid bg-obsidian/95 px-3 py-2 text-xs text-bone shadow-xl backdrop-blur-md">
            <span className="flex items-center gap-2 font-mono">
              <MapPin size={14} className="shrink-0 text-acid" aria-hidden />
              <span>{mapPickTarget === "origin" ? t("atob.mapPickOriginHint") : t("atob.mapPickDestHint")}</span>
            </span>
            <button
              type="button"
              onClick={() => setMapPickTarget(null)}
              aria-label={t("atob.cancelMapPick")}
              className="rm-press inline-flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center border border-line bg-graphite text-ash hover:text-bone"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* Side / bottom builder panel */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-10 flex flex-col border-t border-line bg-graphite transition-[max-height] duration-200 md:inset-y-0 md:left-auto md:max-h-none md:w-[24rem] md:border-l md:border-t-0",
          mobileExpanded ? "max-h-[64dvh]" : "max-h-[13rem]",
        )}
      >
        {/* Mobile expand/collapse header handle */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-obsidian/80 px-4 py-2 md:hidden">
          <span className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("methods.aToB")}</span>
          <button
            type="button"
            onClick={() => setMobileExpanded((e) => !e)}
            aria-expanded={mobileExpanded}
            className="rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border border-line bg-graphite px-2.5 font-mono text-[10px] uppercase tracking-wider text-bone"
          >
            {mobileExpanded ? <ChevronDown size={13} aria-hidden /> : <ChevronUp size={13} aria-hidden />}
            <span>{mobileExpanded ? t("atob.collapsePanel") : t("atob.expandPanel")}</span>
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-4">
          {headerSlot}
          <TechLabel>{t("atob.hint")}</TechLabel>

          {/* ORIGIN (A) */}
          <fieldset className="space-y-2 border border-line bg-obsidian/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <legend className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-acid">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-acid" aria-hidden />
                {t("atob.originLabel")}
              </legend>
              <button
                type="button"
                onClick={() => setMapPickTarget((cur) => (cur === "origin" ? null : "origin"))}
                className={cn(
                  "rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border px-2 font-mono text-[10px] uppercase tracking-wider",
                  mapPickTarget === "origin"
                    ? "border-acid bg-acid text-obsidian font-semibold"
                    : "border-line bg-graphite text-ash hover:text-bone",
                )}
              >
                <MapPin size={11} aria-hidden />
                <span>{t("atob.pickOnMap")}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5" role="group" aria-label={t("atob.originLabel")}>
              <button
                type="button"
                aria-pressed={originMode === "current"}
                disabled={gpsLoading}
                onClick={() => void handleSelectCurrentLocation()}
                data-testid="atob-origin-current-btn"
                className={cn(
                  "rm-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 border px-2 font-mono text-[11px] uppercase tracking-wider transition-colors disabled:opacity-50",
                  originMode === "current"
                    ? "border-acid bg-acid text-obsidian font-semibold"
                    : "border-line bg-graphite text-bone hover:border-ash",
                )}
              >
                {gpsLoading ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <Crosshair size={13} aria-hidden />
                )}
                <span className="truncate">{t("atob.originCurrent")}</span>
              </button>
              <button
                type="button"
                aria-pressed={originMode === "search"}
                onClick={handleSelectOriginModeSearch}
                data-testid="atob-origin-search-mode-btn"
                className={cn(
                  "rm-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 border px-2 font-mono text-[11px] uppercase tracking-wider transition-colors",
                  originMode === "search"
                    ? "border-signal bg-signal text-obsidian font-semibold"
                    : "border-line bg-graphite text-bone hover:border-ash",
                )}
              >
                <Search size={13} aria-hidden />
                <span className="truncate">{t("atob.originSelect")}</span>
              </button>
            </div>

            {originMode === "current" ? (
              <div className="space-y-2">
                {gpsLoading && (
                  <div role="status" className="flex items-center gap-2 font-mono text-xs text-ash">
                    <Loader2 size={13} className="animate-spin text-acid" aria-hidden />
                    <span>{t("atob.originLocating")}</span>
                  </div>
                )}

                {!gpsLoading && gpsError && (
                  <div role="alert" data-testid="atob-gps-error" className="space-y-2 border border-signal bg-obsidian p-2.5 text-xs">
                    <div className="flex items-start gap-2 text-bone">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                      <span>{t(`atob.gps.${gpsError}`)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(gpsError === "denied" || gpsError === "timeout" || gpsError === "unavailable") && (
                        <button
                          type="button"
                          onClick={() => void handleSelectCurrentLocation()}
                          className="rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border border-signal bg-signal px-2.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-obsidian"
                        >
                          <RefreshCw size={11} aria-hidden />
                          <span>{t("atob.retry")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSelectOriginModeSearch}
                        className="rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border border-line bg-graphite px-2.5 font-mono text-[10px] uppercase tracking-wider text-bone hover:border-ash"
                      >
                        <span>{t("atob.originSelect")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {!gpsLoading && !gpsError && origin?.source === "current_location" && (
                  <div data-testid="atob-gps-locked" className="space-y-1.5 border border-acid/60 bg-obsidian p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-acid">{t("atob.originLocked")}</span>
                      <button
                        type="button"
                        onClick={() => void handleSelectCurrentLocation()}
                        aria-label={t("atob.originRefresh")}
                        className="rm-press inline-flex min-h-7 cursor-pointer items-center gap-1 border border-line bg-graphite px-2 font-mono text-[10px] uppercase tracking-wider text-ash hover:text-bone"
                      >
                        <RefreshCw size={11} aria-hidden />
                        <span>GPS</span>
                      </button>
                    </div>
                    <p className="font-mono text-[11px] tabular-nums text-bone">
                      {origin.lat.toFixed(5)}, {origin.lng.toFixed(5)}
                    </p>
                    <p className="text-[11px] text-ash">{t("atob.originSnapshotNote")}</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <GlobalPlaceSearch
                  key={originSearchKey}
                  variant="inline"
                  label={t("atob.originLabel")}
                  placeholder={t("atob.originPlaceholder")}
                  initialQuery={origin && origin.source !== "current_location" ? origin.label : ""}
                  proximity={passiveProximity}
                  fetcher={placeSearchFetcher}
                  onSelect={handleOriginPlaceSelect}
                  onClear={() => setOrigin(null)}
                  testId="atob-origin-search"
                />
                {origin && origin.source !== "current_location" && (
                  <p className="font-mono text-[11px] tabular-nums text-ash">
                    A · {origin.lat.toFixed(5)}, {origin.lng.toFixed(5)}
                  </p>
                )}
              </div>
            )}
          </fieldset>

          {/* DESTINATION (B) */}
          <fieldset className="space-y-2 border border-line bg-obsidian/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <legend className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-signal">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-signal" aria-hidden />
                {t("atob.destLabel")}
              </legend>
              <div className="flex items-center gap-1.5">
                {origin && destination && (
                  <button
                    type="button"
                    onClick={handleSwapPoints}
                    aria-label={t("atob.swap")}
                    className="rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border border-line bg-graphite px-2 font-mono text-[10px] uppercase tracking-wider text-ash hover:text-bone"
                  >
                    <ArrowUpDown size={11} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapPickTarget((cur) => (cur === "destination" ? null : "destination"))}
                  className={cn(
                    "rm-press inline-flex min-h-8 cursor-pointer items-center gap-1 border px-2 font-mono text-[10px] uppercase tracking-wider",
                    mapPickTarget === "destination"
                      ? "border-signal bg-signal text-obsidian font-semibold"
                      : "border-line bg-graphite text-ash hover:text-bone",
                  )}
                >
                  <MapPin size={11} aria-hidden />
                  <span>{t("atob.pickOnMap")}</span>
                </button>
              </div>
            </div>

            <GlobalPlaceSearch
              key={destSearchKey}
              variant="inline"
              label={t("atob.destLabel")}
              placeholder={t("atob.destPlaceholder")}
              initialQuery={destination ? destination.label : ""}
              proximity={passiveProximity}
              fetcher={placeSearchFetcher}
              onSelect={handleDestPlaceSelect}
              onClear={() => setDestination(null)}
              testId="atob-dest-search"
            />
            {destination && (
              <p className="font-mono text-[11px] tabular-nums text-ash">
                B · {destination.lat.toFixed(5)}, {destination.lng.toFixed(5)}
              </p>
            )}
          </fieldset>

          {/* VEHICLE PROFILE & TOLL PREFERENCE */}
          <div className="space-y-2">
            <div className="grid grid-cols-3 border border-line bg-obsidian" role="group" aria-label={t("atob.profileLabel")}>
              <button
                type="button"
                aria-pressed={profile === "motorcycle"}
                onClick={() => handleProfileChange("motorcycle")}
                className={cn(
                  "rm-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-1 font-mono text-[11px] uppercase tracking-wider",
                  profile === "motorcycle" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                )}
              >
                <Bike size={13} aria-hidden />
                <span>{tNav("mode.motorcycle")}</span>
              </button>
              <button
                type="button"
                aria-pressed={profile === "motor_scooter"}
                onClick={() => handleProfileChange("motor_scooter")}
                className={cn(
                  "rm-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-1 border-l border-line font-mono text-[11px] uppercase tracking-wider",
                  profile === "motor_scooter" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                )}
              >
                <Bike size={13} aria-hidden />
                <span>{tNav("mode.motorScooter")}</span>
              </button>
              <button
                type="button"
                aria-pressed={profile === "car"}
                onClick={() => handleProfileChange("car")}
                className={cn(
                  "rm-press inline-flex min-h-10 cursor-pointer items-center justify-center gap-1 border-l border-line font-mono text-[11px] uppercase tracking-wider",
                  profile === "car" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                )}
              >
                <Car size={13} aria-hidden />
                <span>{tNav("mode.car")}</span>
              </button>
            </div>

            <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-mono text-xs text-bone">
              <input
                type="checkbox"
                checked={avoidTolls}
                onChange={(e) => setAvoidTolls(e.target.checked)}
                className="h-4 w-4 accent-signal"
              />
              <span>{t("atob.avoidTolls")}</span>
            </label>
          </div>

          {/* ROUTE STATUS: EMPTY / LOADING / ERROR / GENERATED SUMMARY */}
          {!origin || !destination ? (
            <div role="status" className="border border-dashed border-line bg-obsidian/40 p-3 text-xs text-ash">
              {t("atob.emptyState")}
            </div>
          ) : routeLoading ? (
            <div role="status" className="flex items-center gap-2 border border-line bg-obsidian p-3 font-mono text-xs text-bone">
              <Loader2 size={15} className="animate-spin text-signal" aria-hidden />
              <span>{t("atob.calculating")}</span>
            </div>
          ) : routeError ? (
            <div role="alert" data-testid="atob-route-error" className="space-y-2 border border-signal bg-obsidian p-3 text-xs text-bone">
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                <span>{t(routingErrorKey(routeError))}</span>
              </div>
              {isRetryableRouteError(routeError) && (
                <button
                  type="button"
                  onClick={() => setRouteAttempt((n) => n + 1)}
                  className="rm-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 border border-signal bg-signal px-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-obsidian"
                >
                  <RefreshCw size={12} aria-hidden />
                  <span>{t("atob.retry")}</span>
                </button>
              )}
            </div>
          ) : route ? (
            <div data-testid="atob-route-summary" className="space-y-2 border border-acid/60 bg-obsidian p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-acid">
                  <RouteIcon size={12} aria-hidden />
                  {t("atob.summaryTitle")}
                </span>
                <button
                  type="button"
                  onClick={() => setRouteAttempt((n) => n + 1)}
                  className="rm-press inline-flex min-h-7 cursor-pointer items-center gap-1 border border-line bg-graphite px-2 font-mono text-[10px] uppercase tracking-wider text-ash hover:text-bone"
                >
                  <RefreshCw size={11} aria-hidden />
                  <span>{t("atob.recalculate")}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-line pt-2">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("atob.distance")}</div>
                  <div data-testid="atob-distance" className="font-display text-2xl leading-tight text-bone tabular-nums">
                    {formatKm(route.distanceM)}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("atob.eta")}</div>
                  <div data-testid="atob-duration" className="font-display text-2xl leading-tight text-acid tabular-nums">
                    {formatNavDuration(route.durationS)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] uppercase tracking-wider text-ash">
                <span>{t("atob.vertices", { n: simplifiedWaypoints.length })}</span>
                <span>{route.provider}</span>
              </div>

              {route.hasToll && (
                <p role="note" className="border border-signal/70 bg-graphite/80 px-2.5 py-1.5 text-[11px] text-signal">
                  {t("atob.hasTollWarning")}
                </p>
              )}
              {!route.hasToll && avoidTolls && !route.tollAvoidanceEnforced && (
                <p role="note" className="border border-line bg-graphite/80 px-2.5 py-1.5 text-[11px] text-ash">
                  {t("atob.tollUnenforcedWarning")}
                </p>
              )}
            </div>
          ) : null}

          {/* SAVE FORM — reuses existing createRoute server action & public.routes schema */}
          <form action={formAction} className="space-y-3 border-t border-line pt-3">
            <input type="hidden" name="waypoints" value={JSON.stringify(simplifiedWaypoints)} />
            <Field
              label={t("fTitle")}
              name="title"
              maxLength={80}
              required
              value={title}
              onChange={(e) => {
                setTitleTouched(true);
                setTitle(e.target.value);
              }}
            />
            <Field
              label={t("fDescription")}
              name="description"
              maxLength={500}
              value={description}
              onChange={(e) => {
                setDescTouched(true);
                setDescription(e.target.value);
              }}
            />
            {(waypointProblem || formState.error) && (
              <p role="alert" className="border border-signal p-3 text-sm">
                {tt(waypointProblem ?? formState.error ?? "auth.generic")}
              </p>
            )}
            <Button disabled={!canSave}>{t("save")}</Button>
          </form>
        </div>
      </div>
    </div>
  );
}
