import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader, TechLabel } from "@/components/ui";
import { formatKm } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
export default async function RoutesPage() {
  const t = await getTranslations("routes");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: routes } = await supabase.from("routes").select("id, title, distance_m, waypoints").eq("owner_id", user.id).order("created_at", { ascending: false });
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>{t("title")}</SectionHeader>
        <Link
          href="/routes/new"
          className="rm-press rm-chamfer-sm inline-flex min-h-11 items-center border border-signal bg-signal px-4 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
        >
          {t("add")}
        </Link>
      </div>
      <div className="stripe" aria-hidden />
      {!routes?.length ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <ul className="space-y-2.5">
          {routes.map((r) => (
            <li key={r.id}>
              <Link
                href={`/routes/${r.id}`}
                className="rm-card-press rm-hud-panel block border-l-4 border-l-acid p-3.5 hover:border-ash"
              >
                <div className="font-display text-2xl tracking-[0.05em] text-bone">{r.title}</div>
                <TechLabel>
                  {formatKm(r.distance_m)} · {t("points", { n: (r.waypoints as unknown[]).length })}
                </TechLabel>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
