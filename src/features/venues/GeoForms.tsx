"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import type { MapProviderConfig } from "@/lib/map/provider";
import { AreaField, SelectField, TextField } from "@/features/sessions/controls";
import { saveBoundary, saveTrack, type GeoFormState } from "./geometry-actions";
import { GeoEditor, readGeometry } from "./GeoEditor";
import { impliedDirection, type GeoLine, type GeoMultiPolygon, type GeoPolygon } from "./geometry";
import { DIRECTIONS, LAYOUT_KINDS, directionsFor, isLayoutKind, type Direction, type LayoutKind } from "./geometry-schema";
import { DISCIPLINES } from "./model";
import type { TrackDetail } from "./geometry-queries";
const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";
const text = (g: unknown) => (g ? JSON.stringify(g) : "");

function useErr(state: GeoFormState) {
  const t = useTranslations();
  const msg = (k?: string) => (k && t.has(k) ? t(k) : t("auth.generic"));
  return { t, err: (field: string) => (state.error && state.field === field ? msg(state.error) : undefined), top: state.error && !state.field ? msg(state.error) : undefined, detail: state.detail };
}
const Detail = ({ text: d }: { text?: string }) => (d ? <p className="break-words font-mono text-[11px] text-ash">{d}</p> : null);

export function BoundaryForm({ venueId, boundaryId, initial, notes, provider }: { venueId: string; boundaryId?: string; initial?: GeoPolygon | GeoMultiPolygon; notes?: string | null; provider: MapProviderConfig | null }) {
  const [state, action, pending] = useActionState(saveBoundary, {} as GeoFormState);
  const { t, err, top, detail } = useErr(state);
  const [geojson, setGeojson] = useState(text(initial));
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="venueId" value={venueId} /><input type="hidden" name="boundaryId" value={boundaryId ?? ""} />
      <p role="note" className="border border-line p-3 text-xs text-ash">{t("admin.venues.geo.boundary.rule")}</p>
      {top && <p role="alert" className="border border-signal p-3 text-sm">{top}</p>}
      <GeoEditor provider={provider} mode="polygon" name="geojson" label={t("admin.venues.geo.form.boundaryGeo")} value={geojson} onChange={setGeojson} error={err("geojson")} />
      <Detail text={state.field === "geojson" ? detail : undefined} />
      <AreaField id="notes" label={t("admin.venues.geo.form.notes")} defaultValue={notes ?? ""} maxLength={1000} error={err("notes")} className="min-h-16" />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cn(btn, "border-signal text-signal")}>{pending ? t("admin.venues.geo.form.saving") : t("admin.venues.geo.form.saveBoundary")}</button>
        <Link href={`/admin/venues/${venueId}`} className={cn(btn, "border-line text-bone")}>{t("admin.venues.act.dismiss")}</Link>
      </div>
    </form>
  );
}

export function TrackForm({ venueId, track, boundary, provider }: { venueId: string; track?: TrackDetail; boundary?: GeoPolygon | GeoMultiPolygon | null; provider: MapProviderConfig | null }) {
  const [state, action, pending] = useActionState(saveTrack, {} as GeoFormState);
  const { t, err, top, detail } = useErr(state);
  const [kind, setKind] = useState<LayoutKind>(track?.layout_kind ?? "closed_circuit");
  const [direction, setDirection] = useState<Direction>(track?.direction ?? "counterclockwise");
  const [layout, setLayout] = useState(text(track?.layout));
  const [sf, setSf] = useState(text(track?.start_finish_line));
  const [fin, setFin] = useState(text(track?.finish_line));
  const [pick, setPick] = useState<"startFinish" | "finish" | null>(null);
  const lineGeom = readGeometry(layout, "linestring") as GeoLine | null;
  const implied = lineGeom ? impliedDirection(lineGeom.coordinates) : null;
  const onKind = (k: string) => { if (!isLayoutKind(k)) return; setKind(k); if (!directionsFor(k).includes(direction)) setDirection(directionsFor(k)[0]); if (k === "closed_circuit") setFin(""); };
  const gates = ([sf, fin].map((g) => readGeometry(g, "linestring")).filter(Boolean)) as GeoLine[];
  const gl = (k: string) => t(`admin.venues.geo.form.${k}`);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="venueId" value={venueId} /><input type="hidden" name="trackId" value={track?.id ?? ""} />
      {top && <p role="alert" className="border border-signal p-3 text-sm">{top}</p>}
      <TextField id="name" label={gl("name")} defaultValue={track?.name ?? ""} maxLength={120} required error={err("name")} />
      <AreaField id="description" label={gl("description")} defaultValue={track?.description ?? ""} maxLength={2000} error={err("description")} className="min-h-16" />
      <SelectField id="discipline" label={gl("discipline")} defaultValue={track?.discipline ?? ""} error={err("discipline")}>
        <option value="">{gl("none")}</option>{DISCIPLINES.map((d) => <option key={d} value={d}>{t(`admin.venues.discipline.${d}`)}</option>)}
      </SelectField>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id="layoutKind" label={gl("kind")} value={kind} onChange={(e) => onKind(e.target.value)} error={err("layoutKind")}>{LAYOUT_KINDS.map((k) => <option key={k} value={k}>{t(`admin.venues.geo.kind.${k}`)}</option>)}</SelectField>
        <SelectField id="direction" label={gl("direction")} value={direction} onChange={(e) => setDirection(e.target.value as Direction)} error={err("direction")}>
          {DIRECTIONS.filter((d) => directionsFor(kind).includes(d)).map((d) => <option key={d} value={d}>{t(`admin.venues.geo.direction.${d}`)}</option>)}
        </SelectField>
      </div>
      {implied && implied !== direction && directionsFor(kind).includes(implied) && (
        <p role="note" className="border border-signal p-2 text-xs">{t("admin.venues.geo.editor.impliedDirection")}: {t(`admin.venues.geo.direction.${implied}`)}{" "}
          <button type="button" className="underline" onClick={() => setDirection(implied)}>{t("admin.venues.geo.editor.useImplied")}</button></p>
      )}
      {boundary && <p className="text-xs text-ash">{t("admin.venues.geo.editor.contextBoundary")}</p>}
      <GeoEditor provider={provider} mode="linestring" name="layout" closed={kind === "closed_circuit"} label={gl("layout")} value={layout} onChange={setLayout} error={err("layout")}
        context={{ boundary, tracks: [{ id: "gates", name: "", layout: { type: "LineString", coordinates: [] }, gates }] }}
        pick={pick} onPicked={(line) => { if (pick === "startFinish") setSf(JSON.stringify(line)); if (pick === "finish") setFin(JSON.stringify(line)); setPick(null); }} />
      <Detail text={state.field === "layout" ? detail : undefined} />
      <div className="flex flex-wrap gap-2">
        {provider && <button type="button" className={cn(btn, "border-acid text-acid")} onClick={() => setPick(pick === "startFinish" ? null : "startFinish")} aria-pressed={pick === "startFinish"}>{t("admin.venues.geo.editor.pickStart")}</button>}
        {provider && kind === "point_to_point" && <button type="button" className={cn(btn, "border-acid text-acid")} onClick={() => setPick(pick === "finish" ? null : "finish")} aria-pressed={pick === "finish"}>{t("admin.venues.geo.editor.pickFinish")}</button>}
      </div>
      <AreaField id="startFinish" label={gl("startFinish")} value={sf} onChange={(e) => setSf(e.target.value)} error={err("startFinish")} rows={3} spellCheck={false} className="font-mono text-xs" />
      {kind === "point_to_point" && <AreaField id="finish" label={gl("finish")} value={fin} onChange={(e) => setFin(e.target.value)} error={err("finish")} rows={3} spellCheck={false} className="font-mono text-xs" />}
      <Detail text={state.field === "name" ? undefined : state.field === "layout" ? undefined : detail} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cn(btn, "border-signal text-signal")}>{pending ? gl("saving") : gl("saveTrack")}</button>
        <Link href={track ? `/admin/venues/${venueId}/tracks/${track.id}` : `/admin/venues/${venueId}`} className={cn(btn, "border-line text-bone")}>{t("admin.venues.act.dismiss")}</Link>
      </div>
    </form>
  );
}
