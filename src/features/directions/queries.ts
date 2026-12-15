import { createClient } from "@/lib/supabase/server";
import { parsePoint, type LngLat } from "@/lib/geo/ewkb";
import { idSchema } from "@/features/sessions/schema";
import { parseJoinedRoute, type JoinedRoute } from "@/features/participation/model";

/** The server's clock, sent with the page so the browser can correct its own clock (see countdown.ts). Kept out of components so they stay pure. */
export const serverNowMs = (): number => Date.now();

/**
 * The public point of one approved venue (approved_venues.location). That column is already readable by clients for verified venues only (column grant plus
 * the verified-only policy), so a suspended or unknown venue yields no row and therefore no directions. Nothing else is selected.
 */
export async function getVenuePoint(venueId: string): Promise<{ point: LngLat | null; failed: boolean }> {
  if (!idSchema.safeParse(venueId).success) return { point: null, failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.from("approved_venues").select("location").eq("id", venueId).maybeSingle();
  if (error) return { point: null, failed: true };
  return { point: data ? parsePoint((data as { location?: unknown }).location) : null, failed: false };
}

/**
 * The full geometry of the route linked to the organizer's own session. get_route is security invoker, so RLS (routes_select_own) decides: it returns
 * null for anyone who does not own the route. Same shape as get_joined_session_route, so the same strict parser is used.
 */
export async function getOrganizerRoute(routeId: string): Promise<{ route: JoinedRoute | null; failed: boolean }> {
  if (!idSchema.safeParse(routeId).success) return { route: null, failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_route", { p_id: routeId });
  if (error) return { route: null, failed: true };
  if (data === null || data === undefined) return { route: null, failed: false };
  const route = parseJoinedRoute(data);
  return route ? { route, failed: false } : { route: null, failed: true };
}
