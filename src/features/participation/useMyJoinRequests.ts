"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { deriveRiderState, parseMyJoinRequests, type RiderState } from "./model";

export type RiderLoad =
  | { status: "idle" | "loading" | "signed_out" | "error" }
  | { status: "ready"; state: RiderState; isOrganizer: boolean };

type Err = { code?: string; message?: string } | null;
/** The slice of the browser Supabase client used here: two RLS-guarded reads and nothing else. No write ever goes through the browser client. */
export type JoinReadClient = {
  rpc(fn: "list_my_join_requests"): PromiseLike<{ data: unknown; error: Err }>;
  from(table: "sessions"): { select(cols: "id"): { eq(col: "id", v: string): { maybeSingle(): PromiseLike<{ data: { id?: unknown } | null; error: Err }> } } };
};
const IDLE: RiderLoad = { status: "idle" };
const signedOut = (e: Err) => e?.code === "42501" || e?.code === "PGRST301";

/**
 * Loads the viewer's own join state for one selected session (list_my_join_requests, scoped to the caller by the database) and whether the session is
 * their own (RLS only ever returns an organizer their own session row). Fail-closed: any error shows no state rather than a guess.
 */
export function useMyJoinRequests(sessionId: string | null, enabled: boolean, getClient: () => JoinReadClient = createClient as unknown as () => JoinReadClient) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string | null; value: RiderLoad }>({ key: null, value: IDLE });
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const key = sessionId ? `${sessionId}:${version}` : null;
  useEffect(() => {
    if (!sessionId || !enabled || !key) return;
    let stale = false;
    const done = (value: RiderLoad) => { if (!stale) setState({ key, value }); };
    (async () => {
      try {
        const client = getClient();
        const [mine, own] = await Promise.all([client.rpc("list_my_join_requests"), client.from("sessions").select("id").eq("id", sessionId).maybeSingle()]);
        if (mine.error) return done({ status: signedOut(mine.error) ? "signed_out" : "error" });
        const rows = parseMyJoinRequests(mine.data);
        if (!rows) return done({ status: "error" });
        done({ status: "ready", state: deriveRiderState(rows, sessionId), isOrganizer: !own.error && own.data?.id === sessionId });
      } catch {
        done({ status: "error" });
      }
    })();
    return () => { stale = true; };
  }, [sessionId, enabled, key, getClient]);
  const load: RiderLoad = !sessionId || !enabled ? IDLE : state.key === key ? state.value : state.key?.startsWith(`${sessionId}:`) && state.value.status === "ready" ? state.value : { status: "loading" };
  return { load, reload };
}
