"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { rateLimiter } from "@/lib/rate-limit";
import { parseWaypoints, roundWaypoints, routeInputSchema, routeMetaSchema, toLineString } from "@/lib/geo/route";
export type FormState = { error?: string; ok?: boolean };
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const firstError = (e: { issues: { message: string }[] }) => ({ error: e.issues[0]?.message ?? "auth.generic" });
async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}
export async function createRoute(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const raw = parseWaypoints(str(fd, "waypoints"));
  const waypoints = Array.isArray(raw) ? roundWaypoints(raw as number[][]) : [];
  const p = routeInputSchema.safeParse({ title: str(fd, "title"), description: str(fd, "description"), waypoints });
  if (!p.success) return firstError(p.error);
  if (!(await rateLimiter.check("route_create", user.id)).allowed) return { error: "auth.rateLimited" };
  const { data, error } = await supabase.rpc("create_route", { p_title: p.data.title, p_description: p.data.description, p_geometry: toLineString(p.data.waypoints), p_waypoints: p.data.waypoints });
  if (error || !data) return { error: error?.code === "23514" ? "routes.err.limit" : "auth.generic" };
  revalidatePath("/routes");
  redirect(`/routes/${data}`);
}
export async function updateRoute(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const p = routeMetaSchema.safeParse({ title: str(fd, "title"), description: str(fd, "description") });
  if (!p.success) return firstError(p.error);
  const id = str(fd, "id");
  const { error } = await supabase.from("routes").update(p.data).eq("id", id);
  if (error) return { error: "auth.generic" };
  revalidatePath(`/routes/${id}`); revalidatePath("/routes");
  return { ok: true };
}
export async function deleteRoute(fd: FormData) {
  const { supabase } = await requireUser();
  await supabase.from("routes").delete().eq("id", str(fd, "id"));
  revalidatePath("/routes");
  redirect("/routes");
}
