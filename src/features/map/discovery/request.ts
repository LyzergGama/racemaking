import { DEFAULT_SORT, filtersKey, type DiscoveryFilters, type DiscoveryOrigin, type DiscoverySort, type NearbyDiscoveryRequest } from "./types";

/**
 * Validates an in-memory device GPS origin for public.sessions_nearby.
 * Returns null when no origin is present or coordinates are non-finite / out of WGS84 range (fail closed: zero RPC calls).
 */
export function toNearbyRequest(origin: DiscoveryOrigin | null): NearbyDiscoveryRequest | null {
  if (!origin) return null;
  const { lat, lng, acquiredAt } = origin;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(acquiredAt)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng, acquiredAt, key: `${acquiredAt}:${lat.toFixed(6)},${lng.toFixed(6)}` };
}

/**
 * Arguments for public.sessions_nearby.
 * Never passes a radius parameter (100,000 m is hard-coded in PostgreSQL).
 * Unset optional filters are omitted so SQL defaults (null) apply.
 */
export function rpcArgs(req: NearbyDiscoveryRequest, f: DiscoveryFilters, sort: DiscoverySort = DEFAULT_SORT): Record<string, unknown> {
  return {
    p_lat: req.lat,
    p_lng: req.lng,
    ...(f.category ? { p_category: f.category } : {}),
    ...(f.vehicleKind ? { p_vehicle_kind: f.vehicleKind } : {}),
    ...(f.within ? { p_within: f.within } : {}),
    p_sort: sort,
  };
}

export const requestKey = (req: NearbyDiscoveryRequest, f: DiscoveryFilters, sort: DiscoverySort = DEFAULT_SORT) =>
  `${req.key}#${filtersKey(f)}#${sort}`;
