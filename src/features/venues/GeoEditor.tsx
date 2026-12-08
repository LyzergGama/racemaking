"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Redo2, Trash2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TerraDraw } from "terra-draw";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MapProviderConfig } from "@/lib/map/provider";
import { AreaField } from "@/features/sessions/controls";
import { TechLabel } from "@/components/ui";
import { GeoSchematic, drawPreviewLayers, fitPreview, type PreviewData } from "./GeoPreview";
import { asBoundary, asLine, boundsOf, closeCircuit, keepClosed, parseGeoJsonText, pixelDistance, vertexCount, type GeoGeometry, type GeoLine, type Position } from "./geometry";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
const iconBtn = "inline-flex min-h-11 min-w-11 items-center justify-center border border-line text-ash disabled:opacity-40";

/** Reads a GeoJSON text as the geometry kind this editor edits. Returns null for anything that does not parse (the field then shows its error from the server). */
export function readGeometry(text: string, mode: "polygon" | "linestring"): GeoGeometry | null {
  const g = parseGeoJsonText(text);
  if (!g.ok) return null;
  const r = mode === "polygon" ? asBoundary(g.data) : asLine(g.data);
  return r.ok ? r.data : null;
}

/**
 * Draws or pastes ONE geometry. The GeoJSON text is the source of truth submitted with the form; drawing writes it, pasting replaces it.
 * Nothing is prefilled from a guess: an empty editor stays empty. `context` is shown for orientation only (e.g. the approved boundary behind a layout).
 * `pick` lets the parent capture a two-click gate line on the same map.
 */
const START_PX = 16;
const r7 = (n: number) => Math.round(n * 1e7) / 1e7;
/** START (lime) sits on top of FINISH (orange): they share one coordinate on a closed circuit, so they are drawn as concentric dots. */
function setMarkers(map: MapLibreMap, start: Position | null, finish: Position | null, draft: Position[]) {
  const pt = (c: Position, role: string) => ({ type: "Feature" as const, properties: { role }, geometry: { type: "Point" as const, coordinates: c } });
  const markers = { type: "FeatureCollection" as const, features: [...(finish ? [pt(finish, "finish")] : []), ...(start ? [pt(start, "start")] : [])] };
  const line = { type: "FeatureCollection" as const, features: draft.length > 1 ? [{ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: draft } }] : [] };
  for (const [id, data] of [["geo-markers", markers], ["geo-draft", line]] as const) {
    const src = map.getSource(id) as { setData: (d: unknown) => void } | undefined;
    if (src) src.setData(data); else map.addSource(id, { type: "geojson", data: data as never });
  }
  if (!map.getLayer("geo-draft-line")) map.addLayer({ id: "geo-draft-line", type: "line", source: "geo-draft", paint: { "line-color": "#ff4d2e", "line-width": 3, "line-dasharray": [2, 1] } });
  if (!map.getLayer("geo-marker-finish")) map.addLayer({ id: "geo-marker-finish", type: "circle", source: "geo-markers", filter: ["==", ["get", "role"], "finish"], paint: { "circle-radius": 10, "circle-color": "#ff8a1f", "circle-stroke-color": "#0b0b0c", "circle-stroke-width": 2 } });
  if (!map.getLayer("geo-marker-start")) map.addLayer({ id: "geo-marker-start", type: "circle", source: "geo-markers", filter: ["==", ["get", "role"], "start"], paint: { "circle-radius": 5.5, "circle-color": "#c6f432", "circle-stroke-color": "#0b0b0c", "circle-stroke-width": 2 } });
}

export function GeoEditor({ provider, mode, name, label, value, onChange, error, context, pick, onPicked, closed = false }: {
  provider: MapProviderConfig | null; mode: "polygon" | "linestring"; name: string; label: string; value: string; onChange: (text: string) => void; error?: string;
  context?: PreviewData; pick?: string | null; onPicked?: (line: GeoLine) => void;
  /** closed_circuit layout: click to place START, keep clicking, click START again to close. Point-to-point and boundaries are unaffected. */
  closed?: boolean;
}) {
  const t = useTranslations("admin.venues.geo.editor");
  const drawRef = useRef<TerraDraw | null>(null), mapRef = useRef<MapLibreMap | null>(null);
  const live = useRef({ onChange, onPicked, pick, mode, closed, value });
  const draftRef = useRef<Position[]>([]);
  const [draftCount, setDraftCount] = useState(0);
  const [hist, setHist] = useState({ undo: false, redo: false });
  useEffect(() => { live.current = { onChange, onPicked, pick, mode, closed, value }; });
  const geometry = useMemo(() => readGeometry(value, mode), [value, mode]);
  const preview: PreviewData = useMemo(() => ({
    boundary: mode === "polygon" ? (geometry as PreviewData["boundary"]) : context?.boundary,
    tracks: mode === "linestring" ? [{ id: "draft", name: "", layout: (geometry as GeoLine) ?? { type: "LineString", coordinates: [] }, gates: context?.tracks?.[0]?.gates ?? [], active: true }].filter((k) => k.layout.coordinates.length > 1) : [],
  }), [geometry, context, mode]);

  // Keep the context layers in step with what was typed or pasted (not the terra-draw feature, which the user is manipulating).
  useEffect(() => { const m = mapRef.current; if (m && m.isStyleLoaded()) drawPreviewLayers(m, mode === "polygon" ? { boundary: null, tracks: [] } : preview); }, [preview, mode]);

  const circuit = closed && mode === "linestring";
  const syncMarkers = () => {
    const m = mapRef.current;
    if (!m || !m.isStyleLoaded() || !circuit) return;
    const c = (geometry as GeoLine | null)?.coordinates;
    const closedNow = !!c && c.length >= 4 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1];
    const d = draftRef.current;
    setMarkers(m, closedNow ? c![0] : (d[0] ?? null), closedNow ? c![c!.length - 1] : null, d);
  };
  useEffect(syncMarkers, [geometry, circuit, draftCount]);

  const onReady = (map: MapLibreMap) => {
    mapRef.current = map; let draw: TerraDraw | undefined; let off = false; let first: Position | null = null;
    drawPreviewLayers(map, mode === "polygon" ? { boundary: null, tracks: [] } : { boundary: context?.boundary, tracks: preview.tracks });
    fitPreview(map, { boundary: context?.boundary ?? (mode === "polygon" ? (geometry as PreviewData["boundary"]) : null), tracks: preview.tracks });
    // Hands a finished circuit to Terra Draw so it can be edited with the normal select/drag/undo tools.
    const handoff = (line: GeoLine) => {
      const d = drawRef.current; if (!d) return;
      d.clear(); d.addFeatures([{ type: "Feature", properties: { mode: "linestring" }, geometry: line as never }]); d.setMode("select");
    };
    const click = (e: { lngLat: { lng: number; lat: number }; point: { x: number; y: number } }) => {
      const L = live.current;
      const pt: Position = [r7(e.lngLat.lng), r7(e.lngLat.lat)];
      if (L.pick) {
        if (!first) { first = pt; return; }
        L.onPicked?.({ type: "LineString", coordinates: [first, pt] }); first = null; return;
      }
      // Closed circuit: place START, keep clicking, click START again to close. Only while the field holds no layout yet.
      if (!(L.closed && L.mode === "linestring") || readGeometry(L.value, "linestring")) return;
      const d = draftRef.current;
      if (d.length > 0 && pixelDistance(e.point, map.project(d[0])) <= START_PX) {
        const line = closeCircuit(d);
        if (!line) return; // fewer than 3 vertices: a click on START is not a vertex and not a closure
        draftRef.current = []; setDraftCount(0);
        L.onChange(JSON.stringify(line)); handoff(line); return;
      }
      if (d.length > 0 && pixelDistance(e.point, map.project(d[d.length - 1])) < 4) return; // second click of a double-click
      draftRef.current = [...d, pt]; setDraftCount(draftRef.current.length);
    };
    map.on("click", click);
    syncMarkers();
    (async () => {
      const [td, adapter] = await Promise.all([import("terra-draw"), import("terra-draw-maplibre-gl-adapter")]);
      if (off) return;
      const drawMode = mode === "polygon" ? new td.TerraDrawPolygonMode() : new td.TerraDrawLineStringMode();
      draw = new td.TerraDraw({
        adapter: new adapter.TerraDrawMapLibreGLAdapter({ map }),
        modes: [drawMode, new td.TerraDrawSelectMode({ flags: { polygon: { feature: { coordinates: { midpoints: true, draggable: true, deletable: true } } }, linestring: { feature: { coordinates: { midpoints: true, draggable: true, deletable: true } } } } })],
        undoRedo: { sessionLevel: new td.TerraDrawSessionUndoRedo() },
      });
      const d = draw; drawRef.current = d;
      const wanted = mode === "polygon" ? "Polygon" : "LineString";
      const read = () => {
        const f = d.getSnapshot().find((x) => x.geometry.type === wanted);
        if (f && live.current.closed && f.geometry.type === "LineString") {
          // Dragging START or FINISH of a closed circuit moves both: the layout stays closed.
          const prev = readGeometry(live.current.value, "linestring") as GeoLine | null;
          const coords = f.geometry.coordinates as Position[];
          const fixed = keepClosed(prev?.coordinates ?? null, coords);
          if (fixed !== coords) d.updateFeatureGeometry(f.id as string, { type: "LineString", coordinates: fixed });
          live.current.onChange(JSON.stringify({ type: "LineString", coordinates: fixed })); return;
        }
        live.current.onChange(f ? JSON.stringify(f.geometry) : "");
      };
      d.on("finish", (id, ctx) => {
        if (ctx.action === "draw") {
          const older = d.getSnapshot().filter((f) => f.geometry.type === wanted && f.id !== id).map((f) => f.id as string);
          if (older.length) d.removeFeatures(older);
          d.setMode("select"); d.selectFeature(id);
        }
        read();
      });
      d.on("history", () => { setHist({ undo: d.canUndo(), redo: d.canRedo() }); read(); });
      d.start();
      const initial = readGeometry(live.current.value, mode);
      if (initial && initial.type === (wanted === "Polygon" ? "Polygon" : "LineString")) { d.addFeatures([{ type: "Feature", properties: { mode: mode === "polygon" ? "polygon" : "linestring" }, geometry: initial as never }]); d.setMode("select"); }
      else d.setMode(mode === "polygon" ? "polygon" : live.current.closed ? "select" : "linestring"); // closed circuits are drawn by the click handler above
    })();
    return () => { off = true; map.off("click", click); draw?.stop(); drawRef.current = null; mapRef.current = null; };
  };
  // While the parent is capturing a gate, drawing is paused so clicks are not read as vertices.
  useEffect(() => { const d = drawRef.current; if (!d) return; try { d.setMode("select"); } catch { /* mode switch before start is harmless */ } if (mapRef.current) mapRef.current.getCanvas().style.cursor = pick ? "crosshair" : ""; }, [pick]);

  const clear = () => { drawRef.current?.clear(); drawRef.current?.setMode(mode === "polygon" ? "polygon" : circuit ? "select" : "linestring"); draftRef.current = []; setDraftCount(0); onChange(""); setHist({ undo: false, redo: false }); };
  const undo = () => { if (draftRef.current.length > 0) { draftRef.current = draftRef.current.slice(0, -1); setDraftCount(draftRef.current.length); } else drawRef.current?.undo(); };
  const b = geometry ? boundsOf(geometry) : null;
  return (
    <div className="space-y-2">
      {provider ? (
        <div className="space-y-2">
          <div className="relative h-80 border border-line bg-obsidian"><MapCanvas provider={provider} onReady={onReady} /></div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={iconBtn} disabled={!hist.undo && draftCount === 0} onClick={undo} aria-label={t("undo")}><Undo2 size={18} aria-hidden /></button>
            <button type="button" className={iconBtn} disabled={!hist.redo} onClick={() => drawRef.current?.redo()} aria-label={t("redo")}><Redo2 size={18} aria-hidden /></button>
            <button type="button" className={iconBtn} onClick={clear} aria-label={t("clear")}><Trash2 size={18} aria-hidden /></button>
            <TechLabel className="ml-auto">{geometry ? `${t("stats")}: ${vertexCount(geometry)}` : "—"}</TechLabel>
          </div>
          <p className="text-xs text-ash">{mode === "polygon" ? t("polygonHint") : circuit ? t("circuitHint") : t("lineHint")}</p>
          {circuit && draftCount > 0 && <p role="status" className="border border-line p-2 text-xs"><span className="text-acid">● START</span> · {t("circuitDrawing", { n: draftCount })}</p>}
          {circuit && geometry && <p className="text-xs"><span className="text-acid">● START</span> · <span className="text-signal">● FINISH</span> · {t("circuitClosed")}</p>}
          {pick && <p role="status" className="border border-acid p-2 text-xs text-acid">{t("pickHint")}</p>}
        </div>
      ) : <GeoSchematic data={preview} />}
      <AreaField id={name} label={label} value={value} onChange={(e) => onChange(e.target.value)} error={error} hint={t("geojsonHint")} rows={6} spellCheck={false} className="font-mono text-xs" />
      {b && <p className="font-mono text-[11px] text-ash">{b.map((n) => n.toFixed(6)).join(", ")}</p>}
    </div>
  );
}
