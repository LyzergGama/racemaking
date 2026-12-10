import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";
import { toSessionAuthorization, type SessionAuthorization } from "./authorization";

/** Admin-only read model (the RPC re-checks the role). `failed` is a load failure; an unauthorized venue is `data.authorization === null`. */
export async function getSessionAuthorization(venueId: string): Promise<{ data: SessionAuthorization | null; failed: boolean }> {
  if (!idSchema.safeParse(venueId).success) return { data: null, failed: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_get_session_authorization", { p_venue_id: venueId });
  const parsed = error ? null : toSessionAuthorization(data);
  return { data: parsed, failed: parsed === null };
}
