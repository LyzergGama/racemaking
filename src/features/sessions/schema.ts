import { z } from "zod";
import { INDONESIA_BBOX } from "@/lib/geo/constants";
import { isZoneCode, localToUtc, type ZoneCode } from "@/lib/time/zones";
import {
  COMPETE_CATEGORIES,
  RIDE_CATEGORIES,
  categoryToSessionKind,
  groupOf,
  isCategory,
  isDragRaceKind,
  isSessionKind,
  isSoloKind,
  isTouringKind,
  isTrackDayKind,
  sessionKindToCategory,
  type EditScope,
  type SessionCategory,
  type SessionKind,
} from "./lifecycle";

/** All error messages are i18n keys. Limits mirror the CHECK constraints on public.sessions. */
export const LIMITS = {
  title: 80,
  description: 2000,
  requirements: 500,
  label: 60,
  capacityMin: 2,
  capacityMinSolo: 1,
  capacityMax: 500,
  maxDurationMs: 14 * 24 * 3600 * 1000,
  maxCheckpoints: 20,
} as const;

export const DRAG_DISTANCES_M = [201, 402, 500, 800, 1000] as const;
export type DragDistanceM = (typeof DRAG_DISTANCES_M)[number];
export const DRAG_TIMING_MODES = ["standing_start", "rolling_start"] as const;
export type DragTimingMode = (typeof DRAG_TIMING_MODES)[number];
export const DRAG_TREE_MODES = ["pro", "sportsman"] as const;
export type DragTreeMode = (typeof DRAG_TREE_MODES)[number];
export const TRACK_ROUTE_MODES = ["preset_circuit", "custom_venue_route"] as const;
export type TrackRouteMode = (typeof TRACK_ROUTE_MODES)[number];

export type TouringCheckpoint = {
  name: string;
  lat: number;
  lng: number;
  note?: string;
};

export type DragConfig = {
  distance_m: DragDistanceM;
  timing_mode: DragTimingMode;
  tree_mode?: DragTreeMode;
};

export type Raw = Record<string, string>;
export type ParseFail = { ok: false; error: string; field?: string };
type Ok<T> = { ok: true; data: T };
const nullable = (v: string) => (v === "" ? null : v);
const fail = (error: string, field?: string): ParseFail => ({ ok: false, error, field });
const firstIssue = (e: z.ZodError): ParseFail => ({
  ok: false,
  error: e.issues[0]?.message ?? "auth.generic",
  field: String(e.issues[0]?.path[0] ?? "") || undefined,
});

const wording = z.object({
  title: z.string().trim().min(1, "sessions.err.title").max(LIMITS.title, "sessions.err.title"),
  description: z.string().trim().max(LIMITS.description, "sessions.err.description").transform(nullable),
  requirements: z.string().trim().max(LIMITS.requirements, "sessions.err.requirements").transform(nullable),
});

function buildPlanningSchema(minCapacity: number) {
  return z.object({
    capacity: z
      .string()
      .trim()
      .regex(/^\d+$/, "sessions.err.capacity")
      .transform(Number)
      .refine((n) => n >= minCapacity && n <= LIMITS.capacityMax, "sessions.err.capacity"),
    vehicleKind: z
      .enum(["", "car", "motorcycle"], "sessions.err.vehicle")
      .transform((v) => (v === "" ? null : v)),
    areaLabel: z
      .string()
      .trim()
      .max(LIMITS.label, "sessions.err.label")
      .optional()
      .transform((v) => nullable(v ?? "")),
    destinationLabel: z
      .string()
      .trim()
      .max(LIMITS.label, "sessions.err.label")
      .optional()
      .transform((v) => nullable(v ?? "")),
  });
}

/** Wall-clock input in the chosen zone -> two UTC ISO instants, or an error key. `now` is injected so tests are deterministic. */
export function resolveSchedule(
  raw: Raw,
  now: number,
): Ok<{ starts_at: string; ends_at: string; zone: ZoneCode }> | ParseFail {
  if (!isZoneCode(raw.tz)) return fail("sessions.err.zone", "tz");
  const s = localToUtc(raw.startDate ?? "", raw.startTime ?? "", raw.tz);
  if (!s) return fail("sessions.err.startInvalid", "startDate");
  const e = localToUtc(raw.endDate ?? "", raw.endTime ?? "", raw.tz);
  if (!e) return fail("sessions.err.endInvalid", "endDate");
  if (s.getTime() <= now) return fail("sessions.err.startPast", "startDate");
  if (e.getTime() <= s.getTime()) return fail("sessions.err.endBeforeStart", "endDate");
  if (e.getTime() - s.getTime() > LIMITS.maxDurationMs) return fail("sessions.err.tooLong", "endDate");
  return { ok: true, data: { starts_at: s.toISOString(), ends_at: e.toISOString(), zone: raw.tz } };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const coord = (v: string | undefined) => (v && v.trim() !== "" ? Number(v.trim().replace(",", ".")) : NaN);
/** Latitude/longitude from text (accepts a decimal comma). Must be inside the Indonesia envelope the database also enforces. */
export function parseLatLng(latRaw: string | undefined, lngRaw: string | undefined): { lat: number; lng: number } | null {
  const lat = coord(latRaw),
    lng = coord(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const { west, east, south, north } = INDONESIA_BBOX;
  if (lng < west || lng > east || lat < south || lat > north) return null;
  return { lat: round6(lat), lng: round6(lng) };
}
export const toWkt = (p: { lat: number; lng: number }) => `SRID=4326;POINT(${p.lng} ${p.lat})`; // x = longitude

const checkpointItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  lat: z
    .number()
    .finite()
    .min(INDONESIA_BBOX.south)
    .max(INDONESIA_BBOX.north),
  lng: z
    .number()
    .finite()
    .min(INDONESIA_BBOX.west)
    .max(INDONESIA_BBOX.east),
  note: z.string().trim().max(200).optional(),
});

export function parseTouringCheckpointsJson(rawJson: string | undefined): Ok<TouringCheckpoint[]> | ParseFail {
  if (!rawJson || !rawJson.trim()) {
    return fail("sessions.err.touringCheckpoints", "touringCheckpoints");
  }
  try {
    const parsed = JSON.parse(rawJson);
    const res = z.array(checkpointItemSchema).min(1).max(LIMITS.maxCheckpoints).safeParse(parsed);
    if (!res.success) return fail("sessions.err.touringCheckpoints", "touringCheckpoints");
    return {
      ok: true,
      data: res.data.map((cp) => ({
        name: cp.name,
        lat: round6(cp.lat),
        lng: round6(cp.lng),
        ...(cp.note ? { note: cp.note } : {}),
      })),
    };
  } catch {
    return fail("sessions.err.touringCheckpoints", "touringCheckpoints");
  }
}

export function parseDragConfigRaw(raw: Raw): Ok<DragConfig> | ParseFail {
  const distNum = Number(raw.dragDistanceM || "402");
  if (!(DRAG_DISTANCES_M as readonly number[]).includes(distNum)) {
    return fail("sessions.err.dragConfig", "dragDistanceM");
  }
  const mode = raw.dragTimingMode || "standing_start";
  if (!(DRAG_TIMING_MODES as readonly string[]).includes(mode)) {
    return fail("sessions.err.dragConfig", "dragTimingMode");
  }
  const tree = raw.dragTreeMode || "";
  if (tree !== "" && !(DRAG_TREE_MODES as readonly string[]).includes(tree)) {
    return fail("sessions.err.dragConfig", "dragTreeMode");
  }
  return {
    ok: true,
    data: {
      distance_m: distNum as DragDistanceM,
      timing_mode: mode as DragTimingMode,
      ...(tree ? { tree_mode: tree as DragTreeMode } : {}),
    },
  };
}

export type CreateInput = {
  title: string;
  description: string | null;
  requirements: string | null;
  category: SessionCategory;
  session_kind?: SessionKind;
  touring_checkpoints?: TouringCheckpoint[] | null;
  drag_config?: DragConfig | null;
  track_route_mode?: TrackRouteMode;
  custom_venue_route_id?: string | null;
  vehicle_kind: "car" | "motorcycle" | null;
  starts_at: string;
  ends_at: string;
  capacity: number;
  area_label: string | null;
  destination_label: string | null;
  venue_id: string | null;
  track_configuration_id: string | null;
  meeting_point: string | null;
  residential_confirmed: boolean;
};

export function parseCreateInput(raw: Raw, now: number): Ok<CreateInput> | ParseFail {
  const hasExplicitKind = typeof raw.sessionKind === "string" && raw.sessionKind.trim() !== "";
  let sessionKind: SessionKind | undefined;
  let category: SessionCategory;

  if (hasExplicitKind) {
    if (!isSessionKind(raw.sessionKind)) return fail("sessions.err.category", "sessionKind");
    sessionKind = raw.sessionKind;
    category = sessionKindToCategory(sessionKind);
  } else {
    if (!isCategory(raw.category)) return fail("sessions.err.category", "category");
    category = raw.category;
  }

  const effectiveKind = sessionKind ?? categoryToSessionKind(category);
  const w = wording.safeParse(raw);
  if (!w.success) return firstIssue(w.error);

  const minCap = isSoloKind(effectiveKind) ? LIMITS.capacityMinSolo : LIMITS.capacityMin;
  const p = buildPlanningSchema(minCap).safeParse(raw);
  if (!p.success) return firstIssue(p.error);

  const sched = resolveSchedule(raw, now);
  if (!sched.ok) return sched;

  const extraFields: Partial<
    Pick<CreateInput, "session_kind" | "touring_checkpoints" | "drag_config" | "track_route_mode" | "custom_venue_route_id">
  > = {};

  if (hasExplicitKind && sessionKind) {
    extraFields.session_kind = sessionKind;
  }

  if (isTouringKind(effectiveKind)) {
    const cps = parseTouringCheckpointsJson(raw.touringCheckpoints);
    if (!cps.ok) return cps;
    extraFields.touring_checkpoints = cps.data;
  }

  if (hasExplicitKind && isDragRaceKind(effectiveKind)) {
    const drag = parseDragConfigRaw(raw);
    if (!drag.ok) return drag;
    extraFields.drag_config = drag.data;
  }

  const base = {
    ...w.data,
    category,
    ...extraFields,
    vehicle_kind: p.data.vehicleKind,
    starts_at: sched.data.starts_at,
    ends_at: sched.data.ends_at,
    capacity: p.data.capacity,
    area_label: p.data.areaLabel,
    destination_label: category === "convoy" ? p.data.destinationLabel : null,
  };

  if (groupOf(category) === "compete") {
    // Venue only. A free map pin is never accepted for competition; the database re-checks verification and permitted categories.
    // M6-C: a venue AND one of its approved track configurations. Eligibility itself is enforced by PostgreSQL.
    if (!z.uuid().safeParse(raw.venueId).success) return fail("sessions.err.venueRequired", "trackId");
    if (!z.uuid().safeParse(raw.trackId).success) return fail("sessions.err.trackRequired", "trackId");

    if (hasExplicitKind && isTrackDayKind(effectiveKind)) {
      const routeMode = raw.trackRouteMode === "custom_venue_route" ? "custom_venue_route" : "preset_circuit";
      if (routeMode === "custom_venue_route") {
        if (!z.uuid().safeParse(raw.customVenueRouteId).success) {
          return fail("sessions.err.customVenueRouteRequired", "customVenueRouteId");
        }
        base.track_route_mode = "custom_venue_route";
        base.custom_venue_route_id = raw.customVenueRouteId;
      } else {
        base.track_route_mode = "preset_circuit";
        base.custom_venue_route_id = null;
      }
    }

    return {
      ok: true,
      data: {
        ...base,
        area_label: null,
        venue_id: raw.venueId,
        track_configuration_id: raw.trackId,
        meeting_point: null,
        residential_confirmed: false,
      },
    };
  }

  // RIDE: a venue is optional and never needs a track configuration or competitive authorization.
  if (raw.venueId !== undefined && raw.venueId !== "") {
    if (!z.uuid().safeParse(raw.venueId).success) return fail("sessions.err.venueRequired", "venueId");
    return {
      ok: true,
      data: {
        ...base,
        venue_id: raw.venueId,
        track_configuration_id: null,
        meeting_point: null,
        residential_confirmed: false,
      },
    };
  }

  const pt = parseLatLng(raw.lat, raw.lng);
  if (!pt) return fail("sessions.err.point", "lat");
  if (raw.residential !== "on") return fail("sessions.err.residential", "residential");
  return {
    ok: true,
    data: {
      ...base,
      venue_id: null,
      track_configuration_id: null,
      meeting_point: toWkt(pt),
      residential_confirmed: true,
    },
  };
}

export type EditInput = {
  title: string;
  description: string | null;
  requirements: string | null;
} & Partial<
  Pick<
    CreateInput,
    | "vehicle_kind"
    | "starts_at"
    | "ends_at"
    | "capacity"
    | "area_label"
    | "destination_label"
    | "touring_checkpoints"
    | "drag_config"
  >
>;

/** Only the columns the current lifecycle state allows. Anything outside the scope is never sent. */
export function parseEditInput(
  raw: Raw,
  scope: Exclude<EditScope, "none">,
  category: SessionCategory,
  now: number,
  sessionKind?: SessionKind,
): Ok<EditInput> | ParseFail {
  const w = wording.safeParse(raw);
  if (!w.success) return firstIssue(w.error);
  if (scope === "wording") return { ok: true, data: w.data };

  const effectiveKind = sessionKind ?? categoryToSessionKind(category);
  const minCap = isSoloKind(effectiveKind) ? LIMITS.capacityMinSolo : LIMITS.capacityMin;
  const p = buildPlanningSchema(minCap).safeParse(raw);
  if (!p.success) return firstIssue(p.error);

  const sched = resolveSchedule(raw, now);
  if (!sched.ok) return sched;

  const extra: Partial<Pick<EditInput, "touring_checkpoints" | "drag_config">> = {};
  if (sessionKind && isTouringKind(sessionKind) && raw.touringCheckpoints !== undefined) {
    const cps = parseTouringCheckpointsJson(raw.touringCheckpoints);
    if (!cps.ok) return cps;
    extra.touring_checkpoints = cps.data;
  }
  if (sessionKind && isDragRaceKind(sessionKind) && raw.dragDistanceM !== undefined) {
    const drag = parseDragConfigRaw(raw);
    if (!drag.ok) return drag;
    extra.drag_config = drag.data;
  }

  return {
    ok: true,
    data: {
      ...w.data,
      vehicle_kind: p.data.vehicleKind,
      starts_at: sched.data.starts_at,
      ends_at: sched.data.ends_at,
      capacity: p.data.capacity,
      // venue sessions have no area label; a destination only exists for convoys (database CHECK)
      area_label: groupOf(category) === "compete" ? null : p.data.areaLabel,
      destination_label: category === "convoy" ? p.data.destinationLabel : null,
      ...extra,
    },
  };
}

export const idSchema = z.uuid();
export const ALL_CATEGORIES = [...RIDE_CATEGORIES, ...COMPETE_CATEGORIES] as const;
