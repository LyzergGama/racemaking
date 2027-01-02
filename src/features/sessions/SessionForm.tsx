"use client";
import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, TechLabel } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { LngLat } from "@/lib/geo/ewkb";
import { utcToLocalInput, type ZoneCode } from "@/lib/time/zones";
import { GlobalPlaceSearch } from "@/features/search/GlobalPlaceSearch";
import { createSession, updateSession, type SessionFormState } from "./actions";
import { AreaField, Section, SelectField, TextField } from "./controls";
import { MeetingPointPicker } from "./MeetingPointPicker";
import { ScheduleFields, type Schedule } from "./ScheduleFields";
import {
  RACE_KINDS,
  RIDE_KINDS,
  categoryToSessionKind,
  groupOf,
  isDragRaceKind,
  isPremiumKind,
  isSoloKind,
  isTouringKind,
  isTrackDayKind,
  routePolicyForKind,
  sessionKindToCategory,
  type SessionCategory,
  type SessionGroup,
  type SessionKind,
} from "./lifecycle";
import type { OrganizerSavedRouteOption, OwnerSession, RideVenueOption, TrackOption } from "./queries";
import {
  DRAG_DISTANCES_M,
  DRAG_TIMING_MODES,
  DRAG_TREE_MODES,
  LIMITS,
  parseCreateInput,
  parseEditInput,
  parseLatLng,
  type TouringCheckpoint,
  type TrackRouteMode,
} from "./schema";
import { trackLabel, tracksFor } from "./tracks";

type Props =
  | {
      mode: "create";
      provider: MapProviderConfig | null;
      trackOptions: TrackOption[];
      rideVenues?: RideVenueOption[];
      savedRoutes?: OrganizerSavedRouteOption[];
      venuesFailed: boolean;
    }
  | {
      mode: "edit";
      provider: MapProviderConfig | null;
      session: OwnerSession;
      scope: "full" | "wording";
    };

const DEFAULT_ZONE: ZoneCode = "WIB";

function initial(p: Props) {
  if (p.mode === "create") {
    return {
      group: "ride" as SessionGroup,
      sessionKind: "" as SessionKind | "",
      title: "",
      description: "",
      requirements: "",
      vehicleKind: "",
      areaLabel: "",
      destinationLabel: "",
      capacity: "20",
      tz: DEFAULT_ZONE,
      startDate: "",
      startTime: "",
      endDate: "",
      endTime: "",
      lat: "",
      lng: "",
      residential: false,
      venueId: "",
      trackId: "",
      trackRouteMode: "preset_circuit" as TrackRouteMode,
      customVenueRouteId: "",
      initialRouteId: "",
      dragDistanceM: "402",
      dragTimingMode: "standing_start",
      dragTreeMode: "pro",
    };
  }
  const s = p.session,
    a = utcToLocalInput(s.starts_at, DEFAULT_ZONE),
    b = utcToLocalInput(s.ends_at, DEFAULT_ZONE);
  const kind = s.session_kind ?? categoryToSessionKind(s.category);
  return {
    group: groupOf(s.category),
    sessionKind: kind as SessionKind | "",
    title: s.title,
    description: s.description ?? "",
    requirements: s.requirements ?? "",
    vehicleKind: s.vehicle_kind ?? "",
    areaLabel: s.area_label ?? "",
    destinationLabel: s.destination_label ?? "",
    capacity: String(s.capacity),
    tz: DEFAULT_ZONE,
    startDate: a.date,
    startTime: a.time,
    endDate: b.date,
    endTime: b.time,
    lat: "",
    lng: "",
    residential: false,
    venueId: s.venue_id ?? "",
    trackId: "",
    trackRouteMode: "preset_circuit" as TrackRouteMode,
    customVenueRouteId: "",
    initialRouteId: "",
    dragDistanceM: "402",
    dragTimingMode: "standing_start",
    dragTreeMode: "pro",
  };
}

const count = (v: string, max: number, t: (k: string, o: { n: number; max: number }) => string) =>
  t("counter", { n: v.length, max });

export function SessionForm(props: Props) {
  const t = useTranslations();
  const c = useTranslations("create");
  const ps = useTranslations("placeSearch");
  const edit = props.mode === "edit";
  const scope = edit ? props.scope : "full";
  const [f, setF] = useState(() => initial(props));
  const [checkpoints, setCheckpoints] = useState<TouringCheckpoint[]>([]);
  const [cpName, setCpName] = useState("");
  const [cpLat, setCpLat] = useState("");
  const [cpLng, setCpLng] = useState("");
  const [cpNote, setCpNote] = useState("");
  const [cpError, setCpError] = useState<string | null>(null);
  const [selectedPlaceLabel, setSelectedPlaceLabel] = useState<string | null>(null);
  const [client, setClient] = useState<SessionFormState>({});
  const [state, action, pending] = useActionState(
    edit ? updateSession : createSession,
    {} as SessionFormState,
  );
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    setClient({});
  };
  const shown = client.error ? client : state;
  const errorText = (key?: string) => (key && t.has(key) ? t(key) : t("sessions.err.fix"));
  const err = (field: string) => (shown.error && shown.field === field ? errorText(shown.error) : undefined);

  const mappedCategory: SessionCategory | "" = f.sessionKind
    ? sessionKindToCategory(f.sessionKind)
    : "";
  const tracks = useMemo(
    () => (props.mode === "create" ? tracksFor(props.trackOptions, mappedCategory) : []),
    [props, mappedCategory],
  );
  const point: LngLat | null = useMemo(() => parseLatLng(f.lat, f.lng), [f.lat, f.lng]);
  const kinds = f.group === "ride" ? RIDE_KINDS : RACE_KINDS;
  const isCompete = f.group === "compete";
  const isSolo = f.sessionKind !== "" && isSoloKind(f.sessionKind);
  const isTouring = f.sessionKind !== "" && isTouringKind(f.sessionKind);
  const isPremium = f.sessionKind !== "" && isPremiumKind(f.sessionKind);
  const isTrackDay = f.sessionKind !== "" && isTrackDayKind(f.sessionKind);
  const isDrag = f.sessionKind !== "" && isDragRaceKind(f.sessionKind);
  const rideRoutePolicy =
    !isCompete && f.sessionKind !== "" ? routePolicyForKind(f.sessionKind) : "prohibited";
  const minCapacity = isSolo ? LIMITS.capacityMinSolo : LIMITS.capacityMin;
  const savedRoutes = props.mode === "create" ? (props.savedRoutes ?? []) : [];

  const handleKindChange = (nextKind: SessionKind | "") => {
    setF((p) => {
      const nextSolo = nextKind !== "" && isSoloKind(nextKind);
      const nextCap = nextSolo ? "1" : p.capacity === "1" ? "20" : p.capacity;
      return {
        ...p,
        sessionKind: nextKind,
        venueId: "",
        trackId: "",
        trackRouteMode: "preset_circuit",
        customVenueRouteId: "",
        initialRouteId: "",
        capacity: nextCap,
      };
    });
    setClient({});
  };

  const handleAddCheckpoint = () => {
    setCpError(null);
    const trimmedName = cpName.trim();
    const parsedPt = parseLatLng(cpLat, cpLng);
    if (!trimmedName || trimmedName.length > 80 || !parsedPt) {
      setCpError(t("sessions.err.touringCheckpoints"));
      return;
    }
    if (checkpoints.length >= LIMITS.maxCheckpoints) {
      setCpError(t("sessions.err.touringCheckpoints"));
      return;
    }
    setCheckpoints((prev) => [
      ...prev,
      {
        name: trimmedName,
        lat: parsedPt.lat,
        lng: parsedPt.lng,
        ...(cpNote.trim() ? { note: cpNote.trim().slice(0, 200) } : {}),
      },
    ]);
    setCpName("");
    setCpLat("");
    setCpLng("");
    setCpNote("");
    setClient({});
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const submitter = (e.nativeEvent as SubmitEvent | undefined)?.submitter as HTMLButtonElement | null | undefined;
    const isDraftIntent = submitter?.name === "intent" && submitter?.value === "draft";
    const raw = Object.fromEntries(
      [...new FormData(e.currentTarget).entries()].filter(([, v]) => typeof v === "string"),
    ) as Record<string, string>;
    const r =
      props.mode === "create"
        ? parseCreateInput(raw, Date.now())
        : parseEditInput(
            raw,
            props.scope,
            props.session.category,
            Date.now(),
            props.session.session_kind,
          );
    if (!r.ok) {
      e.preventDefault();
      setClient({ error: r.error, field: r.field });
      if (r.field) document.getElementById(r.field)?.focus();
      return;
    }
    if (
      props.mode === "create" &&
      !isDraftIntent &&
      f.sessionKind !== "" &&
      routePolicyForKind(f.sessionKind) === "required" &&
      !(raw.initialRouteId ?? "").trim()
    ) {
      e.preventDefault();
      setClient({ error: "sessions.err.routeRequiredToPublish", field: "initialRouteId" });
      document.getElementById("initialRouteId")?.focus();
    }
  };

  return (
    <form action={action} onSubmit={onSubmit} noValidate className="space-y-5">
      {edit && <input type="hidden" name="id" value={props.session.id} />}
      {!edit && <input type="hidden" name="category" value={mappedCategory} />}
      {!edit && isTouring && (
        <input type="hidden" name="touringCheckpoints" value={JSON.stringify(checkpoints)} />
      )}
      {shown.error && (
        <p role="alert" className="border border-signal p-3 text-sm">
          {errorText(shown.error)}
        </p>
      )}

      {!edit && (
        <fieldset className="space-y-2">
          <legend>
            <TechLabel>{c("kind")}</TechLabel>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["ride", "compete"] as const).map((g) => (
              <label
                key={g}
                className={cn(
                  "block cursor-pointer border p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-signal",
                  f.group === g
                    ? g === "ride"
                      ? "border-acid bg-graphite"
                      : "border-signal bg-graphite"
                    : "border-line",
                )}
              >
                <input
                  type="radio"
                  name="group"
                  value={g}
                  checked={f.group === g}
                  className="sr-only"
                  onChange={() =>
                    setF((p) => ({
                      ...p,
                      group: g,
                      sessionKind: "",
                      venueId: "",
                      trackId: "",
                      destinationLabel: "",
                      trackRouteMode: "preset_circuit",
                      customVenueRouteId: "",
                      capacity: p.capacity === "1" ? "20" : p.capacity,
                    }))
                  }
                />
                <span className="font-display text-2xl tracking-wide">{c(g)}</span>
                <span className="mt-1 block text-xs text-ash">{c(`${g}Hint`)}</span>
              </label>
            ))}
          </div>
          <p role="note" className="border border-line p-3 text-xs text-ash">
            {c(isCompete ? "competeRules" : "rideRules")}
          </p>
        </fieldset>
      )}

      {!edit ? (
        <div className="space-y-2">
          <SelectField
            id="sessionKind"
            name="sessionKind"
            label={c("fCategory")}
            value={f.sessionKind}
            onChange={(e) => handleKindChange(e.target.value as SessionKind | "")}
            error={err("sessionKind") ?? err("category")}
            required
          >
            <option value="">{c("chooseCategory")}</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(`sessions.kind.${k}`)}
              </option>
            ))}
          </SelectField>
          {f.sessionKind && (
            <p role="note" className="border border-line bg-graphite/60 px-3 py-2 text-xs text-ash">
              {t(`sessions.kindHint.${f.sessionKind}`)}
            </p>
          )}
          {isPremium && (
            <div
              role="note"
              className="border border-signal bg-obsidian p-3 text-xs text-signal"
            >
              <strong className="font-mono uppercase tracking-wider">
                {t("sessions.premium.paymentComingSoonTitle")}
              </strong>
              <p className="mt-1 text-ash">{t("sessions.premium.paymentComingSoonBody")}</p>
            </div>
          )}
        </div>
      ) : (
        <p className="font-mono text-xs uppercase tracking-widest text-ash">
          {t(`sessions.group.${f.group}`)} ·{" "}
          {f.sessionKind && t.has(`sessions.kind.${f.sessionKind}`)
            ? t(`sessions.kind.${f.sessionKind}`)
            : mappedCategory && t(`discovery.category.${mappedCategory}`)}
        </p>
      )}

      <TextField
        id="title"
        label={c("fTitle")}
        value={f.title}
        onChange={(e) => set("title", e.target.value)}
        maxLength={LIMITS.title}
        error={err("title")}
        hint={count(f.title, LIMITS.title, c)}
        required
      />
      <AreaField
        id="description"
        label={c("fDescription")}
        value={f.description}
        onChange={(e) => set("description", e.target.value)}
        maxLength={LIMITS.description}
        error={err("description")}
        hint={count(f.description, LIMITS.description, c)}
        rows={5}
      />
      <AreaField
        id="requirements"
        label={c("fRequirements")}
        value={f.requirements}
        onChange={(e) => set("requirements", e.target.value)}
        maxLength={LIMITS.requirements}
        error={err("requirements")}
        hint={c("requirementsHint")}
        rows={3}
      />

      {scope === "full" && (
        <>
          <Section title={c("schedule")}>
            <ScheduleFields
              value={{
                tz: f.tz as ZoneCode,
                startDate: f.startDate,
                startTime: f.startTime,
                endDate: f.endDate,
                endTime: f.endTime,
              }}
              onChange={(v: Schedule) => {
                setF((p) => ({ ...p, ...v }));
                setClient({});
              }}
              errors={{ tz: err("tz"), startDate: err("startDate"), endDate: err("endDate") }}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                id="capacity"
                type="number"
                inputMode="numeric"
                min={minCapacity}
                max={LIMITS.capacityMax}
                label={c("fCapacity")}
                value={f.capacity}
                onChange={(e) => set("capacity", e.target.value)}
                error={err("capacity")}
                hint={isSolo ? c("capacitySoloHint") : undefined}
                required
              />
              <SelectField
                id="vehicleKind"
                label={c("fVehicle")}
                value={f.vehicleKind}
                onChange={(e) => set("vehicleKind", e.target.value)}
                error={err("vehicleKind")}
              >
                <option value="">{t("sessions.vehicleAny")}</option>
                <option value="car">{t("discovery.vehicle.car")}</option>
                <option value="motorcycle">{t("discovery.vehicle.motorcycle")}</option>
              </SelectField>
            </div>
          </Section>
          {!isCompete && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                id="areaLabel"
                label={c("fArea")}
                value={f.areaLabel}
                onChange={(e) => set("areaLabel", e.target.value)}
                maxLength={LIMITS.label}
                error={err("areaLabel")}
                hint={c("areaHint")}
              />
              {mappedCategory === "convoy" && (
                <TextField
                  id="destinationLabel"
                  label={c("fDestination")}
                  value={f.destinationLabel}
                  onChange={(e) => set("destinationLabel", e.target.value)}
                  maxLength={LIMITS.label}
                  error={err("destinationLabel")}
                />
              )}
            </div>
          )}
        </>
      )}

      {/* Touring multi-stop checkpoints editor */}
      {!edit && isTouring && (
        <Section title={c("touring.title")}>
          <p className="text-xs text-ash">{c("touring.hint")}</p>
          {err("touringCheckpoints") && (
            <p role="alert" className="border border-signal p-2.5 text-xs text-signal">
              {err("touringCheckpoints")}
            </p>
          )}
          <GlobalPlaceSearch
            variant="inline"
            label={c("touring.searchLabel")}
            placeholder={c("touring.searchPlaceholder")}
            testId="touring-checkpoint-search"
            onSelect={(place) => {
              const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
              setCpName((place.name ?? place.label).slice(0, 80));
              setCpLat(String(round6(place.lat)));
              setCpLng(String(round6(place.lng)));
              setCpError(null);
            }}
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={cpName}
              onChange={(e) => setCpName(e.target.value)}
              placeholder={c("touring.namePlaceholder")}
              maxLength={80}
              className="min-h-10 border border-line bg-obsidian px-3 text-xs text-bone"
            />
            <input
              type="text"
              value={cpLat}
              onChange={(e) => setCpLat(e.target.value)}
              placeholder="Lat (-6.35)"
              className="min-h-10 border border-line bg-obsidian px-3 font-mono text-xs text-bone"
            />
            <input
              type="text"
              value={cpLng}
              onChange={(e) => setCpLng(e.target.value)}
              placeholder="Lng (107.30)"
              className="min-h-10 border border-line bg-obsidian px-3 font-mono text-xs text-bone"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={cpNote}
              onChange={(e) => setCpNote(e.target.value)}
              placeholder={c("touring.notePlaceholder")}
              maxLength={200}
              className="min-h-10 flex-1 border border-line bg-obsidian px-3 text-xs text-bone"
            />
            <button
              type="button"
              onClick={handleAddCheckpoint}
              className="rm-press inline-flex min-h-10 items-center gap-1.5 border border-acid bg-acid px-3.5 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian"
            >
              <Plus size={14} aria-hidden />
              <span>{c("touring.addAction")}</span>
            </button>
          </div>
          {cpError && (
            <p role="alert" className="text-xs text-signal">
              {cpError}
            </p>
          )}
          {checkpoints.length > 0 && (
            <ol className="space-y-1.5 border border-line bg-obsidian/70 p-2.5">
              {checkpoints.map((cp, idx) => (
                <li
                  key={`${cp.name}-${idx}`}
                  className="flex items-center justify-between gap-2 border-b border-line/60 pb-1.5 last:border-b-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-bone">
                      #{idx + 1} · {cp.name}
                    </p>
                    <p className="font-mono text-[10px] text-ash">
                      {cp.lat}, {cp.lng}
                      {cp.note ? ` · ${cp.note}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCheckpoints((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={c("touring.removeAction")}
                    className="flex min-h-8 min-w-8 items-center justify-center border border-line text-ash hover:border-signal hover:text-signal"
                  >
                    <Trash2 size={13} aria-hidden />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Section>
      )}

      {!edit &&
        (isCompete ? (
          <Section title={c("venue")}>
            {props.mode === "create" && props.venuesFailed && (
              <p role="alert" className="border border-signal p-3 text-sm">
                {c("venueFailed")}
              </p>
            )}
            <SelectField
              id="trackId"
              name="trackId"
              label={c("fTrack")}
              value={f.trackId}
              onChange={(e) => {
                const o = tracks.find((x) => x.track_id === e.target.value);
                setF((p) => ({
                  ...p,
                  trackId: o?.track_id ?? "",
                  venueId: o?.approved_venue_id ?? "",
                }));
                setClient({});
              }}
              error={err("trackId")}
              hint={c("trackHint")}
              disabled={!mappedCategory}
              required
            >
              <option value="">{c("chooseTrack")}</option>
              {tracks.map((o) => (
                <option key={o.track_id} value={o.track_id}>
                  {trackLabel(o)}
                </option>
              ))}
            </SelectField>
            <input type="hidden" name="venueId" value={f.venueId} />
            {!mappedCategory ? (
              <p className="text-xs text-ash">{c("venueNeedCategory")}</p>
            ) : (
              tracks.length === 0 && (
                <p role="status" className="border border-line p-3 text-sm text-ash">
                  {c("trackNone")}
                </p>
              )
            )}

            {/* Track Day: Preset Circuit vs Custom Venue-Bound Route */}
            {isTrackDay && (
              <div className="space-y-3 border-t border-line pt-3">
                <SelectField
                  id="trackRouteMode"
                  name="trackRouteMode"
                  label={c("trackDay.routeModeLabel")}
                  value={f.trackRouteMode}
                  onChange={(e) => set("trackRouteMode", e.target.value as TrackRouteMode)}
                  hint={c("trackDay.routeModeHint")}
                >
                  <option value="preset_circuit">{c("trackDay.presetCircuit")}</option>
                  <option value="custom_venue_route">{c("trackDay.customVenueRoute")}</option>
                </SelectField>
                {f.trackRouteMode === "custom_venue_route" && (
                  <SelectField
                    id="customVenueRouteId"
                    name="customVenueRouteId"
                    label={c("trackDay.customRouteSelectLabel")}
                    value={f.customVenueRouteId}
                    onChange={(e) => set("customVenueRouteId", e.target.value)}
                    error={err("customVenueRouteId")}
                    hint={c("trackDay.customRouteBoundaryHint")}
                    required
                  >
                    <option value="">{c("trackDay.chooseSavedRoute")}</option>
                    {savedRoutes.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.title} ({(rt.distance_m / 1000).toFixed(2)} km)
                      </option>
                    ))}
                  </SelectField>
                )}
              </div>
            )}

            {/* Drag Race: Distance & Timing Configuration */}
            {isDrag && (
              <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-3">
                <SelectField
                  id="dragDistanceM"
                  name="dragDistanceM"
                  label={c("drag.distanceLabel")}
                  value={f.dragDistanceM}
                  onChange={(e) => set("dragDistanceM", e.target.value)}
                  error={err("dragDistanceM")}
                >
                  {DRAG_DISTANCES_M.map((d) => (
                    <option key={d} value={String(d)}>
                      {d} m
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  id="dragTimingMode"
                  name="dragTimingMode"
                  label={c("drag.timingModeLabel")}
                  value={f.dragTimingMode}
                  onChange={(e) => set("dragTimingMode", e.target.value)}
                  error={err("dragTimingMode")}
                >
                  {DRAG_TIMING_MODES.map((m) => (
                    <option key={m} value={m}>
                      {c(`drag.mode.${m}`)}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  id="dragTreeMode"
                  name="dragTreeMode"
                  label={c("drag.treeModeLabel")}
                  value={f.dragTreeMode}
                  onChange={(e) => set("dragTreeMode", e.target.value)}
                >
                  {DRAG_TREE_MODES.map((tm) => (
                    <option key={tm} value={tm}>
                      {c(`drag.tree.${tm}`)}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
          </Section>
        ) : (
          <Section title={c("meeting")}>
            {props.mode === "create" && (props.rideVenues?.length ?? 0) > 0 && (
              <>
                <SelectField
                  id="venueId"
                  name="venueId"
                  label={c("fRideVenue")}
                  value={f.venueId}
                  onChange={(e) => set("venueId", e.target.value)}
                  error={err("venueId")}
                  hint={c("rideVenueHint")}
                >
                  <option value="">{c("noRideVenue")}</option>
                  {props.rideVenues!.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.province}
                    </option>
                  ))}
                </SelectField>
                {f.venueId && (
                  <p role="note" className="border border-line p-3 text-xs text-ash">
                    {c("rideVenueNote")}
                  </p>
                )}
              </>
            )}
            {!f.venueId && (
              <>
                <p className="text-sm text-ash">{c("meetingHelp")}</p>
                <GlobalPlaceSearch
                  variant="inline"
                  label={ps("createLabel")}
                  placeholder={ps("createPlaceholder")}
                  testId="create-place-search"
                  onSelect={(place) => {
                    const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
                    const suggestedArea = (
                      place.subtitle?.split(",")[0] ??
                      place.name ??
                      ""
                    )
                      .trim()
                      .slice(0, LIMITS.label);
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
                <MeetingPointPicker
                  provider={props.provider}
                  label={c("mapLabel")}
                  value={point}
                  onChange={(p) => {
                    setSelectedPlaceLabel(null);
                    setF((s) => ({ ...s, lat: String(p.lat), lng: String(p.lng) }));
                    setClient({});
                  }}
                />
                <input type="hidden" name="lat" value={f.lat} />
                <input type="hidden" name="lng" value={f.lng} />
                <p role="status" className="text-sm text-ash">
                  {point
                    ? "Titik pertemuan berhasil dipilih."
                    : "Klik peta untuk memilih titik pertemuan."}
                </p>
                <p role="status" className="text-xs text-ash">
                  {point ? `${c("pointSet")}: ${point.lat}, ${point.lng}` : c("pointNone")}
                </p>
                <div role="note" className="border border-signal p-3 text-sm">
                  <strong className="font-display text-lg tracking-wide">{c("privacyTitle")}</strong>
                  <p className="mt-1">{c("privacyBody")}</p>
                </div>
                <label className="flex min-h-11 items-start gap-3">
                  <input
                    id="residential"
                    name="residential"
                    type="checkbox"
                    checked={f.residential}
                    onChange={(e) => set("residential", e.target.checked)}
                    className="mt-1 size-5 accent-signal"
                    aria-invalid={err("residential") ? true : undefined}
                    aria-describedby={err("residential") ? "residential-d" : undefined}
                  />
                  <span className="text-sm">
                    {c("residential")}
                    {err("residential") && (
                      <span id="residential-d" className="block text-xs text-signal">
                        {err("residential")}
                      </span>
                    )}
                  </span>
                </label>
              </>
            )}
          </Section>
        ))}

      {!edit && (rideRoutePolicy === "required" || rideRoutePolicy === "optional") && (
        <Section title={c("route.title")}>
          <SelectField
            id="initialRouteId"
            name="initialRouteId"
            label={
              rideRoutePolicy === "required" ? c("route.requiredLabel") : c("route.optionalLabel")
            }
            value={f.initialRouteId}
            onChange={(e) => set("initialRouteId", e.target.value)}
            error={err("initialRouteId")}
            hint={
              rideRoutePolicy === "required" ? c("route.requiredHint") : c("route.optionalHint")
            }
          >
            <option value="">{c("route.noneOption")}</option>
            {savedRoutes.map((rt) => (
              <option key={rt.id} value={rt.id}>
                {rt.title} ({(rt.distance_m / 1000).toFixed(2)} km)
              </option>
            ))}
          </SelectField>
          {savedRoutes.length === 0 && (
            <p className="text-xs text-ash">
              {c("route.emptyHint")}{" "}
              <Link href="/routes/new" className="text-signal underline">
                {c("route.createLink")}
              </Link>
            </p>
          )}
        </Section>
      )}

      {edit && scope === "full" && (
        <p role="note" className="border border-line p-3 text-xs text-ash">
          <strong>{t("edit.lockedTitle")}.</strong> {t("edit.lockedBody")}
        </p>
      )}
      {edit && scope === "wording" && (
        <p role="note" className="border border-line p-3 text-xs text-ash">
          <strong>{t("edit.wordingTitle")}.</strong> {t("edit.wordingBody")}
        </p>
      )}

      {!edit && (
        <p role="note" className="border border-line bg-graphite/60 px-3 py-2 text-xs text-ash">
          {c("publishDefaultHint")}
        </p>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {edit ? (
          <Button type="submit" disabled={pending}>
            {pending ? c("saving") : t("edit.save")}
          </Button>
        ) : (
          <>
            <Button
              type="submit"
              name="intent"
              value="publish"
              data-testid="create-publish-btn"
              disabled={pending}
            >
              {pending ? c("publishing") : c("submitPublish")}
            </Button>
            <button
              type="submit"
              name="intent"
              value="draft"
              data-testid="create-draft-btn"
              disabled={pending}
              className="rm-press inline-flex min-h-11 cursor-pointer items-center border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-wider text-bone hover:border-bone disabled:opacity-50"
            >
              {pending ? c("saving") : c("submit")}
            </button>
          </>
        )}
        <Link
          href={edit ? `/sessions/${props.session.id}` : "/sessions"}
          className="inline-flex min-h-11 items-center border border-line px-4 text-sm text-ash"
        >
          {edit ? t("edit.cancel") : c("cancel")}
        </Link>
      </div>
    </form>
  );
}
