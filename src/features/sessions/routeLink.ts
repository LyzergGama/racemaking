import { createClient } from "@/lib/supabase/server";
import { idSchema } from "./schema";

export type RouteRef = { id: string; title: string };
export type RouteRow = { id: unknown; title: unknown; session_id: unknown };

/** Splits the owner's routes into the one linked to this session and the free ones that could be linked. Routes linked to other sessions are never offered. */
export function splitRoutes(rows: RouteRow[], sessionId: string): { linked: RouteRef | null; available: RouteRef[] } {
  let linked: RouteRef | null = null;
  const available: RouteRef[] = [];
  for (const r of rows) {
    const ref = { id: String(r.id), title: String(r.title) };
    if (r.session_id === sessionId) linked ??= ref;
    else if (r.session_id === null || r.session_id === undefined) available.push(ref);
  }
  return { linked, available };
}

/** Owner-only (RLS: routes_select_own). Reads id, title and link only, never geometry. */
export async function getSessionRoutes(sessionId: string): Promise<{ linked: RouteRef | null; available: RouteRef[]; failed: boolean }> {
  if (!idSchema.safeParse(sessionId).success) return { linked: null, available: [], failed: true };
  const supabase = await createClient();
  const { data, error } = await supabase.from("routes").select("id, title, session_id").or(`session_id.eq.${sessionId},session_id.is.null`).order("created_at", { ascending: false }).limit(100);
  if (error || !data) return { linked: null, available: [], failed: true };
  return { ...splitRoutes(data as RouteRow[], sessionId), failed: false };
}
