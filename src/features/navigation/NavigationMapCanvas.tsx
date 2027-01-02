"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as MapLibreMap, Marker as MapLibreMarker } from "maplibre-gl";
import { useTranslations } from "next-intl";
import { MAP_COLORS } from "@/components/map/colors";
import { haversineM } from "@/lib/geo/distance";
import { INDONESIA_VIEW } from "@/lib/geo/constants";
import type { MapProviderConfig } from "@/lib/map/provider";
import {
  classifyMapError,
  MAP_DEGRADED_NOTICE_MS,
  MAP_LOAD_TIMEOUT_MS,
  type MapStatus,
} from "@/features/map/discovery/mapStatus";
import type { LiveParticipantView } from "@/features/live-session/types";
import { headingDeltaDeg, polylineBounds, splitRouteAtProgress } from "./geo";
import { GpsMarkerAnimator, type InterpolatedMarkerFrame } from "./markerInterpolation";
import type {
  GpsSignalState,
  LivePosition,
  NavigationDestination,
  NavigationPhase,
  NavigationProgress,
  NavigationRoute,
} from "./types";

export type CameraMode = "heading_up" | "north_up";

type Props = {
  provider: MapProviderConfig;
  position: LivePosition | null;
  gpsState?: GpsSignalState;
  destination: NavigationDestination | null;
  route: NavigationRoute | null;
  progress: NavigationProgress | null;
  phase: NavigationPhase;
  cameraMode: CameraMode;
  following: boolean;
  fitTrigger: number;
  remoteParticipants?: LiveParticipantView[];
  onSelectParticipant?: (member: LiveParticipantView) => void;
  focusPoint?: { lng: number; lat: number; seq: number } | null;
  onUserDrag: () => void;
  onMapClickDestination?: (lng: number, lat: number) => void;
  onStatus?: (status: MapStatus) => void;
};

const SRC_PASSED = "nav-route-passed";
const SRC_REMAINING = "nav-route-remaining";
const SRC_ACCURACY = "nav-gps-accuracy";
const SRC_HEADING = "nav-gps-heading";
const SRC_PUCK = "nav-gps-puck";
const SRC_DEST = "nav-destination";

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const EARTH_R = 6371008.8;
const DEG = Math.PI / 180;

function offsetPoint(lng: number, lat: number, distM: number, bearingDeg: number): [number, number] {
  const rad = bearingDeg * DEG;
  const dLat = (distM * Math.cos(rad)) / EARTH_R;
  const dLng = (distM * Math.sin(rad)) / (EARTH_R * Math.cos(lat * DEG));
  return [lng + dLng / DEG, lat + dLat / DEG];
}

function makeCircleFeature(lng: number, lat: number, radiusM: number): GeoJSON.FeatureCollection {
  const r = Math.max(4, Math.min(180, radiusM));
  const ring: [number, number][] = [];
  const steps = 32;
  for (let i = 0; i <= steps; i += 1) {
    ring.push(offsetPoint(lng, lat, r, (i / steps) * 360));
  }
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } }],
  };
}

function makeHeadingConeFeature(lng: number, lat: number, headingDeg: number | null): GeoJSON.FeatureCollection {
  if (headingDeg === null || !Number.isFinite(headingDeg)) return EMPTY_FC;
  const tip = offsetPoint(lng, lat, 32, headingDeg);
  const left = offsetPoint(lng, lat, 26, headingDeg - 28);
  const right = offsetPoint(lng, lat, 26, headingDeg + 28);
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [[[lng, lat], left, tip, right, [lng, lat]]],
        },
      },
    ],
  };
}

function lineFeature(coords: [number, number][]): GeoJSON.FeatureCollection {
  if (coords.length < 2) return EMPTY_FC;
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }],
  };
}

function pointFeature(coord: [number, number] | null): GeoJSON.FeatureCollection {
  if (!coord) return EMPTY_FC;
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: coord } }],
  };
}

function setSource(map: MapLibreMap, id: string, data: GeoJSON.FeatureCollection) {
  const src = map.getSource(id) as GeoJSONSource | undefined;
  src?.setData(data);
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isSignalLostState(state: GpsSignalState): boolean {
  return state === "lost" || state === "denied" || state === "unsupported" || state === "insecure";
}

function isGuidingPhase(phase: NavigationPhase): boolean {
  return phase === "navigating" || phase === "rerouting";
}

/**
 * Dedicated client-only MapLibre canvas for standalone GPS navigation.
 * Supports 3D pitch, heading-up rotation, passed/remaining route highlighting,
 * smooth requestAnimationFrame-interpolated live GPS puck + heading cone + accuracy halo
 * (strictly visual and isolated from actual GPS/routing state),
 * and map-tap destination selection without touching the rotation-locked discovery MapCanvas.
 */
export function NavigationMapCanvas({
  provider,
  position,
  gpsState = "locked",
  destination,
  route,
  progress,
  phase,
  cameraMode,
  following,
  fitTrigger,
  remoteParticipants = [],
  onSelectParticipant,
  focusPoint = null,
  onUserDrag,
  onMapClickDestination,
  onStatus,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const loadedRef = useRef(false);
  const initialFramedRef = useRef(false);
  const animatorRef = useRef<GpsMarkerAnimator | null>(null);
  const remoteMarkersRef = useRef<
    Map<
      string,
      {
        marker: MapLibreMarker;
        animator: GpsMarkerAnimator;
        rootEl: HTMLButtonElement;
        photoWrapEl: HTMLDivElement;
        arrowEl: HTMLSpanElement;
        nameEl: HTMLSpanElement;
        dotEl: HTMLSpanElement;
        photoUrl: string | null;
        member: LiveParticipantView;
      }
    >
  >(new Map());
  const prevMarkerPhaseRef = useRef<NavigationPhase>(phase);
  const [mapReadySeq, setMapReadySeq] = useState(0);
  const t = useTranslations("map");

  const statusRef = useRef(onStatus);
  const dragRef = useRef(onUserDrag);
  const clickRef = useRef(onMapClickDestination);
  const selectParticipantRef = useRef(onSelectParticipant);
  const phaseRef = useRef(phase);

  useEffect(() => {
    statusRef.current = onStatus;
    dragRef.current = onUserDrag;
    clickRef.current = onMapClickDestination;
    selectParticipantRef.current = onSelectParticipant;
    phaseRef.current = phase;
  });

  useEffect(() => {
    let map: MapLibreMap | undefined;
    let dead = false;
    let loaded = false;
    let failed = false;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    let degradedTimer: ReturnType<typeof setTimeout> | undefined;
    let lastAccuracyRender: { lng: number; lat: number; radiusM: number } | null = null;
    let lastHeadingVisible = false;
    let lastStalePaint: boolean | null = null;

    const report = (s: MapStatus) => {
      if (!dead) statusRef.current?.(s);
    };
    const fail = () => {
      if (failed || loaded) return;
      failed = true;
      clearTimeout(loadTimer);
      report("failed");
    };

    const applyVisualFrame = (frame: InterpolatedMarkerFrame) => {
      const m = mapRef.current;
      if (!m || !loadedRef.current || dead) return;

      setSource(m, SRC_PUCK, pointFeature([frame.lng, frame.lat]));

      const accChanged =
        !lastAccuracyRender ||
        Math.abs(lastAccuracyRender.radiusM - frame.accuracyM) > 0.25 ||
        haversineM([lastAccuracyRender.lng, lastAccuracyRender.lat], [frame.accuracyLng, frame.accuracyLat]) > 0.25;
      if (accChanged) {
        lastAccuracyRender = { lng: frame.accuracyLng, lat: frame.accuracyLat, radiusM: frame.accuracyM };
        setSource(m, SRC_ACCURACY, makeCircleFeature(frame.accuracyLng, frame.accuracyLat, frame.accuracyM));
      }

      if (frame.stale || frame.headingDeg === null) {
        if (lastHeadingVisible) {
          lastHeadingVisible = false;
          setSource(m, SRC_HEADING, EMPTY_FC);
        }
      } else {
        lastHeadingVisible = true;
        setSource(m, SRC_HEADING, makeHeadingConeFeature(frame.lng, frame.lat, frame.headingDeg));
      }

      if (lastStalePaint !== frame.stale) {
        lastStalePaint = frame.stale;
        try {
          m.setPaintProperty("nav-gps-puck-dot", "circle-color", frame.stale ? MAP_COLORS.ash : MAP_COLORS.acid);
          m.setPaintProperty("nav-gps-puck-dot", "circle-opacity", frame.stale ? 0.72 : 1);
          m.setPaintProperty("nav-gps-accuracy-fill", "fill-opacity", frame.stale ? 0.07 : 0.14);
        } catch {
          // Ignore if style is tearing down
        }
      }
    };

    const clearVisualMarker = () => {
      const m = mapRef.current;
      lastAccuracyRender = null;
      lastHeadingVisible = false;
      lastStalePaint = null;
      if (!m || !loadedRef.current || dead) return;
      setSource(m, SRC_PUCK, EMPTY_FC);
      setSource(m, SRC_ACCURACY, EMPTY_FC);
      setSource(m, SRC_HEADING, EMPTY_FC);
    };

    const animator = new GpsMarkerAnimator({
      onFrame: applyVisualFrame,
      onClear: clearVisualMarker,
    });
    animatorRef.current = animator;

    const remoteMarkers = remoteMarkersRef.current;

    const handleVisibilityChange = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState === "hidden") {
        animator.pauseLoop();
        for (const entry of remoteMarkers.values()) entry.animator.pauseLoop();
      } else {
        animator.syncNow();
        for (const entry of remoteMarkers.values()) entry.animator.syncNow();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    report("loading");

    (async () => {
      try {
        const ml = await import("maplibre-gl");
        mlRef.current = ml;
        ml.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
        if (dead || !el.current) return;

        map = new ml.Map({
          container: el.current,
          style: provider.styleUrl,
          center: INDONESIA_VIEW.center,
          zoom: INDONESIA_VIEW.zoom,
          attributionControl: false,
          dragRotate: true,
          pitchWithRotate: true,
          maxPitch: 60,
        });

        map.addControl(
          new ml.AttributionControl({ compact: true, customAttribution: provider.attribution }),
          "bottom-right",
        );

        loadTimer = setTimeout(fail, MAP_LOAD_TIMEOUT_MS);

        map.on("error", (ev) => {
          const kind = classifyMapError(
            ev as unknown as Parameters<typeof classifyMapError>[0],
            provider.styleUrl,
            loaded,
          );
          if (kind === "failed") return fail();
          if (failed) return;
          report("degraded");
          clearTimeout(degradedTimer);
          degradedTimer = setTimeout(() => report("ready"), MAP_DEGRADED_NOTICE_MS);
        });

        map.on("dragstart", (ev) => {
          if (ev.originalEvent) dragRef.current();
        });
        map.on("rotatestart", (ev) => {
          if (ev.originalEvent) dragRef.current();
        });
        map.on("click", (ev) => {
          if (phaseRef.current === "idle") {
            clickRef.current?.(ev.lngLat.lng, ev.lngLat.lat);
          }
        });

        map.once("load", () => {
          if (!map || dead || failed) return;
          loaded = true;
          loadedRef.current = true;
          mapRef.current = map;
          clearTimeout(loadTimer);

          map.addSource(SRC_PASSED, { type: "geojson", data: EMPTY_FC });
          map.addSource(SRC_REMAINING, { type: "geojson", data: EMPTY_FC });
          map.addSource(SRC_ACCURACY, { type: "geojson", data: EMPTY_FC });
          map.addSource(SRC_HEADING, { type: "geojson", data: EMPTY_FC });
          map.addSource(SRC_PUCK, { type: "geojson", data: EMPTY_FC });
          map.addSource(SRC_DEST, { type: "geojson", data: EMPTY_FC });

          map.addLayer({
            id: "nav-route-passed-line",
            type: "line",
            source: SRC_PASSED,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": MAP_COLORS.ash, "line-width": 5, "line-opacity": 0.45 },
          });
          map.addLayer({
            id: "nav-route-remaining-casing",
            type: "line",
            source: SRC_REMAINING,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": MAP_COLORS.obsidian, "line-width": 11, "line-opacity": 0.92 },
          });
          map.addLayer({
            id: "nav-route-remaining-core",
            type: "line",
            source: SRC_REMAINING,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": MAP_COLORS.signal, "line-width": 6, "line-opacity": 1 },
          });
          map.addLayer({
            id: "nav-gps-accuracy-fill",
            type: "fill",
            source: SRC_ACCURACY,
            paint: { "fill-color": MAP_COLORS.acid, "fill-opacity": 0.14 },
          });
          map.addLayer({
            id: "nav-gps-accuracy-line",
            type: "line",
            source: SRC_ACCURACY,
            paint: { "line-color": MAP_COLORS.acid, "line-width": 1.5, "line-opacity": 0.45 },
          });
          map.addLayer({
            id: "nav-gps-heading-cone",
            type: "fill",
            source: SRC_HEADING,
            paint: { "fill-color": MAP_COLORS.acid, "fill-opacity": 0.45 },
          });
          map.addLayer({
            id: "nav-destination-pin",
            type: "circle",
            source: SRC_DEST,
            paint: {
              "circle-radius": 9,
              "circle-color": MAP_COLORS.signal,
              "circle-stroke-color": MAP_COLORS.bone,
              "circle-stroke-width": 3,
            },
          });
          map.addLayer({
            id: "nav-gps-puck-dot",
            type: "circle",
            source: SRC_PUCK,
            paint: {
              "circle-radius": 8,
              "circle-color": MAP_COLORS.acid,
              "circle-stroke-color": MAP_COLORS.obsidian,
              "circle-stroke-width": 3,
            },
          });

          setMapReadySeq((n) => n + 1);
          report("ready");
        });
      } catch {
        // Do not log raw error object so style URLs or map keys never appear in browser console
        fail();
      }
    })();

    return () => {
      dead = true;
      loadedRef.current = false;
      mapRef.current = null;
      initialFramedRef.current = false;
      animator.dispose();
      if (animatorRef.current === animator) {
        animatorRef.current = null;
      }
      for (const entry of remoteMarkers.values()) {
        entry.animator.dispose();
        entry.marker.remove();
      }
      remoteMarkers.clear();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      clearTimeout(loadTimer);
      clearTimeout(degradedTimer);
      map?.remove();
    };
  }, [provider]);

  // Synchronize route & destination GeoJSON overlays (isolated from 60fps marker rAF loop)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;

    if (route) {
      if (progress && (phase === "navigating" || phase === "rerouting" || phase === "arrived")) {
        const { passed, remaining } = splitRouteAtProgress(
          route.coordinates,
          progress.segmentIndex,
          progress.snapped,
        );
        setSource(map, SRC_PASSED, lineFeature(passed));
        setSource(map, SRC_REMAINING, lineFeature(remaining));
      } else {
        setSource(map, SRC_PASSED, EMPTY_FC);
        setSource(map, SRC_REMAINING, lineFeature(route.coordinates));
      }
    } else {
      setSource(map, SRC_PASSED, EMPTY_FC);
      setSource(map, SRC_REMAINING, EMPTY_FC);
    }

    setSource(map, SRC_DEST, destination ? pointFeature([destination.lng, destination.lat]) : EMPTY_FC);
  }, [mapReadySeq, destination, route, progress, phase]);

  // Feed actual GPS fixes into the zero-re-render visual marker animator
  useEffect(() => {
    const animator = animatorRef.current;
    const prevPhase = prevMarkerPhaseRef.current;
    prevMarkerPhaseRef.current = phase;
    if (!animator || !loadedRef.current) return;

    if (!position || gpsState === "idle") {
      animator.clear();
      return;
    }

    if (isSignalLostState(gpsState)) {
      animator.freeze();
      return;
    }

    const displayCoord: [number, number] =
      progress && !progress.offRoute && isGuidingPhase(phase)
        ? progress.snapped
        : [position.lng, position.lat];

    // Cancel any in-flight guidance glide immediately when navigation stops/cancels/arrives
    const stoppedGuidance = isGuidingPhase(prevPhase) && !isGuidingPhase(phase);

    animator.pushTarget(
      {
        lng: displayCoord[0],
        lat: displayCoord[1],
        accuracyLng: position.lng,
        accuracyLat: position.lat,
        accuracyM: position.accuracyM,
        headingDeg: position.headingDeg,
        fixMonoMs: position.monoMs,
        fixTimestampMs: position.timestampMs,
        speedMps: position.speedMps,
      },
      {
        reducedMotion: prefersReducedMotion() || stoppedGuidance,
      },
    );
  }, [mapReadySeq, position, progress, phase, gpsState]);

  const lastCameraRef = useRef<{
    coord: [number, number];
    bearing: number;
    pitch: number;
    phase: NavigationPhase;
    fitTrigger: number;
  } | null>(null);

  // Synchronize camera behavior per phase & follow state (throttled when stationary to save battery/GPU)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    const reduced = prefersReducedMotion();

    try {
      if (phase === "preview" && route) {
        lastCameraRef.current = null;
        map.fitBounds(polylineBounds(route.coordinates), {
          padding: { top: 96, bottom: 260, left: 36, right: 36 },
          duration: reduced ? 0 : 500,
          pitch: 0,
          bearing: 0,
        });
        return;
      }

      if (phase === "preview" && !route && destination) {
        lastCameraRef.current = null;
        map.easeTo({
          center: [destination.lng, destination.lat],
          zoom: 14.5,
          pitch: 0,
          bearing: 0,
          duration: reduced ? 0 : 500,
          padding: { top: 48, bottom: 220, left: 0, right: 0 },
        });
        return;
      }

      if (phase === "arrived" && destination) {
        lastCameraRef.current = null;
        map.easeTo({
          center: [destination.lng, destination.lat],
          zoom: 16.5,
          pitch: 0,
          bearing: 0,
          duration: reduced ? 0 : 600,
        });
        return;
      }

      if ((phase === "navigating" || phase === "rerouting") && following && position) {
        const target: [number, number] =
          progress && !progress.offRoute ? progress.snapped : [position.lng, position.lat];
        const bearing = cameraMode === "heading_up" && position.headingDeg !== null ? position.headingDeg : 0;
        const pitch = cameraMode === "heading_up" ? 50 : 0;

        const prev = lastCameraRef.current;
        if (
          prev &&
          prev.phase === phase &&
          prev.pitch === pitch &&
          prev.fitTrigger === fitTrigger &&
          haversineM(prev.coord, target) < 1.5 &&
          headingDeltaDeg(prev.bearing, bearing) < 4
        ) {
          return;
        }
        lastCameraRef.current = { coord: target, bearing, pitch, phase, fitTrigger };

        const markerDur = animatorRef.current?.getLastDurationMs() ?? 0;
        const cameraDuration = reduced
          ? 0
          : markerDur > 0
            ? Math.max(450, Math.min(950, markerDur))
            : 450;

        map.easeTo({
          center: target,
          zoom: 16.5,
          bearing,
          pitch,
          duration: cameraDuration,
          padding: { top: 180, bottom: 160, left: 0, right: 0 },
        });
        return;
      }

      if (phase === "idle" && position && (following || !initialFramedRef.current)) {
        const target: [number, number] = [position.lng, position.lat];
        const prev = lastCameraRef.current;
        if (
          initialFramedRef.current &&
          prev &&
          prev.phase === phase &&
          prev.fitTrigger === fitTrigger &&
          haversineM(prev.coord, target) < 3
        ) {
          return;
        }
        initialFramedRef.current = true;
        lastCameraRef.current = { coord: target, bearing: 0, pitch: 0, phase, fitTrigger };
        map.easeTo({
          center: target,
          zoom: Math.max(map.getZoom(), 14.5),
          bearing: 0,
          pitch: 0,
          duration: reduced ? 0 : 450,
        });
      }
    } catch {
      // Ignore MapLibre camera errors during teardown or zero-sized headless container
    }
  }, [mapReadySeq, phase, route, position, progress, destination, cameraMode, following, fitTrigger]);

  // Synchronize remote live-session participant markers (Garage vehicle photo above marker + smooth rAF interpolation)
  useEffect(() => {
    const map = mapRef.current;
    const ml = mlRef.current;
    if (!map || !ml || !loadedRef.current) return;

    const activeIds = new Set<string>();
    const reduced = prefersReducedMotion();

    for (const member of remoteParticipants) {
      if (member.isMe || !member.isSharing || !member.liveLocation) continue;
      const loc = member.liveLocation;
      activeIds.add(member.userId);

      let entry = remoteMarkersRef.current.get(member.userId);
      if (!entry) {
        const rootEl = document.createElement("button");
        rootEl.type = "button";
        rootEl.className = "flex flex-col items-center cursor-pointer bg-transparent border-0 p-0 focus:outline-none";
        rootEl.setAttribute("data-testid", `live-participant-marker-${member.username}`);
        rootEl.setAttribute(
          "aria-label",
          member.vehicleSnapshot ? `${member.displayName} — ${member.vehicleSnapshot.label}` : member.displayName,
        );

        // Selected Garage vehicle image displayed above the participant map marker
        const photoWrapEl = document.createElement("div");
        photoWrapEl.className =
          "h-10 w-14 overflow-hidden border-2 bg-obsidian shadow-lg flex items-center justify-center";

        const nameEl = document.createElement("span");
        nameEl.className =
          "mt-0.5 max-w-[116px] truncate border border-line bg-obsidian/95 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-bone shadow";

        const pinWrap = document.createElement("span");
        pinWrap.className = "relative mt-0.5 flex h-5 w-5 items-center justify-center";

        const arrowEl = document.createElement("span");
        arrowEl.className = "absolute -top-2 text-[10px] leading-none font-bold";
        arrowEl.textContent = "▲";
        arrowEl.style.transformOrigin = "50% 14px";

        const dotEl = document.createElement("span");
        dotEl.className = "h-3.5 w-3.5 rounded-full border-2 border-obsidian shadow";

        pinWrap.appendChild(arrowEl);
        pinWrap.appendChild(dotEl);
        rootEl.appendChild(photoWrapEl);
        rootEl.appendChild(nameEl);
        rootEl.appendChild(pinWrap);

        const marker = new ml.Marker({ element: rootEl, anchor: "bottom" })
          .setLngLat([loc.lng, loc.lat])
          .addTo(map);

        const remoteAnimator = new GpsMarkerAnimator({
          onFrame(frame) {
            marker.setLngLat([frame.lng, frame.lat]);
            if (frame.headingDeg !== null && !frame.stale) {
              arrowEl.style.display = "block";
              arrowEl.style.transform = `rotate(${Math.round(frame.headingDeg)}deg)`;
            } else {
              arrowEl.style.display = "none";
            }
          },
          onClear() {
            // Marker removal handled explicitly when member stops sharing
          },
        });

        const created = {
          marker,
          animator: remoteAnimator,
          rootEl,
          photoWrapEl,
          arrowEl,
          nameEl,
          dotEl,
          photoUrl: "__unset__" as string | null,
          member,
        };

        rootEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          selectParticipantRef.current?.(created.member);
        });

        remoteMarkersRef.current.set(member.userId, created);
        entry = created;
      }

      entry.member = member;
      entry.nameEl.textContent = member.displayName;
      entry.rootEl.setAttribute(
        "aria-label",
        member.vehicleSnapshot ? `${member.displayName} — ${member.vehicleSnapshot.label}` : member.displayName,
      );

      // Update status accent colors (Acid Lime = sharing, Signal Orange = alert, Ash = stale/stopped)
      const isAlert = member.status === "off_route" || member.status === "behind";
      const isMuted =
        member.status === "stale" ||
        member.status === "disconnected" ||
        member.status === "stopped" ||
        member.status === "gps_weak";
      const borderColor = isAlert ? MAP_COLORS.signal : isMuted ? MAP_COLORS.ash : MAP_COLORS.acid;
      entry.photoWrapEl.style.borderColor = borderColor;
      entry.dotEl.style.backgroundColor = borderColor;
      entry.arrowEl.style.color = borderColor;
      entry.rootEl.style.opacity = member.status === "disconnected" ? "0.55" : member.status === "stale" ? "0.75" : "1";

      // Update Garage vehicle photo thumbnail only when URL actually changes
      if (entry.photoUrl !== member.vehiclePhotoUrl) {
        entry.photoUrl = member.vehiclePhotoUrl;
        entry.photoWrapEl.replaceChildren();
        if (member.vehiclePhotoUrl) {
          const img = document.createElement("img");
          img.src = member.vehiclePhotoUrl;
          img.alt = member.vehicleSnapshot?.label ?? member.displayName;
          img.className = "h-full w-full object-cover";
          img.loading = "lazy";
          entry.photoWrapEl.appendChild(img);
        } else {
          const fallback = document.createElement("span");
          fallback.className = "font-mono text-[9px] uppercase tracking-wider text-bone px-1 text-center";
          fallback.textContent =
            member.vehicleSnapshot?.kind === "car"
              ? "CAR"
              : member.vehicleSnapshot?.kind === "motorcycle"
                ? "MOTO"
                : "ORG";
          entry.photoWrapEl.appendChild(fallback);
        }
      }

      if (member.status === "stale" || member.status === "disconnected") {
        entry.animator.freeze();
      } else {
        const fixTs = Date.parse(loc.fix_recorded_at);
        const tsMs = Number.isFinite(fixTs) ? fixTs : Date.now();
        entry.animator.pushTarget(
          {
            lng: loc.lng,
            lat: loc.lat,
            accuracyLng: loc.lng,
            accuracyLat: loc.lat,
            accuracyM: loc.accuracy_m,
            headingDeg: loc.heading_deg,
            fixMonoMs: tsMs,
            fixTimestampMs: tsMs,
            speedMps: loc.speed_mps,
          },
          { reducedMotion: reduced },
        );
      }
    }

    // Remove markers for participants who stopped sharing, left, or were removed
    for (const [uid, entry] of remoteMarkersRef.current.entries()) {
      if (!activeIds.has(uid)) {
        entry.animator.dispose();
        entry.marker.remove();
        remoteMarkersRef.current.delete(uid);
      }
    }
  }, [mapReadySeq, remoteParticipants]);

  // Smoothly pan to a tapped participant when explicitly requested from the roster
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || !focusPoint) return;
    try {
      map.easeTo({
        center: [focusPoint.lng, focusPoint.lat],
        zoom: Math.max(map.getZoom(), 15.5),
        duration: prefersReducedMotion() ? 0 : 450,
      });
    } catch {
      // Ignore camera errors during teardown
    }
  }, [mapReadySeq, focusPoint]);

  return (
    <>
      <div
        ref={el}
        aria-label="Peta navigasi GPS"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
      />
      {provider.logo && (
        <a
          href={provider.logo.href}
          target="_blank"
          rel="noopener noreferrer"
          style={{ bottom: "calc(0.5rem + var(--map-bottom-inset, 0px))" }}
          className="absolute left-2 z-10"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={provider.logo.src} alt={t("providerLogoAlt")} className="h-6" />
        </a>
      )}
    </>
  );
}
