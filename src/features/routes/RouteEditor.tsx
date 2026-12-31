"use client";
import dynamic from "next/dynamic";
import { useCallback, useActionState, useRef, useState } from "react";
import { Redo2, Trash2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TerraDraw } from "terra-draw";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Button, Field, TechLabel } from "@/components/ui";
import { focusMapOnPlace } from "@/features/map/SelectedPlaceOverlay";
import { GlobalPlaceSearch } from "@/features/search/GlobalPlaceSearch";
import type { PlaceSearchResult } from "@/features/search/types";
import { ROUTE_LIMITS } from "@/lib/geo/constants";
import { routeLengthM } from "@/lib/geo/distance";
import { roundWaypoints, waypointsSchema, type Waypoint } from "@/lib/geo/route";
import { formatKm } from "@/lib/format";
import type { MapProviderConfig } from "@/lib/map/provider";
import { createRoute, type FormState } from "./actions";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
const iconBtn = "rm-press inline-flex min-h-11 min-w-11 items-center justify-center border border-line text-ash disabled:opacity-40";

export function RouteEditor({
  provider,
  headerSlot,
}: {
  provider: MapProviderConfig;
  headerSlot?: React.ReactNode;
}) {
  const t = useTranslations("routes");
  const tt = useTranslations();
  const ps = useTranslations("placeSearch");
  const [state, action, pending] = useActionState(createRoute, {} as FormState);
  const [pts, setPts] = useState<Waypoint[]>([]);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const drawRef = useRef<TerraDraw | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const onReady = useCallback((map: MapLibreMap) => {
    let draw: TerraDraw | undefined; let off = false;
    mapRef.current = map;
    (async () => {
      const [td, adapter] = await Promise.all([import("terra-draw"), import("terra-draw-maplibre-gl-adapter")]);
      if (off) return;
      draw = new td.TerraDraw({
        adapter: new adapter.TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new td.TerraDrawLineStringMode(),
          new td.TerraDrawSelectMode({ flags: { linestring: { feature: { coordinates: { midpoints: true, draggable: true, deletable: true } } } } }),
        ],
        undoRedo: { sessionLevel: new td.TerraDrawSessionUndoRedo() },
      });
      const d = draw; drawRef.current = d;
      const read = () => {
        const line = d.getSnapshot().find((f) => f.geometry.type === "LineString");
        setPts(line && line.geometry.type === "LineString" ? roundWaypoints(line.geometry.coordinates) : []);
      };
      d.on("finish", (id, ctx) => {
        if (ctx.action === "draw") { // one route per editor: keep the newest line and switch to editing
          const older = d.getSnapshot().filter((f) => f.geometry.type === "LineString" && f.id !== id).map((f) => f.id as string);
          if (older.length) d.removeFeatures(older);
          d.setMode("select"); d.selectFeature(id);
        }
        read();
      });
      d.on("history", () => { setHist({ undo: d.canUndo(), redo: d.canRedo() }); read(); });
      d.start(); d.setMode("linestring");
    })();
    return () => { off = true; draw?.stop(); drawRef.current = null; mapRef.current = null; };
  }, []);

  const handlePlaceJump = useCallback((place: PlaceSearchResult) => {
    if (mapRef.current) focusMapOnPlace(mapRef.current, place);
  }, []);

  const restart = () => { const d = drawRef.current; if (!d) return; d.clear(); d.setMode("linestring"); setPts([]); setHist({ undo: false, redo: false }); };

  const check = waypointsSchema.safeParse(pts);
  const problem = pts.length > 0 && !check.success ? check.error.issues[0]?.message : undefined;
  return (
    <div
      data-testid="manual-route-editor"
      className="relative h-full min-h-[480px] bg-obsidian [--map-bottom-inset:15rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:24rem]"
    >
      <MapCanvas provider={provider} onReady={onReady} />
      <div className="pt-safe pointer-events-none absolute left-3 right-14 top-3 z-20 md:right-auto md:w-96">
        <div className="pointer-events-auto">
          <GlobalPlaceSearch
            variant="map-overlay"
            placeholder={ps("routePlaceholder")}
            onSelect={handlePlaceJump}
            testId="route-place-search"
          />
        </div>
      </div>
      <form action={action} className="absolute inset-x-0 bottom-0 z-10 max-h-[18rem] space-y-3 overflow-y-auto border-t border-line bg-graphite p-4 md:inset-y-0 md:left-auto md:max-h-none md:w-[24rem] md:border-l md:border-t-0">
        <input type="hidden" name="waypoints" value={JSON.stringify(pts)} />
        {headerSlot ?? <h1 className="font-display text-2xl">{t("new")}</h1>}
        <TechLabel>{t("hint")}</TechLabel>
        <div className="flex items-center gap-2">
          <button type="button" className={iconBtn} disabled={!hist.undo} onClick={() => drawRef.current?.undo()} aria-label={t("undo")}><Undo2 size={18} aria-hidden /></button>
          <button type="button" className={iconBtn} disabled={!hist.redo} onClick={() => drawRef.current?.redo()} aria-label={t("redo")}><Redo2 size={18} aria-hidden /></button>
          <button type="button" className={iconBtn} onClick={restart} aria-label={t("clear")}><Trash2 size={18} aria-hidden /></button>
          <TechLabel className="ml-auto">{pts.length}/{ROUTE_LIMITS.maxWaypoints} · {formatKm(routeLengthM(pts))}</TechLabel>
        </div>
        <Field label={t("fTitle")} name="title" maxLength={80} required />
        <Field label={t("fDescription")} name="description" maxLength={500} />
        {(problem || state.error) && <p role="alert" className="border border-signal p-3 text-sm">{tt(problem ?? state.error ?? "auth.generic")}</p>}
        <Button disabled={pending || !check.success}>{t("save")}</Button>
      </form>
    </div>
  );
}
