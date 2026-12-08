"use client";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import { cn } from "@/lib/cn";
import type { MapProviderConfig } from "@/lib/map/provider";
import { boundsOf, projector, type GeoGeometry, type GeoLine, type GeoMultiPolygon, type GeoPolygon, type Position } from "./geometry";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });

export type PreviewTrack = { id: string; name: string; layout: GeoLine; gates: GeoLine[]; active?: boolean };
export type PreviewData = { boundary?: GeoPolygon | GeoMultiPolygon | null; tracks?: PreviewTrack[] };
const rings = (g: GeoPolygon | GeoMultiPolygon): Position[][] => (g.type === "Polygon" ? g.coordinates : g.coordinates.flat());
function allGeometries(d: PreviewData): GeoGeometry[] { return [...(d.boundary ? [d.boundary] : []), ...(d.tracks ?? []).flatMap((t) => [t.layout, ...t.gates])]; }
export function previewBounds(d: PreviewData): [number, number, number, number] | null {
  const bs = allGeometries(d).map(boundsOf).filter((b): b is [number, number, number, number] => b !== null);
  return bs.length ? [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))] : null;
}

/** Schematic SVG of exactly what is stored (no basemap, no guessing). Always available, so the preview works without a map provider. */
export function GeoSchematic({ data, className }: { data: PreviewData; className?: string }) {
  const t = useTranslations("admin.venues.geo.map");
  const b = previewBounds(data);
  if (!b) return <p className="border border-line p-4 text-sm text-ash">{t("empty")}</p>;
  const W = 640, H = 360, proj = projector(b, W, H);
  const pts = (c: Position[]) => c.map((p) => proj(p).map((n) => n.toFixed(1)).join(",")).join(" ");
  return (
    <figure className={cn("border border-line bg-graphite", className)}>
      <svg role="img" aria-label={t("schematic")} viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full">
        {data.boundary && rings(data.boundary).map((r, i) => <polygon key={i} points={pts(r)} className="fill-line/30 stroke-ash" strokeWidth={1.5} strokeDasharray="6 4" />)}
        {(data.tracks ?? []).map((k) => (
          <g key={k.id} data-track={k.id}>
            <polyline points={pts(k.layout.coordinates)} fill="none" className={k.active ? "stroke-signal" : "stroke-bone/60"} strokeWidth={k.active ? 3 : 2} strokeLinejoin="round" />
            {k.gates.map((g, i) => <polyline key={i} points={pts(g.coordinates)} fill="none" className="stroke-acid" strokeWidth={4} />)}
            <circle cx={proj(k.layout.coordinates[0])[0]} cy={proj(k.layout.coordinates[0])[1]} r={4} className="fill-signal" />
          </g>
        ))}
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line p-2 font-mono text-[11px] uppercase tracking-widest text-ash">
        <span>- - {t("boundaryLegend")}</span><span>— {t("layoutLegend")}</span><span>▌{t("gateLegend")}</span><span>● {t("start")}</span>
      </figcaption>
    </figure>
  );
}

const SRC = ["geo-boundary", "geo-layouts", "geo-gates"] as const;
const feature = (geometry: GeoGeometry) => ({ type: "Feature" as const, properties: {}, geometry });
/** Draws the same stored geometry on the map. Used as read-only context (and by the editors). */
export function drawPreviewLayers(map: MapLibreMap, d: PreviewData) {
  const sets = {
    "geo-boundary": d.boundary ? [feature(d.boundary)] : [],
    "geo-layouts": (d.tracks ?? []).map((k) => ({ ...feature(k.layout), properties: { active: !!k.active } })),
    "geo-gates": (d.tracks ?? []).flatMap((k) => k.gates.map(feature)),
  };
  for (const id of SRC) {
    const data = { type: "FeatureCollection" as const, features: sets[id] };
    const src = map.getSource(id) as GeoJSONSource | undefined;
    if (src) { src.setData(data as never); continue; }
    map.addSource(id, { type: "geojson", data: data as never });
  }
  const has = (id: string) => !!map.getLayer(id);
  if (!has("geo-boundary-fill")) map.addLayer({ id: "geo-boundary-fill", type: "fill", source: "geo-boundary", paint: { "fill-color": "#8a8f98", "fill-opacity": 0.18 } });
  if (!has("geo-boundary-line")) map.addLayer({ id: "geo-boundary-line", type: "line", source: "geo-boundary", paint: { "line-color": "#c9ccd1", "line-width": 2, "line-dasharray": [3, 2] } });
  if (!has("geo-layouts-line")) map.addLayer({ id: "geo-layouts-line", type: "line", source: "geo-layouts", paint: { "line-color": ["case", ["get", "active"], "#ff4d2e", "#e8e6e1"], "line-width": 3 } });
  if (!has("geo-gates-line")) map.addLayer({ id: "geo-gates-line", type: "line", source: "geo-gates", paint: { "line-color": "#c6f432", "line-width": 5 } });
}
export function fitPreview(map: MapLibreMap, d: PreviewData) {
  const b = previewBounds(d);
  if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 40, duration: 0, maxZoom: 18 });
}

export function GeoMap({ provider, data, className }: { provider: MapProviderConfig | null; data: PreviewData; className?: string }) {
  const t = useTranslations("admin.venues.geo.map");
  if (!provider) return <div className="space-y-2"><p role="note" className="text-xs text-ash">{t("noProvider")}</p><GeoSchematic data={data} className={className} /></div>;
  return (
    <div className="space-y-2">
      <div role="region" aria-label={t("preview")} className={cn("relative h-80 border border-line bg-obsidian", className)}>
        <MapCanvas provider={provider} onReady={(map) => { drawPreviewLayers(map, data); fitPreview(map, data); }} />
      </div>
      <GeoSchematic data={data} className="sr-only" />
    </div>
  );
}
