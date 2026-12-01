// DEVELOPMENT ONLY. Clustered sample layer driven by a debounced, grid-snapped viewport query.
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { MAP_COLORS } from "@/components/map/colors";
import { bboxKey } from "@/lib/geo/viewport";
import { devSamplePoints } from "./dev-samples";
export function attachDevSamples(map: MapLibreMap): () => void {
  map.addSource("dev-samples", { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 50, clusterMaxZoom: 12 });
  // Circle layers only: cluster counts would need glyphs, which are provider-specific.
  map.addLayer({ id: "dev-clusters", type: "circle", source: "dev-samples", filter: ["has", "point_count"],
    paint: { "circle-color": MAP_COLORS.signal, "circle-opacity": 0.85, "circle-stroke-color": MAP_COLORS.bone, "circle-stroke-width": 1.5, "circle-radius": ["step", ["get", "point_count"], 12, 10, 16, 30, 22, 100, 28] } });
  map.addLayer({ id: "dev-points", type: "circle", source: "dev-samples", filter: ["!", ["has", "point_count"]],
    paint: { "circle-color": MAP_COLORS.acid, "circle-radius": 6, "circle-stroke-color": MAP_COLORS.obsidian, "circle-stroke-width": 1.5 } });
  let last = ""; let timer: ReturnType<typeof setTimeout> | undefined;
  const load = async () => {
    const b = map.getBounds(); const zoom = map.getZoom();
    const bbox = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    const key = bboxKey(bbox, zoom);
    if (key === last) return; // same snapped cell: reuse what is on the map
    last = key;
    (map.getSource("dev-samples") as GeoJSONSource | undefined)?.setData(await devSamplePoints({ bbox, zoom }));
  };
  const onMove = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  const onClusterClick = async (e: { point: { x: number; y: number } }) => {
    const f = map.queryRenderedFeatures([e.point.x, e.point.y], { layers: ["dev-clusters"] })[0];
    if (!f || f.geometry.type !== "Point") return;
    const zoom = await (map.getSource("dev-samples") as GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id as number);
    map.easeTo({ center: f.geometry.coordinates as [number, number], zoom });
  };
  map.on("moveend", onMove); map.on("click", "dev-clusters", onClusterClick);
  void load();
  return () => { clearTimeout(timer); map.off("moveend", onMove); map.off("click", "dev-clusters", onClusterClick); };
}
