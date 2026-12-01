import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { TechLabel } from "@/components/ui";
import { DeleteRouteButton, RouteMetaForm } from "@/features/routes/forms";
import { RouteView } from "@/features/routes/RouteView";
import { formatKm } from "@/lib/format";
import { resolveMapProvider } from "@/lib/map/provider";
import { createClient } from "@/lib/supabase/server";
type Route = { id: string; title: string; description: string | null; distance_m: number; waypoints: unknown[]; geometry: { coordinates: [number, number][] } };
export default async function RoutePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("routes");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data } = await supabase.rpc("get_route", { p_id: id });
  if (!data) notFound();
  const r = data as Route;
  const provider = resolveMapProvider();
  return (
    <div className="relative h-full min-h-[480px] bg-obsidian [--map-bottom-inset:16rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:22rem]">
      {provider && <RouteView provider={provider} coordinates={r.geometry.coordinates} />}
      <section className="absolute inset-x-0 bottom-0 z-10 max-h-[16rem] space-y-3 overflow-y-auto border-t border-line bg-graphite p-4 md:inset-y-0 md:left-auto md:max-h-none md:w-[22rem] md:border-l md:border-t-0">
        <Link href="/routes" className="text-sm text-ash underline">{t("back")}</Link>
        <h1 className="font-display text-2xl">{r.title}</h1>
        <TechLabel>{formatKm(r.distance_m)} · {t("points", { n: r.waypoints.length })}</TechLabel>
        {!provider && <p className="text-sm text-ash">{t("noMap")}</p>}
        <RouteMetaForm id={r.id} title={r.title} description={r.description} />
        <DeleteRouteButton id={r.id} />
      </section>
    </div>
  );
}
