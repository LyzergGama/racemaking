import { z } from "zod";
import { vehicleSnapshotSchema } from "@/features/live-session/types";

export const LEAN_ESTIMATION_METHODS = [
  "gps_imu_fused",
  "gps_kinematic_estimate",
  "unavailable",
] as const;
export type LeanEstimationMethod = (typeof LEAN_ESTIMATION_METHODS)[number];

export type DriveStatus = "finished" | "interrupted";

export type ImuPermissionState = "idle" | "granted" | "denied" | "unsupported";

export type ImuSample = {
  timestampMs: number;
  /** Signed bank/roll angle in degrees (negative = left, positive = right), or null if unavailable. */
  rollDeg: number | null;
  /** Lateral acceleration in m/s² (negative = left, positive = right), or null if unavailable. */
  lateralAccelMps2: number | null;
  /** Yaw rotation rate in deg/s, or null if unavailable. */
  yawRateDegS: number | null;
};

export type DriveTelemetryLiveSnapshot = {
  recording: boolean;
  paused: boolean;
  startedAtMs: number | null;
  elapsedMs: number;
  pausedMs: number;
  distanceM: number;
  avgSpeedKmh: number | null;
  topSpeedKmh: number | null;
  zeroToHundredMs: number | null;
  best100mMs: number | null;
  best200mMs: number | null;
  best400mMs: number | null;
  best1000mMs: number | null;
  maxLeanLeftDeg: number | null;
  maxLeanRightDeg: number | null;
  leanEstimationMethod: LeanEstimationMethod;
  gpsSampleCount: number;
  validSampleCount: number;
  rejectedSampleCount: number;
  imuSupported: boolean;
  imuPermissionGranted: boolean;
};

export type DriveTelemetrySummary = {
  title: string;
  status: DriveStatus;
  session_id: string | null;
  vehicle_id: string | null;
  started_at: string;
  ended_at: string;
  duration_ms: number;
  paused_ms: number;
  distance_m: number;
  avg_speed_kmh: number | null;
  top_speed_kmh: number | null;
  zero_to_hundred_ms: number | null;
  best_100m_ms: number | null;
  best_200m_ms: number | null;
  best_400m_ms: number | null;
  best_1000m_ms: number | null;
  max_lean_left_deg: number | null;
  max_lean_right_deg: number | null;
  lean_estimation_method: LeanEstimationMethod;
  gps_sample_count: number;
  valid_sample_count: number;
  rejected_sample_count: number;
  imu_supported: boolean;
  imu_permission_granted: boolean;
  interruption_reason: string | null;
  quality_notes: string[];
  route_geometry: { type: "LineString"; coordinates: [number, number][] } | null;
};

const lineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(2),
});

export const driveRecordingListItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  status: z.enum(["finished", "interrupted"]),
  started_at: z.string(),
  ended_at: z.string(),
  duration_ms: z.number().int().nonnegative(),
  paused_ms: z.number().int().nonnegative(),
  distance_m: z.number().int().nonnegative(),
  avg_speed_kmh: z.number().nullable(),
  top_speed_kmh: z.number().nullable(),
  zero_to_hundred_ms: z.number().int().nullable(),
  best_100m_ms: z.number().int().nullable(),
  best_200m_ms: z.number().int().nullable(),
  best_400m_ms: z.number().int().nullable(),
  best_1000m_ms: z.number().int().nullable(),
  max_lean_left_deg: z.number().nullable(),
  max_lean_right_deg: z.number().nullable(),
  lean_estimation_method: z.enum(LEAN_ESTIMATION_METHODS),
  vehicle_snapshot: vehicleSnapshotSchema.nullable(),
  has_route_geometry: z.boolean(),
  created_at: z.string(),
});

export type DriveRecordingListItem = z.infer<typeof driveRecordingListItemSchema>;

export const driveRecordingDetailSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid().nullable(),
  vehicle_id: z.string().uuid().nullable(),
  vehicle_snapshot: vehicleSnapshotSchema.nullable(),
  title: z.string().min(1),
  status: z.enum(["finished", "interrupted"]),
  started_at: z.string(),
  ended_at: z.string(),
  duration_ms: z.number().int().nonnegative(),
  paused_ms: z.number().int().nonnegative(),
  distance_m: z.number().int().nonnegative(),
  avg_speed_kmh: z.number().nullable(),
  top_speed_kmh: z.number().nullable(),
  zero_to_hundred_ms: z.number().int().nullable(),
  best_100m_ms: z.number().int().nullable(),
  best_200m_ms: z.number().int().nullable(),
  best_400m_ms: z.number().int().nullable(),
  best_1000m_ms: z.number().int().nullable(),
  max_lean_left_deg: z.number().nullable(),
  max_lean_right_deg: z.number().nullable(),
  lean_estimation_method: z.enum(LEAN_ESTIMATION_METHODS),
  gps_sample_count: z.number().int().nonnegative(),
  valid_sample_count: z.number().int().nonnegative(),
  rejected_sample_count: z.number().int().nonnegative(),
  imu_supported: z.boolean(),
  imu_permission_granted: z.boolean(),
  interruption_reason: z.string().nullable(),
  quality_notes: z.array(z.string()),
  route_geometry: lineStringSchema.nullable(),
  created_at: z.string(),
});

export type DriveRecordingDetail = z.infer<typeof driveRecordingDetailSchema>;

export function parseDriveList(raw: unknown): DriveRecordingListItem[] | null {
  const res = z.array(driveRecordingListItemSchema).safeParse(raw);
  return res.success ? res.data : null;
}

export function parseDriveDetail(raw: unknown): DriveRecordingDetail | null {
  const res = driveRecordingDetailSchema.safeParse(raw);
  return res.success ? res.data : null;
}

export function formatSplitSeconds(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return `${(ms / 1000).toFixed(2)} dtk`;
}

export function formatDriveDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}j ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}d`;
  return `${m}m ${String(s).padStart(2, "0")}d`;
}

export function formatDriveDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

export function formatSpeedValue(kmh: number | null): string {
  if (kmh === null || !Number.isFinite(kmh)) return "—";
  return `${kmh.toFixed(1)} km/j`;
}

export function formatLeanAngle(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return "—";
  return `${deg.toFixed(1)}°`;
}
