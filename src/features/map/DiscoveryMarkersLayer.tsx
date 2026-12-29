"use client";

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useTranslations } from "next-intl";
import { formatDiscoveryDistance } from "./discovery/distance";
import { DiscoveryMarkers, type MarkerHandlers, type MarkerLabels } from "./discovery/markers";
import { isFrozenSession, type DiscoveryResult, type DiscoverySort } from "./discovery/types";

/** Renders nothing itself; keeps the accessible DOM markers on the map in sync with nearby discovery results and selection. */
export function DiscoveryMarkersLayer({
  map,
  result,
  sort,
  selectedSpotKey,
  onSelectSpot,
}: {
  map: MapLibreMap | null;
  result: DiscoveryResult | null;
  sort: DiscoverySort;
  selectedSpotKey: string | null;
} & MarkerHandlers) {
  const t = useTranslations("discovery");
  const labels = useRef<MarkerLabels>({ stack: () => "", single: () => "" });
  const handlers = useRef<MarkerHandlers>({ onSelectSpot });
  const manager = useRef<DiscoveryMarkers | null>(null);
  const resultRef = useRef(result);
  const sortRef = useRef(sort);
  const selectedRef = useRef(selectedSpotKey);

  useEffect(() => {
    labels.current = {
      stack: (n) => t("markerStack", { n }),
      single: (spot) => {
        const s = spot.sessions[0];
        const category = t(`category.${s.category}`);
        const distance = formatDiscoveryDistance(s.distanceM);
        return isFrozenSession(s)
          ? t("markerSingleFrozen", { category, distance })
          : t("markerSingle", { category, distance });
      },
    };
    handlers.current = { onSelectSpot };
    manager.current?.setLabels(labels.current);
  });

  useEffect(() => {
    if (!map) return;
    let gone = false;
    import("maplibre-gl").then((ml) => {
      if (gone) return;
      manager.current = new DiscoveryMarkers(
        map,
        ml,
        { stack: (n) => labels.current.stack(n), single: (s) => labels.current.single(s) },
        { onSelectSpot: (k) => handlers.current.onSelectSpot(k) },
      );
      manager.current.update(resultRef.current, sortRef.current, selectedRef.current);
    });
    return () => {
      gone = true;
      manager.current?.destroy();
      manager.current = null;
    };
  }, [map]);

  useEffect(() => {
    resultRef.current = result;
    sortRef.current = sort;
    selectedRef.current = selectedSpotKey;
    manager.current?.update(result, sort, selectedSpotKey);
  }, [result, sort, selectedSpotKey]);

  return null;
}
