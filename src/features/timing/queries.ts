import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import {
  parsePersonalLaps,
  parseRaceSessionConfig,
  parseSessionRaceResults,
  type CompatibleVehicle,
  type PersonalLap,
  type RaceSessionConfig,
  type SessionRaceResults,
} from "./types";

async function readRpc<T>(
  rpc: string,
  args: Record<string, unknown> | undefined,
  parse: (raw: unknown) => T | null,
): Promise<{ data: T | null; failed: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(rpc, args);
  if (error) return { data: null, failed: true };
  if (data === null || data === undefined) return { data: null, failed: false };
  const parsed = parse(data);
  return parsed === null ? { data: null, failed: true } : { data: parsed, failed: false };
}

const empty = <T>() => Promise.resolve({ data: null as T | null, failed: false });

/** Immutable race track configuration snapshot for an active in_progress COMPETE session. */
export const getRaceSessionConfig = (sessionId: string): Promise<{ data: RaceSessionConfig | null; failed: boolean }> =>
  idSchema.safeParse(sessionId).success
    ? readRpc("get_race_session_config", { p_session_id: sessionId }, parseRaceSessionConfig)
    : empty<RaceSessionConfig>();

/** Anonymous shared GROUP results board (ADR 0019 §7 / ADR 0014 A7). Stays accessible post-completion and post-ends_at. */
export const getSessionRaceResults = (sessionId: string): Promise<{ data: SessionRaceResults | null; failed: boolean }> =>
  idSchema.safeParse(sessionId).success
    ? readRpc("get_session_race_results", { p_session_id: sessionId }, parseSessionRaceResults)
    : empty<SessionRaceResults>();

/** Owner-only personal lap history (survives session end and organizer account deletion). */
export const listMyLaps = (
  sessionId?: string | null,
  limit = 100,
): Promise<{ data: PersonalLap[] | null; failed: boolean }> => {
  if (sessionId && !idSchema.safeParse(sessionId).success) {
    return Promise.resolve({ data: [], failed: false });
  }
  return readRpc(
    "list_my_laps",
    { p_session_id: sessionId ?? null, p_limit: limit },
    parsePersonalLaps,
  );
};

/** Loads the caller's own garage vehicles compatible with the session's vehicle_kind (Decision 6). */
export async function listCompatibleVehicles(
  sessionVehicleKind: "car" | "motorcycle" | null,
): Promise<CompatibleVehicle[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  let q = supabase
    .from("vehicles")
    .select("id, kind, make, model, year")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);
  if (sessionVehicleKind) {
    q = q.eq("kind", sessionVehicleKind);
  }
  const { data, error } = await q;
  if (error || !Array.isArray(data)) return [];
  return data
    .filter((v): v is { id: string; kind: "car" | "motorcycle"; make: string; model: string; year: number } =>
      typeof v.id === "string" && (v.kind === "car" || v.kind === "motorcycle") && typeof v.make === "string",
    )
    .map((v) => ({
      id: v.id,
      kind: v.kind,
      label: `${v.make} ${v.model} (${v.year})`,
    }));
}
