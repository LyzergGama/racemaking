"use client";
import { useEffect, useState } from "react";
import { parseSessionGeometry, type SessionGeometry } from "@/features/sessions/geometry";
import { createClient } from "@/lib/supabase/browser";

export type VenueGeometryState = { status: "idle" | "loading" | "ready" | "none" | "error"; geometry: SessionGeometry | null };
const IDLE: VenueGeometryState = { status: "idle", geometry: null };

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
/** Loads the public-safe boundary/layout of one selected venue session (get_session_venue_geometry). Fail-closed: any error or malformed payload draws nothing. */
export function useVenueGeometry(sessionId: string | null, enabled: boolean, getClient: () => Rpc = createClient as () => Rpc): VenueGeometryState {
  const [state, setState] = useState<{ id: string | null; value: VenueGeometryState }>({ id: null, value: IDLE });
  useEffect(() => {
    if (!sessionId || !enabled) return;
    let stale = false;
    (async () => {
      try {
        const { data, error } = await getClient().rpc("get_session_venue_geometry", { p_session_id: sessionId });
        if (stale) return;
        if (error) return setState({ id: sessionId, value: { status: "error", geometry: null } });
        const g = parseSessionGeometry(data);
        setState({ id: sessionId, value: g ? { status: "ready", geometry: g } : { status: "none", geometry: null } });
      } catch {
        if (!stale) setState({ id: sessionId, value: { status: "error", geometry: null } });
      }
    })();
    return () => { stale = true; };
  }, [sessionId, enabled, getClient]);
  if (!sessionId || !enabled) return IDLE;
  return state.id === sessionId ? state.value : { status: "loading", geometry: null };
}
