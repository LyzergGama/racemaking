"use client";
import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, TechLabel } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { LngLat } from "@/lib/geo/ewkb";
import { utcToLocalInput, type ZoneCode } from "@/lib/time/zones";
import { GlobalPlaceSearch } from "@/features/search/GlobalPlaceSearch";
import { createSessionDraft, updateSession, type SessionFormState } from "./actions";
import { AreaField, Section, SelectField, TextField } from "./controls";
import { MeetingPointPicker } from "./MeetingPointPicker";
import { ScheduleFields, type Schedule } from "./ScheduleFields";
import { COMPETE_CATEGORIES, RIDE_CATEGORIES, groupOf, type SessionCategory, type SessionGroup } from "./lifecycle";
import type { OwnerSession, RideVenueOption, TrackOption } from "./queries";
import { LIMITS, parseCreateInput, parseEditInput, parseLatLng } from "./schema";
import { trackLabel, tracksFor } from "./tracks";

type Props =
  | { mode: "create"; provider: MapProviderConfig | null; trackOptions: TrackOption[]; rideVenues?: RideVenueOption[]; venuesFailed: boolean }
  | { mode: "edit"; provider: MapProviderConfig | null; session: OwnerSession; scope: "full" | "wording" };

const DEFAULT_ZONE: ZoneCode = "WIB";
function initial(p: Props) {
  if (p.mode === "create") {
    return { group: "ride" as SessionGroup, category: "" as SessionCategory | "", title: "", description: "", requirements: "", vehicleKind: "", areaLabel: "", destinationLabel: "", capacity: "20",
      tz: DEFAULT_ZONE, startDate: "", startTime: "", endDate: "", endTime: "", lat: "", lng: "", residential: false, venueId: "", trackId: "" };
  }
  const s = p.session, a = utcToLocalInput(s.starts_at, DEFAULT_ZONE), b = utcToLocalInput(s.ends_at, DEFAULT_ZONE);
  return { group: groupOf(s.category), category: s.category, title: s.title, description: s.description ?? "", requirements: s.requirements ?? "", vehicleKind: s.vehicle_kind ?? "",
    areaLabel: s.area_label ?? "", destinationLabel: s.destination_label ?? "", capacity: String(s.capacity), tz: DEFAULT_ZONE, startDate: a.date, startTime: a.time, endDate: b.date, endTime: b.time,
    lat: "", lng: "", residential: false, venueId: s.venue_id ?? "", trackId: "" };
}
const count = (v: string, max: number, t: (k: string, o: { n: number; max: number }) => string) => t("counter", { n: v.length, max });

export function SessionForm(props: Props) {
  const t = useTranslations(); const c = useTranslations("create"); const ps = useTranslations("placeSearch");
  const edit = props.mode === "edit";
  const scope = edit ? props.scope : "full";
  const [f, setF] = useState(() => initial(props));
  const [selectedPlaceLabel, setSelectedPlaceLabel] = useState<string | null>(null);
  const [client, setClient] = useState<SessionFormState>({});
  const [state, action, pending] = useActionState(edit ? updateSession : createSessionDraft, {} as SessionFormState);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF((p) => ({ ...p, [k]: v })); setClient({}); };
  const shown = client.error ? client : state;
  const errorText = (key?: string) =>
  key && t.has(key) ? t(key) : t("sessions.err.fix");
  const err = (field: string) => (shown.error && shown.field === field ? errorText(shown.error) : undefined);
  const tracks = useMemo(() => (props.mode === "create" ? tracksFor(props.trackOptions, f.category) : []), [props, f.category]);
  const point: LngLat | null = useMemo(() => parseLatLng(f.lat, f.lng), [f.lat, f.lng]);
  const categories = f.group === "ride" ? RIDE_CATEGORIES : COMPETE_CATEGORIES;
  const isCompete = f.group === "compete";

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const raw = Object.fromEntries([...new FormData(e.currentTarget).entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;
    const r = props.mode === "create" ? parseCreateInput(raw, Date.now()) : parseEditInput(raw, props.scope, props.session.category, Date.now());
    if (r.ok) return; // valid: the server action runs (and validates again)
    e.preventDefault();
    setClient({ error: r.error, field: r.field });
    if (r.field) document.getElementById(r.field)?.focus();
  };

  return (
    <form action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      {edit && <input type="hidden" name="id" value={props.session.id} />}
      {shown.error && <p role="alert" className="border border-signal p-3 text-sm">{errorText(shown.error)}</p>}

      {!edit && (
        <fieldset className="space-y-2">
          <legend><TechLabel>{c("kind")}</TechLabel></legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["ride", "compete"] as const).map((g) => (
              <label key={g} className={cn("block cursor-pointer border p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-signal", f.group === g ? (g === "ride" ? "border-acid bg-graphite" : "border-signal bg-graphite") : "border-line")}>
                <input type="radio" name="group" value={g} checked={f.group === g} className="sr-only"
                  onChange={() => setF((p) => ({ ...p, group: g, category: "", venueId: "", trackId: "", destinationLabel: "" }))} />
                <span className="font-display text-2xl tracking-wide">{c(g)}</span>
                <span className="mt-1 block text-xs text-ash">{c(`${g}Hint`)}</span>
              </label>
            ))}
          </div>
          <p role="note" className="border border-line p-3 text-xs text-ash">{c(isCompete ? "competeRules" : "rideRules")}</p>
        </fieldset>
      )}

      {!edit ? (
        <SelectField id="category" label={c("fCategory")} value={f.category} onChange={(e) => setF((p) => ({ ...p, category: e.target.value as SessionCategory, venueId: "", trackId: "" }))} error={err("category")} required>
          <option value="">{c("chooseCategory")}</option>
          {categories.map((k) => <option key={k} value={k}>{t(`discovery.category.${k}`)}</option>)}
        </SelectField>
      ) : (
        <p className="font-mono text-xs uppercase tracking-widest text-ash">{t(`sessions.group.${f.group}`)} · {f.category && t(`discovery.category.${f.category}`)}</p>
      )}

      <TextField id="title" label={c("fTitle")} value={f.title} onChange={(e) => set("title", e.target.value)} maxLength={LIMITS.title} error={err("title")} hint={count(f.title, LIMITS.title, c)} required />
      <AreaField id="description" label={c("fDescription")} value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={LIMITS.description} error={err("description")} hint={count(f.description, LIMITS.description, c)} rows={5} />
      <AreaField id="requirements" label={c("fRequirements")} value={f.requirements} onChange={(e) => set("requirements", e.target.value)} maxLength={LIMITS.requirements} error={err("requirements")} hint={c("requirementsHint")} rows={3} />

      {scope === "full" && (
        <>
          <Section title={c("schedule")}>
            <ScheduleFields value={{ tz: f.tz as ZoneCode, startDate: f.startDate, startTime: f.startTime, endDate: f.endDate, endTime: f.endTime }}
              onChange={(v: Schedule) => { setF((p) => ({ ...p, ...v })); setClient({}); }} errors={{ tz: err("tz"), startDate: err("startDate"), endDate: err("endDate") }} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id="capacity" type="number" inputMode="numeric" min={LIMITS.capacityMin} max={LIMITS.capacityMax} label={c("fCapacity")} value={f.capacity} onChange={(e) => set("capacity", e.target.value)} error={err("capacity")} required />
              <SelectField id="vehicleKind" label={c("fVehicle")} value={f.vehicleKind} onChange={(e) => set("vehicleKind", e.target.value)} error={err("vehicleKind")}>
                <option value="">{t("sessions.vehicleAny")}</option>
                <option value="car">{t("discovery.vehicle.car")}</option>
                <option value="motorcycle">{t("discovery.vehicle.motorcycle")}</option>
              </SelectField>
            </div>
          </Section>
          {!isCompete && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id="areaLabel" label={c("fArea")} value={f.areaLabel} onChange={(e) => set("areaLabel", e.target.value)} maxLength={LIMITS.label} error={err("areaLabel")} hint={c("areaHint")} />
              {f.category === "convoy" && <TextField id="destinationLabel" label={c("fDestination")} value={f.destinationLabel} onChange={(e) => set("destinationLabel", e.target.value)} maxLength={LIMITS.label} error={err("destinationLabel")} />}
            </div>
          )}
        </>
      )}

      {!edit && (
        isCompete ? (
          <Section title={c("venue")}>
            {props.mode === "create" && props.venuesFailed && <p role="alert" className="border border-signal p-3 text-sm">{c("venueFailed")}</p>}
            <SelectField id="trackId" name="trackId" label={c("fTrack")} value={f.trackId}
              onChange={(e) => { const o = tracks.find((x) => x.track_id === e.target.value); setF((p) => ({ ...p, trackId: o?.track_id ?? "", venueId: o?.approved_venue_id ?? "" })); setClient({}); }}
              error={err("trackId")} hint={c("trackHint")} disabled={!f.category} required>
              <option value="">{c("chooseTrack")}</option>
              {tracks.map((o) => <option key={o.track_id} value={o.track_id}>{trackLabel(o)}</option>)}
            </SelectField>
            <input type="hidden" name="venueId" value={f.venueId} />
            {!f.category ? <p className="text-xs text-ash">{c("venueNeedCategory")}</p> : tracks.length === 0 && <p role="status" className="border border-line p-3 text-sm text-ash">{c("trackNone")}</p>}
          </Section>
        ) : (
          <Section title={c("meeting")}>
            {(props.mode === "create" && (props.rideVenues?.length ?? 0) > 0) && (
              <>
                <SelectField id="venueId" name="venueId" label={c("fRideVenue")} value={f.venueId} onChange={(e) => set("venueId", e.target.value)} error={err("venueId")} hint={c("rideVenueHint")}>
                  <option value="">{c("noRideVenue")}</option>
                  {props.rideVenues!.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.province}</option>)}
                </SelectField>
                {f.venueId && <p role="note" className="border border-line p-3 text-xs text-ash">{c("rideVenueNote")}</p>}
              </>
            )}
            {!f.venueId && (<>
            <p className="text-sm text-ash">{c("meetingHelp")}</p>
            <GlobalPlaceSearch
              variant="inline"
              label={ps("createLabel")}
              placeholder={ps("createPlaceholder")}
              testId="create-place-search"
              onSelect={(place) => {
                const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
                const suggestedArea = (place.subtitle?.split(",")[0] ?? place.name ?? "").trim().slice(0, LIMITS.label);
                setSelectedPlaceLabel(place.name ?? place.label);
                setF((s) => ({
                  ...s,
                  lat: String(round6(place.lat)),
                  lng: String(round6(place.lng)),
                  areaLabel: s.areaLabel.trim() ? s.areaLabel : suggestedArea,
                }));
                setClient({});
              }}
              onClear={() => setSelectedPlaceLabel(null)}
            />
            {selectedPlaceLabel && (
              <p role="status" className="text-xs text-acid">
                {ps("createSelectedHint", { place: selectedPlaceLabel })}
              </p>
            )}
            <MeetingPointPicker provider={props.provider} label={c("mapLabel")} value={point}
              onChange={(p) => { setSelectedPlaceLabel(null); setF((s) => ({ ...s, lat: String(p.lat), lng: String(p.lng) })); setClient({}); }} />
            <input type="hidden" name="lat" value={f.lat} />
            <input type="hidden" name="lng" value={f.lng} />
            <p role="status" className="text-sm text-ash">
              {point ? "Titik pertemuan berhasil dipilih." : "Klik peta untuk memilih titik pertemuan."}
            </p>
            <p role="status" className="text-xs text-ash">{point ? `${c("pointSet")}: ${point.lat}, ${point.lng}` : c("pointNone")}</p>
            <div role="note" className="border border-signal p-3 text-sm"><strong className="font-display text-lg tracking-wide">{c("privacyTitle")}</strong><p className="mt-1">{c("privacyBody")}</p></div>
            <label className="flex min-h-11 items-start gap-3">
              <input id="residential" name="residential" type="checkbox" checked={f.residential} onChange={(e) => set("residential", e.target.checked)} className="mt-1 size-5 accent-signal"
                aria-invalid={err("residential") ? true : undefined} aria-describedby={err("residential") ? "residential-d" : undefined} />
              <span className="text-sm">{c("residential")}{err("residential") && <span id="residential-d" className="block text-xs text-signal">{err("residential")}</span>}</span>
            </label>
                      </>)}
          </Section>
        )
      )}
      {edit && scope === "full" && <p role="note" className="border border-line p-3 text-xs text-ash"><strong>{t("edit.lockedTitle")}.</strong> {t("edit.lockedBody")}</p>}
      {edit && scope === "wording" && <p role="note" className="border border-line p-3 text-xs text-ash"><strong>{t("edit.wordingTitle")}.</strong> {t("edit.wordingBody")}</p>}

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button disabled={pending}>{pending ? c("saving") : edit ? t("edit.save") : c("submit")}</Button>
        <Link href={edit ? `/sessions/${props.session.id}` : "/sessions"} className="inline-flex min-h-11 items-center border border-line px-4 text-sm text-ash">{edit ? t("edit.cancel") : c("cancel")}</Link>
      </div>
    </form>
  );
}
