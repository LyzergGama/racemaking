import type { Bbox } from "@/lib/geo/viewport";

/** Mirrors the public.session_category enum. */
export const SESSION_CATEGORIES = ["track_session", "drag_event", "meet_up", "convoy", "track_day", "community_event"] as const;
export type SessionCategory = (typeof SESSION_CATEGORIES)[number];
/** Mirrors public.session_group(...) = 'compete'. Discovery only ever returns these at a listable, verified closed-course venue. */
export const COMPETE_CATEGORIES: readonly SessionCategory[] = ["track_session", "drag_event", "track_day"];
export const isCompeteCategory = (c: SessionCategory) => COMPETE_CATEGORIES.includes(c);

/** Mirrors public.vehicle_kind. */
export const VEHICLE_KINDS = ["car", "motorcycle"] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

/** The closed set accepted by sessions_in_bounds(p_within). Anything else raises 22023. */
export const TIME_WINDOWS = ["24h", "7d", "30d"] as const;
export type TimeWindow = (typeof TIME_WINDOWS)[number];

/** The only statuses the RPC returns. */
export const PUBLIC_STATUSES = ["published", "open", "full"] as const;
export type PublicStatus = (typeof PUBLIC_STATUSES)[number];

export type DiscoveryFilters = { category: SessionCategory | null; vehicleKind: VehicleKind | null; within: TimeWindow | null };
export const NO_FILTERS: DiscoveryFilters = { category: null, vehicleKind: null, within: null };
export const activeFilterCount = (f: DiscoveryFilters) => [f.category, f.vehicleKind, f.within].filter((v) => v !== null).length;
export const filtersKey = (f: DiscoveryFilters) => `${f.category ?? "-"}|${f.vehicleKind ?? "-"}|${f.within ?? "-"}`;

/** A viewport as the map reports it (bbox in degrees, fractional zoom). */
export type Viewport = { bbox: Bbox; zoom: number };
/** What is actually sent: integer zoom, grid-snapped bbox clamped to the Indonesia envelope. */
export type DiscoveryRequest = { bbox: Bbox; zoom: number; key: string };

/** The complete safe public projection of one session (ADR 0009 D2 as amended 3 Dec 2026). No title, organizer, description or precise point exists here. */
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
  /** The stored public location: a venue point or a coarse grid-cell centre. Never the precise meeting point. */
  lon: number;
  lat: number;
};
export type CellBucket = { lon: number; lat: number; count: number };

export type DiscoveryResult =
  | { tier: "points"; sessions: PublicSession[]; truncated: boolean; dropped: number }
  | { tier: "cells"; cells: CellBucket[]; truncated: boolean; dropped: number };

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
