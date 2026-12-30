import { z } from "zod";

export const VEHICLE_MODES = ["motorcycle", "motor_scooter", "car"] as const;
export type VehicleMode = (typeof VEHICLE_MODES)[number];

export const MANEUVER_TYPES = [
  "depart",
  "turn",
  "merge",
  "fork",
  "roundabout",
  "continue",
  "off_ramp",
  "on_ramp",
  "arrive",
  "uturn",
] as const;
export type ManeuverType = (typeof MANEUVER_TYPES)[number];

export const MANEUVER_MODIFIERS = [
  "left",
  "right",
  "sharp_left",
  "sharp_right",
  "slight_left",
  "slight_right",
  "straight",
  "uturn",
] as const;
export type ManeuverModifier = (typeof MANEUVER_MODIFIERS)[number] | null;

export type NavigationPhase = "idle" | "preview" | "navigating" | "rerouting" | "arrived";

export type GpsSignalState =
  | "idle"
  | "acquiring"
  | "locked"
  | "weak"
  | "lost"
  | "denied"
  | "unsupported"
  | "insecure";

export type NavigationErrorCode =
  | "routing_not_configured"
  | "geocoder_not_configured"
  | "motorcycle_profile_unsupported"
  | "no_route_found"
  | "provider_unavailable"
  | "network_error"
  | "invalid_request"
  | "rate_limited";

export const coordPairSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-90).max(90),
]);

export const navigationDestinationSchema = z.object({
  label: z.string().min(1).max(300),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  source: z.string().min(1).max(60),
  placeId: z.string().max(200).optional(),
});
export type NavigationDestination = z.infer<typeof navigationDestinationSchema>;

export const routeStepSchema = z.object({
  index: z.number().int().nonnegative(),
  maneuverType: z.enum(MANEUVER_TYPES),
  modifier: z.enum(MANEUVER_MODIFIERS).nullable(),
  roadName: z.string().max(200),
  instruction: z.string().max(400),
  distanceM: z.number().finite().nonnegative(),
  durationS: z.number().finite().nonnegative(),
  location: coordPairSchema,
  bearingAfterDeg: z.number().finite().min(0).max(360).nullable(),
  exitNumber: z.number().int().positive().nullable(),
  geometryIndex: z.number().int().nonnegative(),
});
export type RouteStep = z.infer<typeof routeStepSchema>;

export const navigationRouteSchema = z.object({
  provider: z.string().min(1).max(60),
  profile: z.enum(VEHICLE_MODES),
  avoidTolls: z.boolean(),
  /** True only when the routing provider accepted toll avoidance and confirmed (where reported) no toll roads are used. */
  tollAvoidanceEnforced: z.boolean(),
  /** Present when the provider explicitly reports whether the returned route uses any toll road. */
  hasToll: z.boolean().optional(),
  distanceM: z.number().finite().nonnegative(),
  durationS: z.number().finite().nonnegative(),
  coordinates: z.array(coordPairSchema).min(2),
  steps: z.array(routeStepSchema).min(1),
  fetchedAtMs: z.number().finite().positive(),
});
export type NavigationRoute = z.infer<typeof navigationRouteSchema>;

export const searchRequestSchema = z.object({
  query: z.string().trim().min(2).max(160),
  limit: z.number().int().min(1).max(8).optional(),
  proximity: z
    .object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
    })
    .optional(),
});
export type SearchRequest = z.infer<typeof searchRequestSchema>;

export const routeRequestSchema = z.object({
  origin: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  }),
  destination: z.object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  }),
  profile: z.enum(VEHICLE_MODES).default("motorcycle"),
  avoidTolls: z.boolean().default(true),
});
export type RouteRequest = z.infer<typeof routeRequestSchema>;

export type LivePosition = {
  lat: number;
  lng: number;
  accuracyM: number;
  headingDeg: number | null;
  speedMps: number | null;
  timestampMs: number;
  monoMs: number;
};

export type NavigationProgress = {
  snapped: [number, number];
  segmentIndex: number;
  alongDistanceM: number;
  distanceToRouteM: number;
  remainingDistanceM: number;
  remainingDurationS: number;
  etaMs: number;
  currentStepIndex: number;
  nextStepIndex: number | null;
  distanceToNextManeuverM: number;
  offRoute: boolean;
  offRouteSustainedMs: number;
  shouldReroute: boolean;
  arrived: boolean;
};

export type SessionNavigationErrorCode =
  | "unauthenticated"
  | "unauthorized"
  | "expired"
  | "unavailable"
  | "missing_destination"
  | "load_failed";

export type SessionNavigationError = {
  reason: SessionNavigationErrorCode;
  /** Back link only populated when the caller was authorized to view that session (never an existence oracle). */
  backHref?: string;
};

export type SessionNavigationTarget = {
  sessionId: string;
  role: "organizer" | "participant";
  sessionTitle: string;
  backHref: string;
  endsAt: string;
  serverNow: number;
  source: "meeting_point" | "venue";
  defaultVehicleMode?: VehicleMode;
  destination: NavigationDestination;
};
