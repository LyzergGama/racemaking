import { z } from "zod";

export const REJECTION_REASONS = [
  "missing_start_finish_crossing",
  "missed_crossing_or_gap",
  "non_monotonic_timestamps",
  "stale_gps_fix",
  "reverse_crossing",
  "outside_venue_boundary",
  "poor_gate_accuracy",
  "poor_gps_accuracy",
  "gap_over_gate",
  "gps_dropout",
  "off_track_corridor",
  "incomplete_lap_progression",
  "insufficient_distance",
  "implausible_lap_time",
  "implausible_physics",
  "before_session_start",
  "after_session_cutoff",
  "future_timestamp",
  "duplicate_trace",
  "overlapping_lap",
] as const;

export type LapRejectionReason = (typeof REJECTION_REASONS)[number];

const coordSchema = z.tuple([z.number().finite(), z.number().finite()]);
const lineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(coordSchema).min(2),
});
const polygonSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z.array(z.array(coordSchema).min(4)).min(1),
});
const multiPolygonSchema = z.object({
  type: z.literal("MultiPolygon"),
  coordinates: z.array(z.array(z.array(coordSchema).min(4)).min(1)).min(1),
});
const boundarySchema = z.union([polygonSchema, multiPolygonSchema]);

export type GeoJsonLineString = z.infer<typeof lineStringSchema>;
export type GeoJsonPolygon = z.infer<typeof polygonSchema>;
export type GeoJsonMultiPolygon = z.infer<typeof multiPolygonSchema>;
export type GeoJsonBoundary = z.infer<typeof boundarySchema>;

export const raceSessionConfigSchema = z.object({
  config_id: z.string().uuid(),
  session_id: z.string().uuid().nullable(),
  venue_name: z.string(),
  track_name: z.string(),
  layout_kind: z.enum(["closed_circuit", "point_to_point"]),
  direction: z.enum(["clockwise", "counterclockwise", "forward"]),
  layout_length_m: z.number().positive(),
  geometry_sha256: z.string().min(1),
  started_at: z.string(),
  session_starts_at: z.string(),
  session_ends_at: z.string(),
  closed_at: z.string().nullable(),
  boundary: boundarySchema,
  layout: lineStringSchema,
  start_finish_line: lineStringSchema,
  finish_line: lineStringSchema.nullable(),
});
export type RaceSessionConfig = z.infer<typeof raceSessionConfigSchema>;

export const timingFixSchema = z.object({
  t_mono_ms: z.number().finite().min(0),
  t_gps_ms: z.number().finite().min(0),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  acc_m: z.number().finite().min(0).max(100000),
});
export type TimingFix = z.infer<typeof timingFixSchema>;

export type MotionSummary = {
  sample_count: number;
  rms_accel: number;
  peak_accel: number;
  permission_granted: boolean;
};

export const runStartResponseSchema = z.object({
  run_id: z.string().uuid(),
  config_id: z.string().uuid(),
  session_id: z.string().uuid(),
  armed_at: z.string(),
  vehicle_kind: z.enum(["car", "motorcycle"]).nullable(),
  vehicle_label: z.string().nullable(),
  verification_tier: z.literal("web_unverified"),
});
export type RunStartResponse = z.infer<typeof runStartResponseSchema>;

export const runFinishResponseSchema = z.object({
  run_id: z.string().uuid(),
  status: z.enum(["armed", "running", "finished", "aborted"]),
  ended_at: z.string().nullable(),
});
export type RunFinishResponse = z.infer<typeof runFinishResponseSchema>;

export const lapVerdictSchema = z.object({
  lap_id: z.string().uuid(),
  lap_number: z.number().int().positive(),
  server_lap_ms: z.number().int().positive(),
  lap_started_at: z.string(),
  lap_ended_at: z.string(),
  validation_status: z.enum(["valid", "rejected"]),
  verification_tier: z.literal("web_unverified"),
  rejection_reasons: z.array(z.string()),
  idempotent_replay: z.boolean(),
});
export type LapVerdict = z.infer<typeof lapVerdictSchema>;

export const personalLapSchema = z.object({
  lap_id: z.string().uuid(),
  run_id: z.string().uuid(),
  config_id: z.string().uuid(),
  session_id: z.string().uuid().nullable(),
  lap_number: z.number().int().positive(),
  server_lap_ms: z.number().int().positive(),
  lap_started_at: z.string(),
  lap_ended_at: z.string(),
  validation_status: z.enum(["valid", "rejected"]),
  verification_tier: z.literal("web_unverified"),
  moderation_status: z.enum(["none", "disputed", "revoked"]),
  rejection_reasons: z.array(z.string()),
  fix_count: z.number().int().nonnegative(),
  median_accuracy_m: z.number().nonnegative(),
  max_gap_ms: z.number().int().nonnegative(),
  corridor_pct: z.number().min(0).max(100),
  measured_distance_m: z.number().nonnegative(),
  vehicle_kind: z.enum(["car", "motorcycle"]).nullable(),
  vehicle_label: z.string().nullable(),
  venue_name: z.string(),
  track_name: z.string(),
  session_category: z.string(),
  geometry_sha256: z.string(),
  received_at: z.string(),
});
export type PersonalLap = z.infer<typeof personalLapSchema>;

export const anonymousResultRowSchema = z
  .object({
    rank: z.number().int().positive(),
    is_me: z.boolean(),
    vehicle_kind: z.enum(["car", "motorcycle"]).nullable(),
    best_lap_ms: z.number().int().positive(),
    valid_lap_count: z.number().int().positive(),
    best_lap_recorded_at: z.string(),
    verification_tier: z.literal("web_unverified"),
  })
  .strict();
export type AnonymousResultRow = z.infer<typeof anonymousResultRowSchema>;

export const sessionRaceResultsSchema = z.object({
  session_id: z.string().uuid(),
  category: z.string(),
  starts_at: z.string(),
  session_status: z.string(),
  venue_name: z.string(),
  track_name: z.string(),
  layout_kind: z.enum(["closed_circuit", "point_to_point"]),
  geometry_sha256: z.string(),
  started_at: z.string(),
  closed_at: z.string().nullable(),
  results: z.array(anonymousResultRowSchema),
});
export type SessionRaceResults = z.infer<typeof sessionRaceResultsSchema>;

export type CompatibleVehicle = {
  id: string;
  kind: "car" | "motorcycle";
  label: string;
};

export type QueuedLapPacket = {
  key: string;
  runId: string;
  configId: string;
  sessionId: string;
  idempotencyKey: string;
  lapIndex: number;
  provisionalLapMs: number;
  fixes: TimingFix[];
  motionSummary: MotionSummary | null;
  capturedAtMs: number;
  cutoffAtMs: number;
  attempts: number;
  lastError: string | null;
  nextRetryAtMs: number;
};

export type TimingRunPhase = "ready" | "arming" | "armed" | "running" | "paused" | "completed" | "error";

export type GpsQuality = "idle" | "acquiring" | "locked" | "weak" | "lost" | "denied" | "unsupported" | "insecure";

export function parseRaceSessionConfig(raw: unknown): RaceSessionConfig | null {
  const res = raceSessionConfigSchema.safeParse(raw);
  return res.success ? res.data : null;
}

export function parsePersonalLaps(raw: unknown): PersonalLap[] | null {
  const res = z.array(personalLapSchema).safeParse(raw);
  return res.success ? res.data : null;
}

export function parseSessionRaceResults(raw: unknown): SessionRaceResults | null {
  const res = sessionRaceResultsSchema.safeParse(raw);
  return res.success ? res.data : null;
}

/** Formats milliseconds as M:SS.mmm (e.g. 1:59.048). */
export function formatLapMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "--:--.---";
  const rounded = Math.round(ms);
  const mins = Math.floor(rounded / 60000);
  const secs = Math.floor((rounded % 60000) / 1000);
  const millis = rounded % 1000;
  return `${mins}:${String(secs).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

/** Formats elapsed session/live timer milliseconds as MM:SS.d (10 Hz readability without jitter). */
export function formatLiveMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "00:00.0";
  const totalTenths = Math.floor(ms / 100);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

/** Formats a lap delta relative to best lap (e.g. +0.342s or -0.120s). */
export function formatDeltaMs(deltaMs: number): string {
  const sign = deltaMs >= 0 ? "+" : "-";
  const abs = Math.abs(Math.round(deltaMs));
  const secs = (abs / 1000).toFixed(3);
  return `${sign}${secs}s`;
}
