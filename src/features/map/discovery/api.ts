import { parseDiscoveryResponse } from "./schema";
import { rpcArgs } from "./request";
import { DiscoveryError, type DiscoveryRequest, type DiscoveryFilters, type DiscoveryResult } from "./types";

export type DiscoveryFetcher = (req: DiscoveryRequest, filters: DiscoveryFilters, signal: AbortSignal) => Promise<DiscoveryResult>;

type RpcResponse = { data: unknown; error: { code?: string; message?: string } | null; status?: number };
/** The slice of the Supabase client used here. Typed loosely because the repo has no generated database types. */
export type RpcClient = { rpc(fn: string, args: Record<string, unknown>): { abortSignal(signal: AbortSignal): PromiseLike<RpcResponse> } };

/** Maps a PostgREST failure to a DiscoveryError. Raw server messages are never surfaced to the UI. */
export function classifyRpcError(error: { code?: string }, status: number | undefined): DiscoveryError {
  if (error.code === "22023") return new DiscoveryError("invalid_input");
  if (error.code === "42501" || error.code === "PGRST301" || status === 401 || status === 403) return new DiscoveryError("forbidden");
  if (status !== undefined && status >= 500) return new DiscoveryError("server");
  if (status !== undefined && status >= 400 && status < 500) return new DiscoveryError("invalid_input");
  return new DiscoveryError("network");
}

export function createRpcFetcher(getClient: () => RpcClient): DiscoveryFetcher {
  return async (req, filters, signal) => {
    if (signal.aborted) throw new DiscoveryError("aborted");
    let res: RpcResponse;
    try {
      res = await getClient().rpc("sessions_in_bounds", rpcArgs(req, filters)).abortSignal(signal);
    } catch {
      throw new DiscoveryError(signal.aborted ? "aborted" : "network");
    }
    if (signal.aborted) throw new DiscoveryError("aborted");
    if (res.error) throw classifyRpcError(res.error, res.status);
    return parseDiscoveryResponse(res.data);
  };
}
