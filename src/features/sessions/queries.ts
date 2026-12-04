import { createClient } from "@/lib/supabase/server";
import type { LngLat } from "@/lib/geo/ewkb";
import { idSchema } from "./schema";
import { isCategory, isStatus, type SessionCategory, type SessionStatus } from "./lifecycle";

export type VenueRef = { name: string; province: string } | null;
export type SessionListItem = {
  id: string;
  title: string;
  category: SessionCategory;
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
export type VenueOption = {
  id: string;
  name: string;
  province: string;
  permitted_event_types: SessionCategory[];
  is_closed_course: boolean;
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
  return {
    id: String(r.id),
    title: String(r.title),
    category: r.category,
    status: r.status,
    starts_at: String(r.starts_at),
    ends_at: String(r.ends_at),
    capacity: Number(r.capacity),
    area_label: (r.area_label as string | null) ?? null,
    venue: venueOf(r.approved_venues),
  };
}

const LIST_COLS =
  "id, title, category, status, starts_at, ends_at, capacity, area_label, approved_venues(name, province)";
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

/** Verified closed-course venues. The picker filters these by category. */
export async function listVenues(): Promise<{
  venues: VenueOption[];
  failed: boolean;
}> {
  const { supabase } = await me();

  const { data, error } = await supabase
    .from("approved_venues")
    .select("id, name, province, permitted_event_types, is_closed_course")
    .eq("verification_status", "verified")
    .order("name");

  if (error || !data) return { venues: [], failed: true };

  return {
    failed: false,
    venues: (data as Row[]).map((v) => ({
      id: String(v.id),
      name: String(v.name),
      province: String(v.province),
      is_closed_course: Boolean(v.is_closed_course),
      permitted_event_types: ((v.permitted_event_types as unknown[]) ?? []).filter(
        isCategory,
      ),
    })),
  };
}
