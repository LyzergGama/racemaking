import { DISCOVERY_RADIUS_M, type DiscoveryOrigin, type DiscoveryResult, type DiscoverySort, type PublicSession } from "./types";

export const origin = (lat = -6.2, lng = 106.82, acquiredAt = 1_700_000_000_000): DiscoveryOrigin => ({ lat, lng, acquiredAt });
export const JAKARTA_ORIGIN = origin(-6.2, 106.82, 1_700_000_000_000);
export const BANDUNG_ORIGIN = origin(-6.9175, 107.6191, 1_700_000_060_000);

export const session = (over: Partial<PublicSession> = {}): PublicSession => ({
  id: "d0000002-0000-0000-0000-000000000000",
  category: "meet_up",
  vehicleKind: null,
  status: "open",
  startsAt: "2026-12-10T03:00:00+00:00",
  endsAt: "2026-12-10T08:00:00+00:00",
  capacity: 20,
  venueId: null,
  venueName: null,
  lon: 106.825,
  lat: -6.225,
  distanceM: 2800,
  acceptsRequests: true,
  ...over,
});

export const nearbyResult = (
  sessions: PublicSession[] = [session()],
  opts: { truncated?: boolean; sort?: DiscoverySort; dropped?: number } = {},
): DiscoveryResult => ({
  radiusM: DISCOVERY_RADIUS_M,
  sort: opts.sort ?? "distance",
  sessions,
  truncated: opts.truncated ?? false,
  dropped: opts.dropped ?? 0,
});

/** A raw RPC feature matching public.sessions_nearby, plus optional extra fields to prove allowlist stripping. */
export const rawPoint = (props: Record<string, unknown> = {}, coords: unknown = [106.825, -6.225]) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: coords },
  properties: {
    id: "d0000002-0000-0000-0000-000000000000",
    category: "meet_up",
    vehicle_kind: null,
    status: "open",
    starts_at: "2026-12-10T03:00:00+00:00",
    ends_at: "2026-12-10T08:00:00+00:00",
    capacity: 20,
    venue_id: null,
    venue_name: null,
    distance_m: 2800,
    accepts_requests: true,
    ...props,
  },
});

export const rawCollection = (
  features: unknown[],
  opts: { truncated?: boolean; sort?: string; radius_m?: unknown } = {},
) => ({
  type: "FeatureCollection",
  radius_m: "radius_m" in opts ? opts.radius_m : DISCOVERY_RADIUS_M,
  sort: opts.sort ?? "distance",
  truncated: opts.truncated ?? false,
  features,
});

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
