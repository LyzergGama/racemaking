import { createClient } from "@/lib/supabase/browser";
import { isPermanentSubmitError, type RpcErrorLike } from "./errors";
import {
  lapVerdictSchema,
  runFinishResponseSchema,
  runStartResponseSchema,
  type LapVerdict,
  type MotionSummary,
  type RunFinishResponse,
  type RunStartResponse,
  type TimingFix,
} from "./types";

/**
 * Browser-side authenticated RPC client for live timing (ADR 0019 §4, §9).
 * Calls Supabase PostgREST directly with the rider's session JWT so:
 *   1. get_timing_clock() measures true direct RTT without an extra app-server hop.
 *   2. Raw GPS coordinates go straight to PostgreSQL validation and are never logged in app server middleware.
 */

export type TimingRpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: RpcErrorLike; transient: boolean };

export interface TimingRpcClient {
  getTimingClock(): Promise<string>;
  startRaceRun(sessionId: string, vehicleId: string | null): Promise<TimingRpcResult<RunStartResponse>>;
  submitLapAttempt(args: {
    runId: string;
    idempotencyKey: string;
    fixes: TimingFix[];
    motionSummary: MotionSummary | null;
  }): Promise<TimingRpcResult<LapVerdict>>;
  finishRaceRun(runId: string): Promise<TimingRpcResult<RunFinishResponse>>;
}

type SupabaseRpcLike = {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcErrorLike; status?: number }>;
};

function isTransientStatus(status: number | undefined, error: RpcErrorLike): boolean {
  if (isPermanentSubmitError(error)) return false;
  if (error?.code === "42501") return false;
  if (status === undefined) return true; // network/fetch failure
  return status >= 500 || status === 429 || status === 408;
}

export function createTimingRpcClient(getClient: () => SupabaseRpcLike = () => createClient()): TimingRpcClient {
  return {
    async getTimingClock(): Promise<string> {
      const { data, error } = await getClient().rpc("get_timing_clock");
      if (error || typeof data !== "string") {
        throw new Error("timing_clock_failed");
      }
      return data;
    },

    async startRaceRun(sessionId, vehicleId): Promise<TimingRpcResult<RunStartResponse>> {
      try {
        const { data, error, status } = await getClient().rpc("start_race_run", {
          p_session_id: sessionId,
          p_vehicle_id: vehicleId,
        });
        if (error) {
          return { ok: false, error, transient: isTransientStatus(status, error) };
        }
        const parsed = runStartResponseSchema.safeParse(data);
        if (!parsed.success) {
          return { ok: false, error: { message: "invalid_run_response" }, transient: false };
        }
        return { ok: true, data: parsed.data };
      } catch {
        return { ok: false, error: { message: "network_error" }, transient: true };
      }
    },

    async submitLapAttempt({ runId, idempotencyKey, fixes, motionSummary }): Promise<TimingRpcResult<LapVerdict>> {
      try {
        const { data, error, status } = await getClient().rpc("submit_lap_attempt", {
          p_run_id: runId,
          p_idempotency_key: idempotencyKey,
          p_fixes: fixes,
          p_motion_summary: motionSummary,
        });
        if (error) {
          return { ok: false, error, transient: isTransientStatus(status, error) };
        }
        const parsed = lapVerdictSchema.safeParse(data);
        if (!parsed.success) {
          return { ok: false, error: { message: "invalid_verdict_response" }, transient: false };
        }
        return { ok: true, data: parsed.data };
      } catch {
        return { ok: false, error: { message: "network_error" }, transient: true };
      }
    },

    async finishRaceRun(runId): Promise<TimingRpcResult<RunFinishResponse>> {
      try {
        const { data, error, status } = await getClient().rpc("finish_race_run", {
          p_run_id: runId,
        });
        if (error) {
          return { ok: false, error, transient: isTransientStatus(status, error) };
        }
        const parsed = runFinishResponseSchema.safeParse(data);
        if (!parsed.success) {
          return { ok: false, error: { message: "invalid_finish_response" }, transient: false };
        }
        return { ok: true, data: parsed.data };
      } catch {
        return { ok: false, error: { message: "network_error" }, transient: true };
      }
    },
  };
}
