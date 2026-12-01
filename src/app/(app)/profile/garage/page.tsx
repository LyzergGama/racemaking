import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PhotoSlot } from "@/components/PhotoSlot";
import { EmptyState, SectionHeader, TechLabel } from "@/components/ui";
import { SpecSourceLabel } from "@/features/garage/SpecSourceLabel";
import { createClient } from "@/lib/supabase/server";
export default async function GaragePage() {
  const t = await getTranslations("garage");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: vehicles } = await supabase.from("vehicles").select("id, kind, make, model, year, spec_source, cover_photo_path").eq("owner_id", user.id).order("created_at", { ascending: false });
  const signed = vehicles?.length ? (await supabase.storage.from("vehicle-photos").createSignedUrls(vehicles.map((v) => v.cover_photo_path), 3600)).data ?? [] : [];
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>{t("title")}</SectionHeader>
        <Link href="/profile/garage/new" className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal">{t("add")}</Link>
      </div>
      {!vehicles?.length ? <EmptyState title={t("empty")} hint={t("emptyHint")} /> : (
        <ul>{vehicles.map((v) => (
          <li key={v.id}>
            <Link href={`/profile/garage/${v.id}`} className="flex gap-4 border-b border-line py-3">
              <PhotoSlot alt={t("photo.alt", { make: v.make, model: v.model, year: v.year })} src={url.get(v.cover_photo_path) ?? undefined} className="h-18 w-24 shrink-0" />
              <div className="space-y-1">
                <div className="font-display text-2xl">{v.make} {v.model}</div>
                <div className="flex items-center gap-2"><TechLabel>{t(`opt.${v.kind}`)} · {v.year}</TechLabel><SpecSourceLabel source={v.spec_source} /></div>
              </div>
            </Link>
          </li>))}
        </ul>)}
    </div>
  );
}
