"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mapDbError } from "./errors";
import { idSchema } from "./schema";
import type { SessionFormState } from "./actions";

/**
 * M5: thin wrappers over the existing link_route_to_session / unlink_route RPCs. Ownership, category rules, status rules and locking all live in
 * the database; nothing here writes routes.session_id directly or uses a service-role key.
 */
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return supabase;
}
function refresh(sessionId: string) {
  revalidatePath(`/sessions/${sessionId}`); revalidatePath("/sessions"); revalidatePath("/routes");
}

export async function linkRoute(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId"), routeId = str(fd, "routeId");
  if (!idSchema.safeParse(sessionId).success || !idSchema.safeParse(routeId).success) return { error: "sessions.err.notFound" };
  const { error } = await supabase.rpc("link_route_to_session", { p_route_id: routeId, p_session_id: sessionId });
  if (error) return { error: mapDbError(error) };
  refresh(sessionId);
  return { ok: true };
}

export async function unlinkRoute(_prev: SessionFormState, fd: FormData): Promise<SessionFormState> {
  const supabase = await requireUser();
  const sessionId = str(fd, "sessionId"), routeId = str(fd, "routeId");
  if (!idSchema.safeParse(sessionId).success || !idSchema.safeParse(routeId).success) return { error: "sessions.err.notFound" };
  const { error } = await supabase.rpc("unlink_route", { p_route_id: routeId });
  if (error) return { error: mapDbError(error) };
  refresh(sessionId);
  return { ok: true };
}
