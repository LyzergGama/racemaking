"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { deriveRiderState, parseMyJoinRequests, type RiderState } from "./model";

export type RiderGarageVehicle = {
  id: string;
  kind: "car" | "motorcycle";
  make: string;
  model: string;
  year: number;
  isDefault: boolean;
};

export type RiderLoad =
  | { status: "idle" | "loading" | "signed_out" | "error" }
  | { status: "ready"; state: RiderState; isOrganizer: boolean; vehicles?: RiderGarageVehicle[] };

type Err = { code?: string; message?: string } | null;

/** The slice of the browser Supabase client used here: RLS-guarded reads only. No write ever goes through the browser client. */
export type JoinReadClient = {
  auth?: { getUser(): PromiseLike<{ data: { user: { id: string } | null } }> };
  rpc(fn: "list_my_join_requests"): PromiseLike<{ data: unknown; error: Err }>;
  from(table: "sessions" | "vehicles"): {
    select(cols: string): {
      eq(col: string, v: string): {
        maybeSingle?: () => PromiseLike<{ data: { id?: unknown } | null; error: Err }>;
        order?: (col: string, opts?: { ascending?: boolean }) => {
          order?: (col: string, opts?: { ascending?: boolean }) => PromiseLike<{ data: unknown; error: Err }>;
        };
      };
    };
  };
};

const IDLE: RiderLoad = { status: "idle" };
const signedOut = (e: Err) => e?.code === "42501" || e?.code === "PGRST301";

function parseGarageVehicles(raw: unknown): RiderGarageVehicle[] {
  if (!Array.isArray(raw)) return [];
  const out: RiderGarageVehicle[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (
      typeof r.id !== "string" ||
      (r.kind !== "car" && r.kind !== "motorcycle") ||
      typeof r.make !== "string" ||
      typeof r.model !== "string" ||
      typeof r.year !== "number"
    ) {
      continue;
    }
    out.push({
      id: r.id,
      kind: r.kind,
      make: r.make,
      model: r.model,
      year: r.year,
      isDefault: Boolean(r.is_default),
    });
  }
  return out;
}

/**
 * Loads the viewer's own join state for one selected session, whether the session is their own,
 * and (when authenticated with full browser client) their own Garage vehicles for mandatory join vehicle selection.
 */
export function useMyJoinRequests(
  sessionId: string | null,
  enabled: boolean,
  getClient: () => JoinReadClient = createClient as unknown as () => JoinReadClient,
) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string | null; value: RiderLoad }>({ key: null, value: IDLE });
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const key = sessionId ? `${sessionId}:${version}` : null;
  useEffect(() => {
    if (!sessionId || !enabled || !key) return;
    let stale = false;
    const done = (value: RiderLoad) => {
      if (!stale) setState({ key, value });
    };
    (async () => {
      try {
        const client = getClient();
        const ownQuery = client.from("sessions").select("id").eq("id", sessionId);
        const [mine, own, authRes] = await Promise.all([
          client.rpc("list_my_join_requests"),
          ownQuery.maybeSingle ? ownQuery.maybeSingle() : Promise.resolve({ data: null, error: null }),
          client.auth ? client.auth.getUser() : Promise.resolve({ data: { user: null } }),
        ]);
        if (mine.error) return done({ status: signedOut(mine.error) ? "signed_out" : "error" });
        const rows = parseMyJoinRequests(mine.data);
        if (!rows) return done({ status: "error" });

        let vehicles: RiderGarageVehicle[] | undefined;
        const uid = authRes?.data?.user?.id;
        if (uid) {
          const vq = client
            .from("vehicles")
            .select("id, kind, make, model, year, is_default")
            .eq("owner_id", uid);
          const ordered = vq.order?.("is_default", { ascending: false }).order?.("created_at", { ascending: false });
          if (ordered) {
            const vRes = await ordered;
            if (!vRes.error) {
              vehicles = parseGarageVehicles(vRes.data);
            }
          }
        }

        done({
          status: "ready",
          state: deriveRiderState(rows, sessionId),
          isOrganizer: !own.error && own.data?.id === sessionId,
          ...(vehicles !== undefined ? { vehicles } : {}),
        });
      } catch {
        done({ status: "error" });
      }
    })();
    return () => {
      stale = true;
    };
  }, [sessionId, enabled, key, getClient]);
  const load: RiderLoad =
    !sessionId || !enabled
      ? IDLE
      : state.key === key
        ? state.value
        : state.key?.startsWith(`${sessionId}:`) && state.value.status === "ready"
          ? state.value
          : { status: "loading" };
  return { load, reload };
}
