import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { env } from "@/lib/env";
export async function createClient() {
  if (!env.supabaseUrl || !env.supabaseAnonKey) throw new Error("Supabase env missing: copy .env.example to .env.local");
  const store = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(list) {
        try { list.forEach(({ name, value, options }) => store.set(name, value, options)); } catch { /* called from a Server Component; proxy refreshes sessions */ }
      },
    },
  });
}
