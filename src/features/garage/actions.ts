"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { PhotoError, processVehiclePhoto } from "@/lib/images/process";
import { modSchema, vehicleSchema } from "@/lib/validation/vehicle";

export type FormState = { error?: string; ok?: boolean };
const BUCKET = "vehicle-photos";
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const FIELDS = ["kind", "make", "model", "year", "displacement_cc", "engine_config", "aspiration", "transmission", "drivetrain", "hp", "torque_nm", "weight_kg", "spec_source"];
const raw = (fd: FormData, kind?: string) => Object.fromEntries(FIELDS.map((k) => [k, k === "kind" && kind ? kind : str(fd, k)]));
const firstError = (e: { issues: { message: string }[] }) => ({ error: e.issues[0]?.message ?? "auth.generic" });

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}
/** A photo is mandatory on create. Returns the processed WebP or an error key. */
async function readPhoto(fd: FormData): Promise<{ buffer: Buffer } | { error: string } | null> {
  const file = fd.get("photo");
  if (!(file instanceof File) || file.size === 0) return null;
  try { return { buffer: (await processVehiclePhoto(Buffer.from(await file.arrayBuffer()))).buffer }; }
  catch (e) { return { error: e instanceof PhotoError ? e.key : "garage.photo.invalid" }; }
}

export async function createVehicle(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const p = vehicleSchema.safeParse(raw(fd));
  if (!p.success) return firstError(p.error);
  const photo = await readPhoto(fd);
  if (!photo) return { error: "garage.photo.required" };
  if ("error" in photo) return photo;
  const path = `${user.id}/${crypto.randomUUID()}.webp`;
  const up = await supabase.storage.from(BUCKET).upload(path, photo.buffer, { contentType: "image/webp", upsert: false });
  if (up.error) return { error: "garage.err.upload" };
  const { data, error } = await supabase.from("vehicles").insert({ ...p.data, cover_photo_path: path }).select("id").single();
  if (error || !data) {
    await supabase.storage.from(BUCKET).remove([path]); // no orphaned photo
    return { error: error?.code === "23514" ? "garage.err.limit" : "auth.generic" };
  }
  revalidatePath("/profile/garage");
  redirect(`/profile/garage/${data.id}`);
}

export async function updateVehicle(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  const { data: current } = await supabase.from("vehicles").select("kind, cover_photo_path").eq("id", id).eq("owner_id", user.id).maybeSingle();
  if (!current) return { error: "garage.err.notFound" };
  const p = vehicleSchema.safeParse(raw(fd, current.kind)); // kind cannot change
  if (!p.success) return firstError(p.error);
  const photo = await readPhoto(fd);
  if (photo && "error" in photo) return photo;
  let newPath: string | null = null;
  if (photo) {
    newPath = `${user.id}/${crypto.randomUUID()}.webp`;
    const up = await supabase.storage.from(BUCKET).upload(newPath, photo.buffer, { contentType: "image/webp", upsert: false });
    if (up.error) return { error: "garage.err.upload" };
  }
  const { kind, ...fields } = p.data;
  void kind;
  const { error } = await supabase.from("vehicles").update({ ...fields, ...(newPath ? { cover_photo_path: newPath } : {}) }).eq("id", id);
  if (error) {
    if (newPath) await supabase.storage.from(BUCKET).remove([newPath]);
    return { error: "auth.generic" };
  }
  if (newPath) await supabase.storage.from(BUCKET).remove([current.cover_photo_path]);
  revalidatePath("/profile/garage");
  redirect(`/profile/garage/${id}`);
}

export async function deleteVehicle(fd: FormData) {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  const { data: v } = await supabase.from("vehicles").select("cover_photo_path").eq("id", id).eq("owner_id", user.id).maybeSingle();
  if (v) {
    const { error } = await supabase.from("vehicles").delete().eq("id", id);
    if (!error) await supabase.storage.from(BUCKET).remove([v.cover_photo_path]);
  }
  revalidatePath("/profile/garage");
  redirect("/profile/garage");
}

export async function addModification(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const p = modSchema.safeParse({ category: str(fd, "category"), title: str(fd, "title"), details: str(fd, "details"), spec_source: str(fd, "spec_source") });
  if (!p.success) return firstError(p.error);
  const vehicleId = str(fd, "vehicle_id");
  const { error } = await supabase.from("vehicle_modifications").insert({ ...p.data, vehicle_id: vehicleId } as never);
  if (error) return { error: error.code === "23514" ? "garage.err.modLimit" : "auth.generic" };
  revalidatePath(`/profile/garage/${vehicleId}`);
  return { ok: true };
}

export async function deleteModification(fd: FormData) {
  const { supabase } = await requireUser();
  await supabase.from("vehicle_modifications").delete().eq("id", str(fd, "id"));
  revalidatePath(`/profile/garage/${str(fd, "vehicle_id")}`);
}

export async function setDefaultVehicle(_prev: FormState, fd: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const id = str(fd, "id");
  const { error } = await supabase.rpc("set_default_vehicle", { p_vehicle_id: id });
  if (error) return { error: error.code === "P0002" ? "garage.err.notFound" : "auth.generic" };
  revalidatePath("/profile/garage");
  revalidatePath(`/profile/garage/${id}`);
  return { ok: true };
}
