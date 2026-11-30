import { createBrowserClient } from "@supabase/ssr";
import { env } from "@/lib/env";
/** Browser client: for Realtime and RLS-guarded reads only (Phase 7+). */
export function createClient() {
  if (!env.supabaseUrl || !env.supabaseAnonKey) throw new Error("Supabase env missing");
  return createBrowserClient(env.supabaseUrl, env.supabaseAnonKey);
}
