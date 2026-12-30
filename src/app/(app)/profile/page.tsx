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
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
        <div className="flex items-center gap-3">
          <SectionHeader>{t("title")}</SectionHeader>
          <PlaceholderTag label={p("label")} />
        </div>
        <div className="stripe" aria-hidden />
        <EmptyState title={t("empty")} hint={t("notConfigured")} />
      </div>
    );
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("username, alias, region_code, verification_level").eq("id", user.id).single();
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <SectionHeader>{t("title")}</SectionHeader>
      <div className="stripe" aria-hidden />
      <PhotoSlot alt={a("profileCover")} className="h-40" />
      <div className="flex flex-wrap gap-2.5">
        <Link href="/profile/garage" className="rm-press inline-flex min-h-11 items-center border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-widest text-bone hover:border-signal">
          {t("garage")}
        </Link>
        <Link href="/routes" className="rm-press inline-flex min-h-11 items-center border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-widest text-bone hover:border-signal">
          {t("routes")}
        </Link>
      </div>
      {profile ? <ProfileForm profile={profile} /> : <EmptyState title={t("empty")} hint={t("notConfigured")} />}
      <LogoutButton />
    </div>
  );
}
