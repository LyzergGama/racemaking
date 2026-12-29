import { DEFAULT_SORT, type DiscoverySort, type PublicSession } from "./types";

/**
 * Sessions that share one public location. Every non-venue session in the same 0.05 degree cell has the *same* stored position,
 * so overlapping markers are the normal case, not an edge case.
 */
export type Spot = { key: string; lon: number; lat: number; sessions: PublicSession[] };
export const spotKey = (lon: number, lat: number) => `${lon.toFixed(6)},${lat.toFixed(6)}`;

export function compareSessions(a: PublicSession, b: PublicSession, sort: DiscoverySort = DEFAULT_SORT): number {
  if (sort === "starts_at") {
    return a.startsAt.localeCompare(b.startsAt) || a.distanceM - b.distanceM || a.id.localeCompare(b.id);
  }
  return a.distanceM - b.distanceM || a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id);
}

export function groupIntoSpots(sessions: readonly PublicSession[], sort: DiscoverySort = DEFAULT_SORT): Spot[] {
  const byKey = new Map<string, Spot>();
  for (const s of sessions) {
    const key = spotKey(s.lon, s.lat);
    const spot = byKey.get(key) ?? { key, lon: s.lon, lat: s.lat, sessions: [] };
    spot.sessions.push(s);
    byKey.set(key, spot);
  }
  for (const spot of byKey.values()) spot.sessions.sort((a, b) => compareSessions(a, b, sort));
  return [...byKey.values()].sort((a, b) => compareSessions(a.sessions[0], b.sessions[0], sort) || a.key.localeCompare(b.key));
}
