import { REJECTION_REASONS, type LapRejectionReason } from "./types";

const REASON_SET = new Set<string>(REJECTION_REASONS);

/** Maps PostgreSQL/RPC errors from timing RPCs to localized i18n keys. Raw DB text is never shown to users. */
const RULES: [string, string][] = [
  ["organizers cannot time", "organizerBlocked"],
  ["arrival verification is required", "arrivalRequired"],
  ["only available for competitive", "competeOnly"],
  ["not accepting timing runs", "notLive"],
  ["snapshot missing", "configMissing"],
  ["only closed-circuit", "closedCircuitOnly"],
  ["vehicle kind does not match", "vehicleMismatch"],
  ["vehicle not found", "vehicleNotFound"],
  ["maximum timing runs", "maxRuns"],
  ["sync_window_closed", "syncWindowClosed"],
  ["submission rate limit", "rateLimited"],
  ["maximum laps per run", "maxLapsRun"],
  ["maximum laps per session", "maxLapsSession"],
  ["session no longer exists", "sessionDeleted"],
  ["run not found", "runNotFound"],
  ["128 kb", "payloadTooLarge"],
  ["between 2 and 600", "invalidFixCount"],
];

export type RpcErrorLike = { code?: string; message?: string } | null | undefined;

export function mapTimingError(err: RpcErrorLike): string {
  if (err?.code === "42501") return "timing.err.signIn";
  const msg = (err?.message ?? "").toLowerCase();
  const hit = RULES.find(([needle]) => msg.includes(needle));
  if (hit) return `timing.err.${hit[1]}`;
  if (err?.code === "P0002") return "timing.err.notFound";
  if (err?.code === "22023") return "timing.err.invalidPayload";
  return "timing.err.generic";
}

/** Returns true if an RPC error is permanent (do not retry in offline queue; purge immediately). */
export function isPermanentSubmitError(err: RpcErrorLike): boolean {
  if (!err) return false;
  if (err.code === "22023" || err.code === "P0002") return true;
  const msg = (err.message ?? "").toLowerCase();
  return (
    msg.includes("sync_window_closed") ||
    msg.includes("session no longer exists") ||
    msg.includes("run not found") ||
    msg.includes("only closed-circuit") ||
    msg.includes("maximum laps per run") ||
    msg.includes("maximum laps per session")
  );
}

/** Maps a server rejection_reasons code to its timing.reason.<key> i18n key. */
export function rejectionReasonKey(reason: string): string {
  if (REASON_SET.has(reason)) {
    return `timing.reason.${reason as LapRejectionReason}`;
  }
  return "timing.reason.unknown";
}
