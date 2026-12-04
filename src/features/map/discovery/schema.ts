import { DiscoveryError, PUBLIC_STATUSES, SESSION_CATEGORIES, VEHICLE_KINDS, isCompeteCategory, type CellBucket, type DiscoveryResult, type PublicSession, type PublicStatus, type SessionCategory, type VehicleKind } from "./types";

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

/** Copies exactly the documented public fields and nothing else, so an unexpected extra property can never reach the UI. Returns null for a feature that must not be shown. */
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
  // Defence in depth: COMPETE sessions are only ever public at a verified venue. The database guarantees it; the client refuses to draw one that arrives without a venue.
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
  };
}

function toCell(feature: Rec): CellBucket | null {
  const pos = position(feature);
  const p = feature.properties;
  if (!pos || !isRec(p) || !isNum(p.count) || !Number.isInteger(p.count) || p.count < 1) return null;
  return { lon: pos[0], lat: pos[1], count: p.count };
}

/** Validates a sessions_in_bounds response. Throws DiscoveryError("invalid_response") when the envelope is wrong; drops (and counts) individual features that are malformed or not allowed to be shown. */
export function parseDiscoveryResponse(raw: unknown): DiscoveryResult {
  if (!isRec(raw) || raw.type !== "FeatureCollection" || !Array.isArray(raw.features) || typeof raw.truncated !== "boolean") throw new DiscoveryError("invalid_response");
  if (raw.tier !== "points" && raw.tier !== "cells") throw new DiscoveryError("invalid_response");
  const features = raw.features.filter(isRec);
  const dropped = raw.features.length - features.length;
  if (raw.tier === "points") {
    const sessions = features.map(toSession).filter((s): s is PublicSession => s !== null);
    return { tier: "points", sessions, truncated: raw.truncated, dropped: dropped + features.length - sessions.length };
  }
  const cells = features.map(toCell).filter((c): c is CellBucket => c !== null);
  return { tier: "cells", cells, truncated: raw.truncated, dropped: dropped + features.length - cells.length };
}
