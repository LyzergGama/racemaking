"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { rateLimiter } from "@/lib/rate-limit";
import { loginSchema, registerSchema, resetSchema, newPasswordSchema, profileSchema } from "@/lib/validation/auth";

export type FormState = { error?: string; ok?: boolean };
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const firstError = (e: { issues: { message: string }[] }) => ({ error: e.issues[0]?.message ?? "auth.generic" });
async function allowed() {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0] ?? "local";
  return (await rateLimiter.check("auth", ip)).allowed;
}

export async function register(_prev: FormState, fd: FormData): Promise<FormState> {
  const p = registerSchema.safeParse({ email: str(fd, "email"), password: str(fd, "password"), username: str(fd, "username") });
  if (!p.success) return firstError(p.error);
  if (!(await allowed())) return { error: "auth.rateLimited" };
  const supabase = await createClient();
  const { data: free } = await supabase.rpc("username_available", { name: p.data.username });
  if (!free) return { error: "auth.usernameTaken" };
  const { error } = await supabase.auth.signUp({
    email: p.data.email, password: p.data.password,
    options: { data: { username: p.data.username }, emailRedirectTo: `${env.siteUrl}/auth/callback` },
  });
  return error ? { error: "auth.generic" } : { ok: true };
}

export async function login(_prev: FormState, fd: FormData): Promise<FormState> {
  const p = loginSchema.safeParse({ email: str(fd, "email"), password: str(fd, "password") });
  if (!p.success) return firstError(p.error);
  if (!(await allowed())) return { error: "auth.rateLimited" };
  const { error } = await (await createClient()).auth.signInWithPassword(p.data);
  if (error) return { error: "auth.invalid" };
  redirect("/map");
}

export async function logout() {
  await (await createClient()).auth.signOut();
  redirect("/login");
}

export async function requestReset(_prev: FormState, fd: FormData): Promise<FormState> {
  const p = resetSchema.safeParse({ email: str(fd, "email") });
  if (!p.success) return firstError(p.error);
  if (!(await allowed())) return { error: "auth.rateLimited" };
  await (await createClient()).auth.resetPasswordForEmail(p.data.email, { redirectTo: `${env.siteUrl}/auth/callback?next=/update-password` });
  return { ok: true }; // same answer whether or not the email exists
}

export async function updatePassword(_prev: FormState, fd: FormData): Promise<FormState> {
  const p = newPasswordSchema.safeParse({ password: str(fd, "password") });
  if (!p.success) return firstError(p.error);
  const { error } = await (await createClient()).auth.updateUser({ password: p.data.password });
  if (error) return { error: "auth.generic" };
  redirect("/map");
}

export async function updateProfile(_prev: FormState, fd: FormData): Promise<FormState> {
  const p = profileSchema.safeParse({ username: str(fd, "username"), alias: str(fd, "alias"), region: str(fd, "region") });
  if (!p.success) return firstError(p.error);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await supabase.from("profiles").update({ username: p.data.username, alias: p.data.alias, region_code: p.data.region }).eq("id", user.id);
  if (error) return { error: error.code === "23505" ? "auth.usernameTaken" : "auth.generic" };
  return { ok: true };
}
