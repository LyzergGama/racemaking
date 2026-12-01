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
        <Link href="/routes/new" className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal">{t("add")}</Link>
      </div>
      {!routes?.length ? <EmptyState title={t("empty")} hint={t("emptyHint")} /> : (
        <ul>{routes.map((r) => (
          <li key={r.id}><Link href={`/routes/${r.id}`} className="block border-b border-line py-3">
            <div className="font-display text-2xl">{r.title}</div>
            <TechLabel>{formatKm(r.distance_m)} · {t("points", { n: (r.waypoints as unknown[]).length })}</TechLabel>
          </Link></li>))}
        </ul>)}
    </div>
  );
}
