import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PhotoSlot } from "@/components/PhotoSlot";
import { EmptyState, PlaceholderTag, SectionHeader } from "@/components/ui";
import { LogoutButton, ProfileForm } from "@/features/auth/forms";
import { backendConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
export default async function ProfilePage() {
  const t = await getTranslations("profile"); const a = await getTranslations("alt"); const p = await getTranslations("placeholder");
  if (!backendConfigured) {
    return (<div className="mx-auto max-w-2xl p-4 md:p-8"><div className="mb-4 flex items-center gap-3"><SectionHeader>{t("title")}</SectionHeader><PlaceholderTag label={p("label")} /></div>
      <EmptyState title={t("empty")} hint={t("notConfigured")} /></div>);
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("username, alias, region_code, verification_level").eq("id", user.id).single();
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("title")}</SectionHeader>
      <PhotoSlot alt={a("profileCover")} className="h-40" />
      <div className="flex gap-3"><Link href="/profile/garage" className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("garage")}</Link><Link href="/routes" className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("routes")}</Link></div>
      {profile ? <ProfileForm profile={profile} /> : <EmptyState title={t("empty")} hint={t("notConfigured")} />}
      <LogoutButton />
    </div>
  );
}
