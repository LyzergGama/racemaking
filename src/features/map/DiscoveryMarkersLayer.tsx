"use client";

import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useTranslations } from "next-intl";
import { DiscoveryMarkers, type MarkerHandlers, type MarkerLabels } from "./discovery/markers";
import type { DiscoveryResult } from "./discovery/types";

/** Renders nothing itself; keeps the DOM markers on the map in sync with the discovery result and selection. */
export function DiscoveryMarkersLayer({ map, result, selectedSpotKey, onSelectSpot, onZoomCell }: { map: MapLibreMap | null; result: DiscoveryResult | null; selectedSpotKey: string | null } & MarkerHandlers) {
  const t = useTranslations("discovery");
  const labels = useRef<MarkerLabels>({ cell: () => "", stack: () => "", single: () => "" });
  const handlers = useRef<MarkerHandlers>({ onSelectSpot, onZoomCell });
  const manager = useRef<DiscoveryMarkers | null>(null);
  const resultRef = useRef(result);
  const selectedRef = useRef(selectedSpotKey);
  useEffect(() => {
    labels.current = {
      cell: (n) => t("markerCell", { n }),
      stack: (n) => t("markerStack", { n }),
      single: (spot) => t("markerSingle", { category: t(`category.${spot.sessions[0].category}`) }),
    };
    handlers.current = { onSelectSpot, onZoomCell };
    manager.current?.setLabels(labels.current);
  });

  useEffect(() => {
    if (!map) return;
    let gone = false;
    import("maplibre-gl").then((ml) => {
      if (gone) return;
      manager.current = new DiscoveryMarkers(map, ml, { cell: (n) => labels.current.cell(n), stack: (n) => labels.current.stack(n), single: (s) => labels.current.single(s) }, { onSelectSpot: (k) => handlers.current.onSelectSpot(k), onZoomCell: (lo, la) => handlers.current.onZoomCell(lo, la) });
      manager.current.update(resultRef.current, selectedRef.current);
    });
    return () => {
      gone = true;
      manager.current?.destroy();
      manager.current = null;
    };
  }, [map]);

  useEffect(() => {
    resultRef.current = result;
    selectedRef.current = selectedSpotKey;
    manager.current?.update(result, selectedSpotKey);
  }, [result, selectedSpotKey]);
  return null;
}
