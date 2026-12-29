/** Fixed discovery radius hard-coded server-side in public.sessions_nearby (ADR 0018). Never client-controlled. */
export const DISCOVERY_RADIUS_M = 100_000 as const;

/** Mirrors the public.session_category enum. */
export const SESSION_CATEGORIES = ["track_session", "drag_event", "meet_up", "convoy", "track_day", "community_event"] as const;
export type SessionCategory = (typeof SESSION_CATEGORIES)[number];
/** Mirrors public.session_group(...) = 'compete'. Discovery only ever returns these at a listable, verified closed-course venue. */
export const COMPETE_CATEGORIES: readonly SessionCategory[] = ["track_session", "drag_event", "track_day"];
export const isCompeteCategory = (c: SessionCategory) => COMPETE_CATEGORIES.includes(c);

/** Mirrors public.vehicle_kind. */
export const VEHICLE_KINDS = ["car", "motorcycle"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** Closed set accepted by sessions_nearby(p_within). Anything else raises 22023. */
export const TIME_WINDOWS = ["24h", "7d", "30d"] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number];

/** Closed set accepted by sessions_nearby(p_sort). Anything else raises 22023. */
export const DISCOVERY_SORTS = ["distance", "starts_at"] as const;
export type DiscoverySort = (typeof DISCOVERY_SORTS)[number];
export const DEFAULT_SORT: DiscoverySort = "distance";

/** The only statuses the RPC returns. */
export const PUBLIC_STATUSES = ["published", "open", "full"] as const;
export type PublicStatus = (typeof PUBLIC_STATUSES)[number];

export type DiscoveryFilters = { category: SessionCategory | null; vehicleKind: VehicleKind | null; within: TimeWindow | null };
export const NO_FILTERS: DiscoveryFilters = { category: null, vehicleKind: null, within: null };
export const activeFilterCount = (f: DiscoveryFilters) => [f.category, f.vehicleKind, f.within].filter((v) => v !== null).length;
export const filtersKey = (f: DiscoveryFilters) => `${f.category ?? "-"}|${f.vehicleKind ?? "-"}|${f.within ?? "-"}`;

/** One-shot foreground device GPS origin kept strictly in application memory (ADR 0018). */
export type DiscoveryOrigin = { lat: number; lng: number; acquiredAt: number };

/** Validated origin parameters sent to sessions_nearby (no radius argument; server hard-codes 100,000 m). */
export type NearbyDiscoveryRequest = { lat: number; lng: number; acquiredAt: number; key: string };

/**
 * The complete safe public projection of one nearby session (ADR 0009 + ADR 0018).
 * No title, organizer, description, precise meeting point, seat count, or check-in metadata exists here.
 */
export type PublicSession = {
  id: string;
  category: SessionCategory;
  vehicleKind: VehicleKind | null;
  status: PublicStatus;
  startsAt: string;
  endsAt: string;
  capacity: number;
  venueId: string | null;
  venueName: string | null;
  /** The stored public location: a venue point or a coarse 0.05 deg grid-cell centre. Never the precise meeting point. */
  lon: number;
  lat: number;
  /** Spheroidal distance in metres from the user's discovery origin to public_location (0..100000). */
  distanceM: number;
  /** True iff status = 'open', ends_at > now(), and check-in has not frozen the roster. PostgreSQL remains authoritative. */
  acceptsRequests: boolean;
};

/** True when an open session is frozen because check-in has opened: still visible, clearly non-joinable. */
export const isFrozenSession = (s: Pick<PublicSession, "status" | "acceptsRequests">) => s.status === "open" && !s.acceptsRequests;

export type DiscoveryResult = {
  radiusM: number;
  sort: DiscoverySort;
  sessions: PublicSession[];
  truncated: boolean;
  dropped: number;
};

export type DiscoveryErrorKind = "network" | "server" | "forbidden" | "invalid_input" | "invalid_response" | "aborted";
export class DiscoveryError extends Error {
  readonly kind: DiscoveryErrorKind;
  constructor(kind: DiscoveryErrorKind) {
    super(kind);
    this.name = "DiscoveryError";
    this.kind = kind;
  }
  /** Only transient failures are retried automatically. Bad input, denial and malformed responses will not improve by retrying. */
  get retriable() {
    return this.kind === "network" || this.kind === "server";
  }
}
