"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { Navigation, Radio, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import type { LngLat } from "@/lib/geo/ewkb";
import type { MapProviderConfig } from "@/lib/map/provider";
import { GpsMarkerAnimator } from "@/features/navigation/markerInterpolation";
import { useLiveSession } from "./useLiveSession";
import type { LiveParticipantView } from "./types";

const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), {
  ssr: false,
});

const ROUTE_SRC = "p9-dashboard-planned-route";
const ROUTE_LYR = "p9-dashboard-planned-route-line";

type AnimatedRemoteEntry = {
  marker: Marker;
  animator: GpsMarkerAnimator;
  el: HTMLDivElement;
  arrowEl: HTMLSpanElement;
  lastTimestampMs: number;
};

function createParticipantPinElement(member: LiveParticipantView): {
  el: HTMLDivElement;
  arrowEl: HTMLSpanElement;
} {
  const el = document.createElement("div");
  el.className = "flex flex-col items-center pointer-events-auto";

  const pill = document.createElement("div");
  pill.className =
    "mb-1 flex items-center gap-1 border border-line bg-obsidian/95 px-1.5 py-0.5 font-mono text-[10px] text-bone shadow-lg";
  if (member.vehiclePhotoUrl) {
    const img = document.createElement("img");
    img.src = member.vehiclePhotoUrl;
    img.alt = "";
    img.className = "h-4 w-5 shrink-0 object-cover";
    pill.appendChild(img);
  }
  const label = document.createElement("span");
  label.className = "max-w-[96px] truncate font-semibold";
  label.textContent = member.displayName;
  pill.appendChild(label);
  el.appendChild(pill);

  const arrowEl = document.createElement("span");
  const ringColor =
    member.status === "off_route" || member.status === "behind"
      ? "#FF4D24"
      : member.status === "stale" || member.status === "gps_weak"
        ? "#85888F"
        : "#B6FF00";
  arrowEl.className =
    "flex h-4 w-4 items-center justify-center rounded-full border-2 border-obsidian shadow-md";
  arrowEl.style.backgroundColor = ringColor;
  el.appendChild(arrowEl);

  return { el, arrowEl };
}

/**
 * Embedded live participant map inside the Organizer Session Management Dashboard (`/sessions/[id]`).
 * Reuses `useLiveSession` + `GpsMarkerAnimator` so organizers can monitor sharing participants,
 * Garage vehicle labels, planned route, and meeting destination without leaving the dashboard.
 */
export function LiveParticipantMiniMap({
  sessionId,
  active,
  provider,
  destination,
  plannedRouteCoords,
}: {
  sessionId: string;
  active: boolean;
  provider: MapProviderConfig | null;
  destination: LngLat | null;
  plannedRouteCoords?: readonly [number, number][] | null;
}) {
  const t = useTranslations("sessions.dashboard.liveMap");
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const destMarkerRef = useRef<Marker | null>(null);
  const remoteEntriesRef = useRef<Map<string, AnimatedRemoteEntry>>(new Map());

  const live = useLiveSession({
    sessionId,
    enabled: active,
    plannedRouteCoords: plannedRouteCoords ?? null,
  });

  const initialCamera = useMemo(() => {
    if (destination) {
      return { center: [destination.lng, destination.lat] as [number, number], zoom: 12, bearing: 0, pitch: 0 };
    }
    if (plannedRouteCoords && plannedRouteCoords.length > 0) {
      const [lng, lat] = plannedRouteCoords[0];
      return { center: [lng, lat] as [number, number], zoom: 11, bearing: 0, pitch: 0 };
    }
    return { center: [106.827, -6.175] as [number, number], zoom: 10, bearing: 0, pitch: 0 };
  }, [destination, plannedRouteCoords]);

  const onReady = useCallback((m: MapLibreMap) => {
    setMap(m);
    return () => {
      setMap(null);
    };
  }, []);

  // Draw destination pin and optional planned route polyline
  useEffect(() => {
    if (!map) return;
    let gone = false;

    void import("maplibre-gl").then((ml) => {
      if (gone) return;
      mlRef.current = ml;

      if (destination) {
        destMarkerRef.current?.remove();
        const pin = document.createElement("div");
        pin.className =
          "h-4 w-4 border-2 border-bone bg-signal shadow-[0_0_12px_rgba(255,77,36,0.8)]";
        pin.style.clipPath = "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)";
        pin.setAttribute("aria-label", "Destination");
        destMarkerRef.current = new ml.Marker({ element: pin, anchor: "center" })
          .setLngLat([destination.lng, destination.lat])
          .addTo(map);
      }

      if (plannedRouteCoords && plannedRouteCoords.length >= 2) {
        const geojson = {
          type: "Feature" as const,
          properties: {},
          geometry: {
            type: "LineString" as const,
            coordinates: plannedRouteCoords as [number, number][],
          },
        };
        const applyLine = () => {
          if (gone) return;
          if (!map.getSource(ROUTE_SRC)) {
            map.addSource(ROUTE_SRC, { type: "geojson", data: geojson });
          }
          if (!map.getLayer(ROUTE_LYR)) {
            map.addLayer({
              id: ROUTE_LYR,
              type: "line",
              source: ROUTE_SRC,
              paint: { "line-color": "#FF4D24", "line-width": 3, "line-opacity": 0.85 },
            });
          }
        };
        if (map.isStyleLoaded()) applyLine();
        else map.once("styledata", applyLine);
      }
    });

    return () => {
      gone = true;
      destMarkerRef.current?.remove();
      destMarkerRef.current = null;
    };
  }, [map, destination, plannedRouteCoords]);

  // Smoothly interpolate sharing participants' markers using GpsMarkerAnimator
  useEffect(() => {
    if (!map || !mlRef.current) return;
    const ml = mlRef.current;
    const entries = remoteEntriesRef.current;
    const activeIds = new Set(live.sharingMembers.map((m) => m.userId));

    for (const [uid, entry] of entries) {
      if (!activeIds.has(uid)) {
        entry.animator.dispose();
        entry.marker.remove();
        entries.delete(uid);
      }
    }

    for (const member of live.sharingMembers) {
      const loc = member.liveLocation;
      if (!loc) continue;
      let entry = entries.get(member.userId);
      if (!entry) {
        const { el, arrowEl } = createParticipantPinElement(member);
        const marker = new ml.Marker({ element: el, anchor: "bottom" })
          .setLngLat([loc.lng, loc.lat])
          .addTo(map);
        const animator = new GpsMarkerAnimator({
          onFrame(frame) {
            marker.setLngLat([frame.lng, frame.lat]);
          },
        });
        entry = { marker, animator, el, arrowEl, lastTimestampMs: 0 };
        entries.set(member.userId, entry);
      }
      const ts = Date.parse(loc.fix_recorded_at) || Date.now();
      if (ts !== entry.lastTimestampMs) {
        entry.lastTimestampMs = ts;
        entry.animator.pushTarget({
          lat: loc.lat,
          lng: loc.lng,
          accuracyLng: loc.lng,
          accuracyLat: loc.lat,
          accuracyM: loc.accuracy_m ?? 25,
          headingDeg: loc.heading_deg ?? null,
          speedMps: loc.speed_mps ?? null,
          fixTimestampMs: ts,
          fixMonoMs: performance.now(),
        });
      }
    }
  }, [map, live.sharingMembers]);

  useEffect(() => {
    const entries = remoteEntriesRef.current;
    return () => {
      for (const entry of entries.values()) {
        entry.animator.dispose();
        entry.marker.remove();
      }
      entries.clear();
    };
  }, []);

  return (
    <section
      aria-label={t("title")}
      data-testid="organizer-live-participant-map"
      className="space-y-3 border border-line bg-obsidian/90 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio
            size={15}
            className={live.realtimeConnected ? "text-acid" : "text-ash"}
            aria-hidden
          />
          <h3 className="font-display text-xl leading-none tracking-wide text-bone">
            {t("title")}
          </h3>
          <span className="inline-flex items-center gap-1 border border-line bg-graphite px-2 py-0.5 font-mono text-[10px] tabular-nums text-bone">
            <Users size={11} className="text-acid" aria-hidden />
            {t("sharingCount", { n: live.sharingMembers.length })}
          </span>
        </div>

        <Link
          href={`/navigate?session=${sessionId}`}
          className="rm-press inline-flex min-h-9 items-center gap-1.5 border border-signal bg-signal px-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-obsidian hover:opacity-95"
        >
          <Navigation size={13} aria-hidden />
          <span>{t("openFullNav")}</span>
        </Link>
      </div>

      {!active ? (
        <p className="border border-line bg-graphite p-3 text-xs text-ash">{t("inactiveNote")}</p>
      ) : provider ? (
        <div className="relative h-72 w-full overflow-hidden border border-line bg-graphite">
          <MapCanvas provider={provider} initialCamera={initialCamera} onReady={onReady} />
          {live.sharingMembers.length === 0 && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 border border-line bg-obsidian/90 px-3 py-2 text-center font-mono text-[11px] text-ash backdrop-blur-sm">
              {t("noSharingYet")}
            </div>
          )}
        </div>
      ) : (
        <p className="border border-line bg-graphite p-3 text-xs text-ash">{t("mapUnavailable")}</p>
      )}
    </section>
  );
}
