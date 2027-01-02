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
  const { data: vehicles } = await supabase
    .from("vehicles")
    .select("id, kind, make, model, year, spec_source, cover_photo_path, is_default")
    .eq("owner_id", user.id)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: false });
  const signed = vehicles?.length ? (await supabase.storage.from("vehicle-photos").createSignedUrls(vehicles.map((v) => v.cover_photo_path), 3600)).data ?? [] : [];
  const url = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>{t("title")}</SectionHeader>
        <Link
          href="/profile/garage/new"
          className="rm-press rm-chamfer-sm inline-flex min-h-11 items-center border border-signal bg-signal px-4 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
        >
          {t("add")}
        </Link>
      </div>
      <div className="stripe" aria-hidden />
      {!vehicles?.length ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <ul className="space-y-2.5">
          {vehicles.map((v) => (
            <li key={v.id}>
              <Link
                href={`/profile/garage/${v.id}`}
                className="rm-card-press rm-hud-panel flex gap-4 border-l-4 border-l-signal p-3 hover:border-ash"
              >
                <PhotoSlot
                  alt={t("photo.alt", { make: v.make, model: v.model, year: v.year })}
                  src={url.get(v.cover_photo_path) ?? undefined}
                  className="h-18 w-24 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-display text-2xl tracking-[0.05em] text-bone">
                      {v.make} {v.model}
                    </span>
                    {v.is_default && (
                      <span className="border border-acid bg-acid/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-acid">
                        {t("defaultBadge")}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <TechLabel>
                      {t(`opt.${v.kind}`)} · {v.year}
                    </TechLabel>
                    <SpecSourceLabel source={v.spec_source} />
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
