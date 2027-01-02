import { parseSessionGeometry, type SessionGeometry } from "./geometry";
import { createClient } from "@/lib/supabase/server";
import type { LngLat } from "@/lib/geo/ewkb";
import { idSchema, type DragConfig, type TouringCheckpoint, type TrackRouteMode } from "./schema";
import {
  categoryToSessionKind,
  isCategory,
  isSessionKind,
  isStatus,
  type SessionCategory,
  type SessionKind,
  type SessionStatus,
} from "./lifecycle";

export type VenueRef = { name: string; province: string } | null;
export type SessionListItem = {
  id: string;
  title: string;
  category: SessionCategory;
  session_kind?: SessionKind;
  payment_status?: "coming_soon" | null;
  registration_closed?: boolean;
  status: SessionStatus;
  starts_at: string;
  ends_at: string;
  capacity: number;
  area_label: string | null;
  venue: VenueRef;
};
export type OwnerSession = SessionListItem & {
  description: string | null;
  requirements: string | null;
  vehicle_kind: "car" | "motorcycle" | null;
  destination_label: string | null;
  residential_confirmed: boolean;
  created_at: string;
  updated_at: string;
  venue_id: string | null;
  meeting_point: LngLat | null;
};

export type SessionRevampMeta = {
  session_kind: SessionKind;
  touring_checkpoints: TouringCheckpoint[] | null;
  drag_config: DragConfig | null;
  track_route_mode: TrackRouteMode;
  custom_venue_route_id: string | null;
  payment_status: "coming_soon" | null;
  registration_closed: boolean;
};

export type OrganizerSavedRouteOption = {
  id: string;
  title: string;
  distance_m: number;
};

/** One eligible venue + approved track configuration for a COMPETE category. Comes from the database rule; the UI never decides eligibility. */
export type TrackOption = {
  category: SessionCategory;
  approved_venue_id: string;
  venue_name: string;
  province: string;
  track_id: string;
  track_name: string;
  discipline: string | null;
  layout_kind: string;
  direction: string;
  length_m: number | null;
};

type Row = Record<string, unknown>;

const venueOf = (v: unknown): VenueRef => {
  const o = (Array.isArray(v) ? v[0] : v) as
    | { name?: unknown; province?: unknown }
    | null
    | undefined;
  return o && typeof o.name === "string"
    ? { name: o.name, province: String(o.province ?? "") }
    : null;
};

function toListItem(r: Row): SessionListItem | null {
  if (!isCategory(r.category) || !isStatus(r.status)) return null;
  const sessionKind = isSessionKind(r.session_kind)
    ? r.session_kind
    : categoryToSessionKind(r.category);
  return {
    id: String(r.id),
    title: String(r.title),
    category: r.category,
    session_kind: sessionKind,
    payment_status: r.payment_status === "coming_soon" ? "coming_soon" : null,
    registration_closed: Boolean(r.registration_closed),
    status: r.status,
    starts_at: String(r.starts_at),
    ends_at: String(r.ends_at),
    capacity: Number(r.capacity),
    area_label: (r.area_label as string | null) ?? null,
    venue: venueOf(r.approved_venues),
  };
}

const LIST_COLS =
  "id, title, category, session_kind, payment_status, registration_closed, status, starts_at, ends_at, capacity, area_label, approved_venues(name, province)";
export const LIST_LIMIT = 200;

async function me() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Organizer's own sessions. This list never selects precise coordinates. */
export async function listMySessions(): Promise<{
  sessions: SessionListItem[];
  failed: boolean;
  truncated: boolean;
}> {
  const { supabase, user } = await me();
  if (!user) return { sessions: [], failed: true, truncated: false };

  const { data, error } = await supabase
    .from("sessions")
    .select(LIST_COLS)
    .eq("organizer_id", user.id)
    .order("starts_at", { ascending: false })
    .limit(LIST_LIMIT);

  if (error || !data) return { sessions: [], failed: true, truncated: false };

  const sessions = (data as Row[])
    .map(toListItem)
    .filter((s): s is SessionListItem => s !== null);

  return { sessions, failed: false, truncated: data.length >= LIST_LIMIT };
}

/** Owner-only detail. Precise coordinates are returned only by the owner-scoped database RPC. */
export async function getMySession(
  id: string,
): Promise<{ session: OwnerSession | null; failed: boolean }> {
  if (!idSchema.safeParse(id).success) return { session: null, failed: false };

  const { supabase, user } = await me();
  if (!user) return { session: null, failed: true };

  const { data, error } = await supabase.rpc("get_my_session", { p_id: id });
  if (error) return { session: null, failed: true };
  if (!data || typeof data !== "object") return { session: null, failed: false };

  const r = data as Row;
  const base = toListItem(r);
  if (!base) return { session: null, failed: true };

  const point = r.meeting_point as { lat?: unknown; lng?: unknown } | null;
  const meetingPoint =
    point && typeof point.lat === "number" && typeof point.lng === "number"
      ? { lat: point.lat, lng: point.lng }
      : null;

  return {
    failed: false,
    session: {
      ...base,
      description: (r.description as string | null) ?? null,
      requirements: (r.requirements as string | null) ?? null,
      vehicle_kind:
        r.vehicle_kind === "car" || r.vehicle_kind === "motorcycle"
          ? r.vehicle_kind
          : null,
      destination_label: (r.destination_label as string | null) ?? null,
      residential_confirmed: Boolean(r.residential_confirmed),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
      venue_id: (r.venue_id as string | null) ?? null,
      meeting_point: meetingPoint,
    },
  };
}

/** Extended revamped session metadata (session_kind, touring_checkpoints, drag_config, track_route_mode, payment_status). */
export async function getSessionRevampMeta(
  sessionId: string,
): Promise<{ meta: SessionRevampMeta | null; failed: boolean }> {
  if (!idSchema.safeParse(sessionId).success) return { meta: null, failed: false };
  const { supabase } = await me();
  const { data, error } = await supabase.rpc("get_session_revamp_meta", { p_session_id: sessionId });
  if (error) return { meta: null, failed: true };
  if (!data || typeof data !== "object") return { meta: null, failed: false };
  const r = data as Row;
  if (!isSessionKind(r.session_kind)) return { meta: null, failed: false };
  const checkpoints = Array.isArray(r.touring_checkpoints)
    ? (r.touring_checkpoints as TouringCheckpoint[]).filter(
        (cp) =>
          cp &&
          typeof cp.name === "string" &&
          typeof cp.lat === "number" &&
          typeof cp.lng === "number",
      )
    : null;
  const rawDrag = r.drag_config && typeof r.drag_config === "object" ? (r.drag_config as Row) : null;
  const dragConfig: DragConfig | null =
    rawDrag &&
    typeof rawDrag.distance_m === "number" &&
    (rawDrag.timing_mode === "standing_start" || rawDrag.timing_mode === "rolling_start")
      ? {
          distance_m: rawDrag.distance_m as DragConfig["distance_m"],
          timing_mode: rawDrag.timing_mode,
          ...(rawDrag.tree_mode === "pro" || rawDrag.tree_mode === "sportsman"
            ? { tree_mode: rawDrag.tree_mode }
            : {}),
        }
      : null;

  return {
    failed: false,
    meta: {
      session_kind: r.session_kind,
      touring_checkpoints: checkpoints,
      drag_config: dragConfig,
      track_route_mode:
        r.track_route_mode === "custom_venue_route" ? "custom_venue_route" : "preset_circuit",
      custom_venue_route_id:
        typeof r.custom_venue_route_id === "string" ? r.custom_venue_route_id : null,
      payment_status: r.payment_status === "coming_soon" ? "coming_soon" : null,
      registration_closed: Boolean(r.registration_closed),
    },
  };
}

/** Organizer's own saved routes (eligible candidates for Track Day custom venue-bound routes; DB strictly validates ST_CoveredBy). */
export async function listOrganizerSavedRoutes(): Promise<{
  routes: OrganizerSavedRouteOption[];
  failed: boolean;
}> {
  const { supabase, user } = await me();
  if (!user) return { routes: [], failed: false };
  const { data, error } = await supabase
    .from("routes")
    .select("id, title, distance_m")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return { routes: [], failed: true };
  return {
    failed: false,
    routes: ((data ?? []) as Row[]).map((r) => ({
      id: String(r.id),
      title: String(r.title ?? ""),
      distance_m: Number(r.distance_m ?? 0),
    })),
  };
}

const COMPETE_FOR_OPTIONS: SessionCategory[] = ["track_session", "drag_event", "track_day"];

/** Eligible venue/track pairs per COMPETE category (session rule evaluated by list_session_track_options). No geometry is returned. */
export async function listTrackOptions(): Promise<{ options: TrackOption[]; failed: boolean }> {
  const { supabase } = await me();
  const results = await Promise.all(
    COMPETE_FOR_OPTIONS.map(async (category) => ({
      category,
      res: await supabase.rpc("list_session_track_options", { p_category: category }),
    })),
  );
  if (results.some((r) => r.res.error)) return { options: [], failed: true };
  const options: TrackOption[] = [];
  for (const { category, res } of results) {
    for (const r of (res.data ?? []) as Row[]) {
      options.push({
        category,
        approved_venue_id: String(r.o_approved_venue_id),
        venue_name: String(r.o_venue_name),
        province: String(r.o_province ?? ""),
        track_id: String(r.o_track_id),
        track_name: String(r.o_track_name),
        discipline: (r.o_discipline as string | null) ?? null,
        layout_kind: String(r.o_layout_kind),
        direction: String(r.o_direction),
        length_m: typeof r.o_length_m === "number" ? r.o_length_m : null,
      });
    }
  }
  return { options, failed: false };
}

/** An approved venue a RIDE session may optionally be held at. Only the columns clients can already read; no authorization evidence or operator data. */
export type RideVenueOption = { id: string; name: string; province: string };
export async function listRideVenues(): Promise<{ venues: RideVenueOption[]; failed: boolean }> {
  const { supabase } = await me();
  const { data, error } = await supabase
    .from("approved_venues")
    .select("id, name, province")
    .eq("verification_status", "verified")
    .order("name")
    .limit(200);
  if (error) return { venues: [], failed: true };
  return {
    venues: (data ?? []).map((r: Row) => ({
      id: String(r.id),
      name: String(r.name),
      province: String(r.province ?? ""),
    })),
    failed: false,
  };
}

/** Public-safe boundary and track layout of one session (get_session_venue_geometry). Null when there is nothing the viewer may see. */
export async function getSessionGeometry(
  sessionId: string,
): Promise<{ geometry: SessionGeometry | null; failed: boolean }> {
  const { supabase } = await me();
  const { data, error } = await supabase.rpc("get_session_venue_geometry", {
    p_session_id: sessionId,
  });
  if (error) return { geometry: null, failed: true };
  return { geometry: parseSessionGeometry(data), failed: false };
}
