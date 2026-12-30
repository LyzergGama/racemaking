import type { LngLat } from "@/lib/geo/ewkb";
import { idSchema } from "@/features/sessions/schema";

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const valid = (p: LngLat | null | undefined): p is LngLat =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/**
 * Google Maps directions link (documented URL scheme, no API key, no script). Only the destination is sent; there is no origin parameter, so Google
 * asks the person's own device for the start. The app never reads the person's position. Returns null for a point that is not a real coordinate.
 */
export function googleDirectionsUrl(destination: LngLat | null | undefined): string | null {
  if (!valid(destination)) return null;
  const u = new URL("https://www.google.com/maps/dir/");
  u.searchParams.set("api", "1");
  u.searchParams.set("destination", `${round6(destination.lat)},${round6(destination.lng)}`);
  u.searchParams.set("travelmode", "driving");
  return u.toString();
}

/**
 * Coordinate-free internal link to RaceMAKING's built-in navigation screen (/navigate).
 * Only the opaque session UUID is placed in the URL; /navigate resolves and authorizes the precise destination strictly on the server
 * via existing RLS/RPCs, so precise coordinates never appear in query parameters, browser history, analytics, or logs.
 */
export function racemakingNavigateHref(sessionId: string | null | undefined): string | null {
  if (!sessionId || !idSchema.safeParse(sessionId).success) return null;
  return `/navigate?session=${encodeURIComponent(sessionId)}`;
}

export type DestinationSource = "meeting_point" | "venue";
export type Destination = { point: LngLat; source: DestinationSource };

/** Private meeting coordinates win; a venue-only session uses the approved venue's public point. No point at all means no directions. */
export function resolveDestination(meetingPoint: LngLat | null | undefined, venuePoint: LngLat | null | undefined): Destination | null {
  if (valid(meetingPoint)) return { point: meetingPoint, source: "meeting_point" };
  if (valid(venuePoint)) return { point: venuePoint, source: "venue" };
  return null;
}
