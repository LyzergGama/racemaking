import { z } from "zod";

/** Immutable Garage vehicle snapshot attached to a participant or drive recording. */
export const vehicleSnapshotSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  kind: z.enum(["car", "motorcycle"]),
  make: z.string().min(1).max(60),
  model: z.string().min(1).max(80),
  year: z.number().int().min(1900).max(2100),
  label: z.string().min(1).max(160),
  cover_photo_path: z.string().min(1).max(200).nullable().optional(),
  spec_source: z.string().max(40).nullable().optional(),
});

export type VehicleSnapshot = z.infer<typeof vehicleSnapshotSchema>;

export const liveLocationSnapshotSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy_m: z.number().finite().min(0).max(500),
  heading_deg: z.number().finite().min(0).max(360).nullable(),
  speed_mps: z.number().finite().min(0).max(120).nullable(),
  route_progress_m: z.number().finite().min(0).nullable(),
  off_route_distance_m: z.number().finite().min(0).nullable(),
  is_off_route: z.boolean(),
  is_behind: z.boolean(),
  is_stationary: z.boolean(),
  fix_recorded_at: z.string(),
  updated_at: z.string(),
});

export type LiveLocationSnapshot = z.infer<typeof liveLocationSnapshotSchema>;

export const realtimeLiveLocationRowSchema = liveLocationSnapshotSchema.extend({
  session_id: z.string().uuid(),
  user_id: z.string().uuid(),
  is_sharing: z.boolean(),
});

export type RealtimeLiveLocationRow = z.infer<typeof realtimeLiveLocationRowSchema>;

export const sessionRosterMemberSchema = z.object({
  participant_id: z.string().uuid().optional().nullable(),
  user_id: z.string().uuid(),
  role: z.enum(["organizer", "participant"]),
  username: z.string().min(1),
  alias: z.string().nullable(),
  verification_level: z.union([z.number(), z.string()]).nullable().optional(),
  joined_at: z.string().optional().nullable(),
  is_me: z.boolean(),
  arrival_verified: z.boolean().optional(),
  vehicle_id: z.string().uuid().nullable().optional(),
  vehicle_snapshot: vehicleSnapshotSchema.nullable(),
  is_sharing: z.boolean(),
  live_location: liveLocationSnapshotSchema.nullable(),
});

export type SessionRosterMember = z.infer<typeof sessionRosterMemberSchema>;

export const sessionRosterPayloadSchema = z.object({
  session_id: z.string().uuid(),
  status: z.string(),
  session_kind: z.string().nullable().optional(),
  ends_at: z.string(),
  server_now: z.string(),
  is_organizer: z.boolean(),
  organizer: sessionRosterMemberSchema.nullable(),
  participants: z.array(sessionRosterMemberSchema),
});

export type SessionRosterPayload = z.infer<typeof sessionRosterPayloadSchema>;

export type LiveParticipantStatus =
  | "sharing"
  | "off_route"
  | "behind"
  | "stopped"
  | "gps_weak"
  | "stale"
  | "disconnected"
  | "not_sharing";

export type LiveParticipantView = {
  userId: string;
  participantId: string | null;
  role: "organizer" | "participant";
  username: string;
  displayName: string;
  isMe: boolean;
  arrivalVerified: boolean;
  joinedAt: string | null;
  vehicleSnapshot: VehicleSnapshot | null;
  vehiclePhotoUrl: string | null;
  isSharing: boolean;
  liveLocation: LiveLocationSnapshot | null;
  status: LiveParticipantStatus;
  fixAgeMs: number | null;
  routeProgressM: number | null;
  routeProgressRatio: number | null;
  offRouteDistanceM: number | null;
  lagBehindM: number | null;
  headingDeg: number | null;
  speedKmh: number | null;
};

export type RouteAlertKind = "off_route" | "behind";

export type RouteMonitoringAlertEvent = {
  participantUserId: string;
  participantName: string;
  kind: RouteAlertKind;
  distanceM: number;
  detectedAtMs: number;
};

export function parseVehicleSnapshot(value: unknown): VehicleSnapshot | null {
  const res = vehicleSnapshotSchema.safeParse(value);
  return res.success ? res.data : null;
}

export function parseSessionRoster(value: unknown): SessionRosterPayload | null {
  const res = sessionRosterPayloadSchema.safeParse(value);
  return res.success ? res.data : null;
}

export function parseRealtimeLiveLocationRow(value: unknown): RealtimeLiveLocationRow | null {
  const res = realtimeLiveLocationRowSchema.safeParse(value);
  return res.success ? res.data : null;
}
