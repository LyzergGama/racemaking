"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/features/sessions/schema";

export async function deleteDriveAction(fd: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const driveId = String(fd.get("driveId") ?? "");
  if (!idSchema.safeParse(driveId).success) redirect("/drives");
  await supabase.rpc("delete_my_drive", { p_drive_id: driveId });
  revalidatePath("/drives");
  redirect("/drives");
}
