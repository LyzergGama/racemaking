/** Parsers for the Phase 6 M4 RPC payloads. Fail closed: a malformed payload is null, never a half-trusted object. */
import { z } from "zod";

const method = z.enum(["gps", "manual"]).nullable();
const myCheckIn = z.object({
  opened: z.boolean(), deadline: z.string().nullable(), radius_m: z.number().nullable(), has_meeting_point: z.boolean(),
  verified: z.boolean(), method, server_now: z.string(),
});
const board = z.object({
  opened: z.boolean(), deadline: z.string().nullable(), radius_m: z.number().nullable(), extensions_used: z.number().int(),
  has_meeting_point: z.boolean(), server_now: z.string(),
  participants: z.array(z.object({ participant_id: z.string(), username: z.string(), alias: z.string().nullable(), verified: z.boolean(), method })),
});
const notification = z.object({
  notification_id: z.string(),
  session_id: z.string(),
  kind: z.enum([
    "arrival_extended",
    "participant_removed",
    "participant_off_route",
    "participant_behind",
    "join_request_received",
    "join_request_approved",
    "join_request_rejected",
  ]),
  new_deadline: z.string().nullable(),
  created_at: z.string(),
  read_at: z.string().nullable(),
  session_category: z.string(),
  session_kind: z.string().nullable().optional(),
  session_status: z.string().nullable().optional(),
  starts_at: z.string(),
  ends_at: z.string().nullable().optional(),
  accepts_requests: z.boolean().nullable().optional(),
  request_status: z.enum(["pending", "approved", "rejected", "withdrawn"]).nullable().optional(),
  session_title: z.string().nullable().optional(),
  metadata: z
    .object({
      participant_name: z.string().optional(),
      distance_m: z.number().optional(),
      alert_id: z.string().optional(),
      request_id: z.string().optional(),
      requester_id: z.string().optional(),
      requester_name: z.string().optional(),
      requester_username: z.string().optional(),
      vehicle_label: z.string().optional(),
      vehicle_kind: z.string().optional(),
      vehicle_make: z.string().optional(),
      vehicle_model: z.string().optional(),
    })
    .nullable()
    .optional(),
});

export type MyCheckIn = z.infer<typeof myCheckIn>;
export type ArrivalBoardData = z.infer<typeof board>;
export type SessionNotification = z.infer<typeof notification>;
export const parseMyCheckIn = (v: unknown): MyCheckIn | null => myCheckIn.safeParse(v).data ?? null;
export const parseBoard = (v: unknown): ArrivalBoardData | null => board.safeParse(v).data ?? null;
export const parseNotifications = (v: unknown): SessionNotification[] | null => z.array(notification).safeParse(v).data ?? null;

export const MAX_EXTENSIONS = 6;
export const RADIUS = { min: 50, max: 500, default: 100 } as const;
export const absentOf = (b: ArrivalBoardData) => b.participants.filter((p) => !p.verified);
/** Mirrors the database's start window (2 h before the start, before the end) and the arrival gate. The database decides; this only enables the button. */
export function startBlocker(b: ArrivalBoardData, startsAt: string, endsAt: string, nowMs: number): "tooEarly" | "ended" | "absent" | null {
  if (nowMs >= Date.parse(endsAt)) return "ended";
  if (nowMs < Date.parse(startsAt) - 2 * 3600_000) return "tooEarly";
  return absentOf(b).length > 0 ? "absent" : null;
}
