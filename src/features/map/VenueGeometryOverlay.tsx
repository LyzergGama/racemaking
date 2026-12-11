"use client";
import { useEffect } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { drawPreviewLayers, type PreviewData } from "@/features/venues/GeoPreview";
import type { SessionGeometry } from "@/features/sessions/geometry";
import { toPreviewData } from "@/features/sessions/geometry";

const EMPTY: PreviewData = { boundary: null, tracks: [] };
/** Draws the selected session's stored boundary and layout on the discovery map, and clears them when nothing is selected. No viewport change. */
export function VenueGeometryOverlay({ map, geometry }: { map: MapLibreMap | null; geometry: SessionGeometry | null }) {
  useEffect(() => {
    if (!map) return;
    const draw = () => { try { drawPreviewLayers(map, geometry ? toPreviewData(geometry) : EMPTY); } catch { /* style not ready or map removed: nothing to draw */ } };
    if (map.isStyleLoaded()) draw(); else map.once("idle", draw);
    return () => { map.off("idle", draw); };
  }, [map, geometry]);
  return null;
}
