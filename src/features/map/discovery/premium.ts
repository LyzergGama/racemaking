import { z } from "zod";
import { createClient } from "@/lib/supabase/browser";
import type { SessionCategory, SessionStatus } from "@/features/sessions/lifecycle";

const premiumFeatureSchema = z.object({
  type: z.literal("Feature"),
  geometry: z.object({
    type: z.literal("Point"),
    coordinates: z.tuple([z.number().finite(), z.number().finite()]),
  }),
  properties: z.object({
    id: z.string().uuid(),
    category: z.enum(["meet_up", "convoy", "community_event", "track_session", "drag_event", "track_day"]),
    session_kind: z.literal("premium_event"),
    vehicle_kind: z.enum(["car", "motorcycle"]).nullable(),
    status: z.enum(["published", "open", "full"]),
    starts_at: z.string(),
    ends_at: z.string(),
    capacity: z.number().int().positive(),
    venue_id: z.string().uuid().nullable(),
    venue_name: z.string().nullable(),
    distance_m: z.number().int().nonnegative().nullable(),
    accepts_requests: z.boolean(),
    payment_status: z.literal("coming_soon"),
  }),
});

const premiumResponseSchema = z.object({
  type: z.literal("FeatureCollection"),
  scope: z.literal("global_premium"),
  sort: z.enum(["starts_at", "distance"]),
  truncated: z.boolean(),
  features: z.array(premiumFeatureSchema),
});

export type GlobalPremiumSession = {
  id: string;
  category: SessionCategory;
  sessionKind: "premium_event";
  vehicleKind: "car" | "motorcycle" | null;
  status: SessionStatus;
  startsAt: string;
  endsAt: string;
  capacity: number;
  venueId: string | null;
  venueName: string | null;
  distanceM: number | null;
  acceptsRequests: boolean;
  paymentStatus: "coming_soon";
  lng: number;
  lat: number;
};

export function parseGlobalPremiumResponse(
  raw: unknown,
): { sessions: GlobalPremiumSession[]; truncated: boolean } | null {
  const res = premiumResponseSchema.safeParse(raw);
  if (!res.success) return null;
  return {
    truncated: res.data.truncated,
    sessions: res.data.features.map((f) => ({
      id: f.properties.id,
      category: f.properties.category,
      sessionKind: f.properties.session_kind,
      vehicleKind: f.properties.vehicle_kind,
      status: f.properties.status,
      startsAt: f.properties.starts_at,
      endsAt: f.properties.ends_at,
      capacity: f.properties.capacity,
      venueId: f.properties.venue_id,
      venueName: f.properties.venue_name,
      distanceM: f.properties.distance_m,
      acceptsRequests: f.properties.accepts_requests,
      paymentStatus: f.properties.payment_status,
      lng: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
    })),
  };
}

export async function fetchGlobalPremiumEvents(params: {
  lat?: number | null;
  lng?: number | null;
  vehicleKind?: "car" | "motorcycle" | null;
  within?: "24h" | "7d" | "30d" | null;
  sort?: "starts_at" | "distance";
}): Promise<{ sessions: GlobalPremiumSession[]; truncated: boolean; failed: boolean }> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("sessions_global_premium", {
      p_lat: params.lat ?? null,
      p_lng: params.lng ?? null,
      p_vehicle_kind: params.vehicleKind ?? null,
      p_within: params.within ?? null,
      p_sort: params.sort ?? "starts_at",
    });
    if (error) return { sessions: [], truncated: false, failed: true };
    const parsed = parseGlobalPremiumResponse(data);
    if (!parsed) return { sessions: [], truncated: false, failed: true };
    return { ...parsed, failed: false };
  } catch {
    return { sessions: [], truncated: false, failed: true };
  }
}
