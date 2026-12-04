import { INDONESIA_BBOX } from "@/lib/geo/constants";
import { bboxKey, snapBbox } from "@/lib/geo/viewport";
import { filtersKey, type DiscoveryFilters, type DiscoveryRequest, type Viewport } from "./types";

/**
 * Turns what the map reports into what the RPC accepts. The RPC rejects (22023) a bbox beyond +-180/+-90 or with west >= east,
 * and MapLibre can report longitudes beyond +-180 at low zoom, so the box is snapped, then clamped to the Indonesia envelope the server clamps to anyway.
 * Returns null when the viewport has no usable area inside the envelope (no request is needed; the answer is empty).
 */
export function toDiscoveryRequest({ bbox, zoom }: Viewport): DiscoveryRequest | null {
  const { west, south, east, north } = bbox;
  if (![west, south, east, north, zoom].every(Number.isFinite)) return null;
  const z = Math.min(Math.max(Math.floor(zoom), 0), 20);
  const s = snapBbox(bbox, z);
  const clamped = {
    west: Math.max(s.west, INDONESIA_BBOX.west),
    south: Math.max(s.south, INDONESIA_BBOX.south),
    east: Math.min(s.east, INDONESIA_BBOX.east),
    north: Math.min(s.north, INDONESIA_BBOX.north),
  };
  if (clamped.west >= clamped.east || clamped.south >= clamped.north) return null;
  return { bbox: clamped, zoom: z, key: bboxKey(clamped, z) };
}

/** Arguments for sessions_in_bounds. Unset filters are omitted so the SQL defaults (null) apply. */
export function rpcArgs(req: DiscoveryRequest, f: DiscoveryFilters): Record<string, unknown> {
  return {
    p_west: req.bbox.west,
    p_south: req.bbox.south,
    p_east: req.bbox.east,
    p_north: req.bbox.north,
    p_zoom: req.zoom,
    ...(f.category ? { p_category: f.category } : {}),
    ...(f.vehicleKind ? { p_vehicle_kind: f.vehicleKind } : {}),
    ...(f.within ? { p_within: f.within } : {}),
  };
}

export const requestKey = (req: DiscoveryRequest, f: DiscoveryFilters) => `${req.key}#${filtersKey(f)}`;
