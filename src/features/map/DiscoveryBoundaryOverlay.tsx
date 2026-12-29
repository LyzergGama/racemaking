"use client";

import { useEffect } from "react";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { MAP_COLORS } from "@/components/map/colors";
import { geodesicCircleGeoJSON } from "./discovery/circle";
import type { DiscoveryOrigin } from "./discovery/types";

const BOUNDARY_SRC = "rm-discovery-boundary";
const ORIGIN_SRC = "rm-discovery-origin";
const EMPTY_FC = { type: "FeatureCollection" as const, features: [] };

function originGeoJSON(origin: DiscoveryOrigin | null) {
  if (!origin) return EMPTY_FC;
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Point" as const, coordinates: [origin.lng, origin.lat] },
      },
    ],
  };
}

function drawBoundary(map: MapLibreMap, origin: DiscoveryOrigin | null) {
  const boundaryData = origin ? geodesicCircleGeoJSON(origin) : EMPTY_FC;
  const originData = originGeoJSON(origin);

  const bSrc = map.getSource(BOUNDARY_SRC) as GeoJSONSource | undefined;
  if (bSrc) bSrc.setData(boundaryData as never);
  else map.addSource(BOUNDARY_SRC, { type: "geojson", data: boundaryData as never });

  const oSrc = map.getSource(ORIGIN_SRC) as GeoJSONSource | undefined;
  if (oSrc) oSrc.setData(originData as never);
  else map.addSource(ORIGIN_SRC, { type: "geojson", data: originData as never });

  if (!map.getLayer("rm-discovery-boundary-fill")) {
    map.addLayer({
      id: "rm-discovery-boundary-fill",
      type: "fill",
      source: BOUNDARY_SRC,
      paint: { "fill-color": MAP_COLORS.signal, "fill-opacity": 0.05 },
    });
  }
  if (!map.getLayer("rm-discovery-boundary-line")) {
    map.addLayer({
      id: "rm-discovery-boundary-line",
      type: "line",
      source: BOUNDARY_SRC,
      paint: { "line-color": MAP_COLORS.signal, "line-width": 2, "line-opacity": 0.85, "line-dasharray": [4, 3] },
    });
  }
  if (!map.getLayer("rm-discovery-origin-halo")) {
    map.addLayer({
      id: "rm-discovery-origin-halo",
      type: "circle",
      source: ORIGIN_SRC,
      paint: { "circle-radius": 10, "circle-color": MAP_COLORS.signal, "circle-opacity": 0.25 },
    });
  }
  if (!map.getLayer("rm-discovery-origin-dot")) {
    map.addLayer({
      id: "rm-discovery-origin-dot",
      type: "circle",
      source: ORIGIN_SRC,
      paint: {
        "circle-radius": 5,
        "circle-color": MAP_COLORS.bone,
        "circle-stroke-color": MAP_COLORS.signal,
        "circle-stroke-width": 2,
      },
    });
  }
}

/**
 * Draws the fixed 100 km geodesic discovery boundary circle and subtle local origin indicator on the MapLibre canvas.
 * Purely visual; panning and zooming never mutate this boundary. Only Refresh Location replaces the origin.
 */
export function DiscoveryBoundaryOverlay({ map, origin }: { map: MapLibreMap | null; origin: DiscoveryOrigin | null }) {
  useEffect(() => {
    if (!map) return;
    const render = () => {
      try {
        drawBoundary(map, origin);
      } catch {
        // Style not ready or map unmounted: no-op
      }
    };
    if (map.isStyleLoaded()) render();
    else map.once("idle", render);
    return () => {
      map.off("idle", render);
    };
  }, [map, origin]);
  return null;
}
