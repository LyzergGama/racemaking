import type { PublicSession } from "./types";

/** Sessions that share one public location. Every non-venue session in the same 0.05 degree cell has the *same* stored position, so overlapping markers are the normal case, not an edge case. */
export type Spot = { key: string; lon: number; lat: number; sessions: PublicSession[] };
export const spotKey = (lon: number, lat: number) => `${lon.toFixed(6)},${lat.toFixed(6)}`;

export function groupIntoSpots(sessions: readonly PublicSession[]): Spot[] {
  const byKey = new Map<string, Spot>();
  for (const s of sessions) {
    const key = spotKey(s.lon, s.lat);
    const spot = byKey.get(key) ?? { key, lon: s.lon, lat: s.lat, sessions: [] };
    spot.sessions.push(s);
    byKey.set(key, spot);
  }
  for (const spot of byKey.values()) spot.sessions.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return [...byKey.values()].sort((a, b) => a.sessions[0].startsAt.localeCompare(b.sessions[0].startsAt) || a.key.localeCompare(b.key));
}
