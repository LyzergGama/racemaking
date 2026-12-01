"use client";
import dynamic from "next/dynamic";
import type { Map as MapLibreMap } from "maplibre-gl";
import { MAP_COLORS } from "@/components/map/colors";
import type { MapProviderConfig } from "@/lib/map/provider";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
/** Renders a stored route from its GeoJSON LineString. */
export function RouteView({ provider, coordinates }: { provider: MapProviderConfig; coordinates: [number, number][] }) {
  const onReady = (map: MapLibreMap) => {
    map.addSource("route", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } } });
    map.addSource("route-ends", { type: "geojson", data: { type: "FeatureCollection", features: [
      { type: "Feature", properties: { end: "start" }, geometry: { type: "Point", coordinates: coordinates[0] } },
      { type: "Feature", properties: { end: "finish" }, geometry: { type: "Point", coordinates: coordinates[coordinates.length - 1] } }] } });
    map.addLayer({ id: "route-casing", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": MAP_COLORS.obsidian, "line-width": 8 } });
    map.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": MAP_COLORS.signal, "line-width": 4 } });
    map.addLayer({ id: "route-ends", type: "circle", source: "route-ends", paint: { "circle-radius": 7, "circle-stroke-width": 2, "circle-stroke-color": MAP_COLORS.obsidian, "circle-color": ["match", ["get", "end"], "start", MAP_COLORS.acid, MAP_COLORS.signal] } });
    const xs = coordinates.map((c) => c[0]), ys = coordinates.map((c) => c[1]);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 64, duration: 0, maxZoom: 15 });
  };
  return <MapCanvas provider={provider} onReady={onReady} />;
}
