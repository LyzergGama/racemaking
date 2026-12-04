import type { DiscoveryResult, PublicSession, Viewport } from "./types";

export const vp = (west: number, south: number, east: number, north: number, zoom: number): Viewport => ({ bbox: { west, south, east, north }, zoom });
/** Jakarta area, zoom 12 (points tier). */
export const JAKARTA_Z12 = vp(106.7, -6.3, 106.95, -6.1, 12);
export const JAKARTA_Z12_MOVED = vp(107.4, -6.9, 107.7, -6.7, 12);
export const WORLD_Z1 = vp(-200, -85, 200, 85, 1);

export const session = (over: Partial<PublicSession> = {}): PublicSession => ({
  id: "d0000002-0000-0000-0000-000000000000",
  category: "meet_up",
  vehicleKind: null,
  status: "published",
  startsAt: "2026-12-10T03:00:00+00:00",
  endsAt: "2026-12-10T08:00:00+00:00",
  capacity: 20,
  venueId: null,
  venueName: null,
  lon: 106.825,
  lat: -6.225,
  ...over,
});
export const pointsResult = (sessions: PublicSession[] = [session()], truncated = false): DiscoveryResult => ({ tier: "points", sessions, truncated, dropped: 0 });
export const cellsResult = (counts: number[] = [3]): DiscoveryResult => ({ tier: "cells", cells: counts.map((count, i) => ({ lon: 106.17 + i, lat: -6.33, count })), truncated: false, dropped: 0 });

/** A raw RPC feature exactly as sessions_in_bounds emits it for the points tier, plus fields it must never emit, to prove they are not passed on. */
export const rawPoint = (props: Record<string, unknown> = {}, coords: unknown = [106.825, -6.225]) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: coords },
  properties: {
    id: "d0000002-0000-0000-0000-000000000000",
    category: "meet_up",
    vehicle_kind: null,
    status: "published",
    starts_at: "2026-12-10T03:00:00+00:00",
    ends_at: "2026-12-10T08:00:00+00:00",
    capacity: 20,
    venue_id: null,
    venue_name: null,
    ...props,
  },
});
export const rawCell = (count: unknown, coords: unknown = [106.171875, -6.328125]) => ({ type: "Feature", geometry: { type: "Point", coordinates: coords }, properties: { count } });
export const rawCollection = (tier: string, features: unknown[], truncated = false) => ({ type: "FeatureCollection", tier, truncated, features });

/** Manual timers: nothing runs until the test fires it. */
export function manualTimers() {
  let id = 0;
  const queue = new Map<number, { fn: () => void; ms: number }>();
  return {
    set: (fn: () => void, ms: number) => {
      queue.set(++id, { fn, ms });
      return id;
    },
    clear: (h: unknown) => void queue.delete(h as number),
    pending: () => [...queue.values()].map((t) => t.ms),
    count: () => queue.size,
    /** Runs the oldest pending timer. */
    fire() {
      const first = queue.entries().next();
      if (first.done) throw new Error("no pending timer");
      queue.delete(first.value[0]);
      first.value[1].fn();
    },
  };
}
export const settle = () => new Promise<void>((r) => setTimeout(r, 0));
