import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SectionHeader } from "@/components/ui";
import { VehicleForm } from "@/features/garage/forms";
import { createClient } from "@/lib/supabase/server";
export default async function EditVehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("garage");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: v } = await supabase.from("vehicles").select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
  if (!v) notFound();
  return <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8"><SectionHeader>{t("edit")}</SectionHeader><VehicleForm vehicle={v} /></div>;
}
