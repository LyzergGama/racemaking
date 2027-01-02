"use client";

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useTranslations } from "next-intl";
import type { SessionKind } from "@/features/sessions/lifecycle";
import { formatDiscoveryDistance } from "./discovery/distance";
import { DiscoveryMarkers, type MarkerHandlers, type MarkerLabels } from "./discovery/markers";
import type { SessionMapMeta } from "./discovery/quickPreview";
import { isFrozenSession, type DiscoveryResult, type DiscoverySort } from "./discovery/types";

/** Renders nothing itself; keeps the accessible DOM markers on the map in sync with nearby discovery results, 9-kind visual identity, zoom clusters, and selection. */
export function DiscoveryMarkersLayer({
  map,
  result,
  sort,
  selectedSpotKey,
  mapMeta,
  onSelectSpot,
  onZoomCluster,
}: {
  map: MapLibreMap | null;
  result: DiscoveryResult | null;
  sort: DiscoverySort;
  selectedSpotKey: string | null;
  mapMeta?: ReadonlyMap<string, SessionMapMeta>;
} & MarkerHandlers) {
  const t = useTranslations();
  const labels = useRef<MarkerLabels>({ stack: () => "", single: () => "" });
  const handlers = useRef<MarkerHandlers>({ onSelectSpot, onZoomCluster });
  const manager = useRef<DiscoveryMarkers | null>(null);
  const resultRef = useRef(result);
  const sortRef = useRef(sort);
  const selectedRef = useRef(selectedSpotKey);
  const metaRef = useRef(mapMeta);
  const zoomRef = useRef<number>(11);

  useEffect(() => {
    labels.current = {
      stack: (n) => t("discovery.markerStack", { n }),
      cluster: (n) => t("discovery.markerCluster", { n }),
      single: (spot, sessionKind?: SessionKind | null) => {
        const s = spot.sessions[0];
        const category =
          sessionKind && t.has(`sessions.kind.${sessionKind}`)
            ? t(`sessions.kind.${sessionKind}`)
            : t(`discovery.category.${s.category}`);
        const distance = formatDiscoveryDistance(s.distanceM);
        return isFrozenSession(s)
          ? t("discovery.markerSingleFrozen", { category, distance })
          : t("discovery.markerSingle", { category, distance });
      },
    };
    handlers.current = { onSelectSpot, onZoomCluster };
    manager.current?.setLabels(labels.current);
  });

  useEffect(() => {
    if (!map) return;
    let gone = false;
    zoomRef.current = typeof map.getZoom === "function" ? map.getZoom() : 11;

    const onZoomEnd = () => {
      const nextZoom = typeof map.getZoom === "function" ? map.getZoom() : 11;
      zoomRef.current = nextZoom;
      manager.current?.update(
        resultRef.current,
        sortRef.current,
        selectedRef.current,
        metaRef.current,
        nextZoom,
      );
    };

    import("maplibre-gl").then((ml) => {
      if (gone) return;
      manager.current = new DiscoveryMarkers(
        map,
        ml,
        {
          stack: (n) => labels.current.stack(n),
          cluster: (n) => labels.current.cluster?.(n) ?? labels.current.stack(n),
          single: (s, k) => labels.current.single(s, k),
        },
        {
          onSelectSpot: (k) => handlers.current.onSelectSpot(k),
          onZoomCluster: (center, targetZoom) => {
            if (handlers.current.onZoomCluster) {
              handlers.current.onZoomCluster(center, targetZoom);
            } else {
              map.easeTo({ center, zoom: targetZoom, duration: 350 });
            }
          },
        },
      );
      manager.current.update(
        resultRef.current,
        sortRef.current,
        selectedRef.current,
        metaRef.current,
        zoomRef.current,
      );
      map.on("zoomend", onZoomEnd);
    });
    return () => {
      gone = true;
      map.off("zoomend", onZoomEnd);
      manager.current?.destroy();
      manager.current = null;
    };
  }, [map]);

  useEffect(() => {
    resultRef.current = result;
    sortRef.current = sort;
    selectedRef.current = selectedSpotKey;
    metaRef.current = mapMeta;
    manager.current?.update(result, sort, selectedSpotKey, mapMeta, zoomRef.current);
  }, [result, sort, selectedSpotKey, mapMeta]);

  return null;
}

