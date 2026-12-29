import {
  DISCOVERY_RADIUS_M,
  DISCOVERY_SORTS,
  DiscoveryError,
  PUBLIC_STATUSES,
  SESSION_CATEGORIES,
  VEHICLE_KINDS,
  isCompeteCategory,
  type DiscoveryResult,
  type DiscoverySort,
  type PublicSession,
  type PublicStatus,
  type SessionCategory,
  type VehicleKind,
} from "./types";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => isStr(v) && (list as readonly string[]).includes(v);
const validDate = (v: unknown): v is string => isStr(v) && !Number.isNaN(Date.parse(v));

function position(feature: Rec): [number, number] | null {
  const g = feature.geometry;
  if (!isRec(g) || g.type !== "Point" || !Array.isArray(g.coordinates) || g.coordinates.length < 2) return null;
  const [lon, lat] = g.coordinates;
  if (!isNum(lon) || !isNum(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return [lon, lat];
}

/**
 * Copies exactly the documented public fields from sessions_nearby and nothing else, so unexpected or private fields never reach the UI.
 * Defence in depth: refuses COMPETE sessions without a venue, non-public statuses, and distances outside [0, 100000].
 */
function toSession(feature: Rec): PublicSession | null {
  const pos = position(feature);
  const p = feature.properties;
  if (!pos || !isRec(p)) return null;
  if (!isStr(p.id) || !UUID.test(p.id)) return null;
  if (!oneOf(SESSION_CATEGORIES, p.category)) return null;
  if (!oneOf(PUBLIC_STATUSES, p.status)) return null;
  const vehicle = p.vehicle_kind ?? null;
  if (vehicle !== null && !oneOf(VEHICLE_KINDS, vehicle)) return null;
  if (!validDate(p.starts_at) || !validDate(p.ends_at)) return null;
  if (!isNum(p.capacity) || !Number.isInteger(p.capacity)) return null;
  const venueId = p.venue_id ?? null;
  const venueName = p.venue_name ?? null;
  if ((venueId !== null && !isStr(venueId)) || (venueName !== null && !isStr(venueName))) return null;
  if (!isNum(p.distance_m) || p.distance_m < 0 || p.distance_m > DISCOVERY_RADIUS_M) return null;
  if (typeof p.accepts_requests !== "boolean") return null;
  // Defence in depth: COMPETE sessions are only ever public at a verified venue.
  if (isCompeteCategory(p.category as SessionCategory) && venueId === null) return null;
  return {
    id: p.id,
    category: p.category as SessionCategory,
    vehicleKind: vehicle as VehicleKind | null,
    status: p.status as PublicStatus,
    startsAt: p.starts_at,
    endsAt: p.ends_at,
    capacity: p.capacity,
    venueId: venueId as string | null,
    venueName: venueName as string | null,
    lon: pos[0],
    lat: pos[1],
    distanceM: Math.round(p.distance_m),
    acceptsRequests: p.status === "open" && p.accepts_requests,
  };
}

/**
 * Validates a public.sessions_nearby response.
 * Throws DiscoveryError("invalid_response") when the envelope is wrong (including unexpected radius_m);
 * drops (and counts) individual features that are malformed or disallowed.
 */
export function parseDiscoveryResponse(raw: unknown): DiscoveryResult {
  if (!isRec(raw) || raw.type !== "FeatureCollection" || !Array.isArray(raw.features) || typeof raw.truncated !== "boolean") {
    throw new DiscoveryError("invalid_response");
  }
  if (raw.radius_m !== DISCOVERY_RADIUS_M) throw new DiscoveryError("invalid_response");
  if (!oneOf(DISCOVERY_SORTS, raw.sort)) throw new DiscoveryError("invalid_response");
  const features = raw.features.filter(isRec);
  const dropped = raw.features.length - features.length;
  const sessions = features.map(toSession).filter((s): s is PublicSession => s !== null);
  return {
    radiusM: DISCOVERY_RADIUS_M,
    sort: raw.sort as DiscoverySort,
    sessions,
    truncated: raw.truncated,
    dropped: dropped + features.length - sessions.length,
  };
}
