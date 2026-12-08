import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { DataRow, EmptyState } from "@/components/ui";
import { LifecycleBadge, VerificationStatusBadge } from "@/features/venues/badges";
import { GeoMap } from "@/features/venues/GeoPreview";
import { Blockers, GeoAuditList, GeoLifecycleActions, GeoLinksPanel, GeoVerificationPanel, geometryEditable } from "@/features/venues/GeoPanels";
import { getGeometryAudit, getVenueGeometry } from "@/features/venues/geometry-queries";
import { formatKm } from "@/lib/format";
import { resolveMapProvider } from "@/lib/map/provider";
import { formatInZone } from "@/lib/time/zones";
export const dynamic = "force-dynamic";
export default async function TrackDetailPage({ params }: { params: Promise<{ id: string; trackId: string }> }) {
  const { id, trackId } = await params;
  const t = await getTranslations("admin.venues");
  const [geo, audit] = await Promise.all([getVenueGeometry(id), getGeometryAudit(id)]);
  if (geo.failed || audit.failed) throw new Error("geometry load failed");
  const k = geo.tracks.find((x) => x.id === trackId);
  if (!k) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("geo.tracks.notFound")} hint="" /><Link href={`/admin/venues/${id}`} className="mt-4 inline-block text-signal">{t("geo.tracks.back")}</Link></div>;
  const sources = k.links.filter((l) => l.kind === "verification_source").length;
  const gates = [k.start_finish_line, k.finish_line].filter((g): g is NonNullable<typeof g> => g !== null);
  return (
    <article className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link href={`/admin/venues/${id}`} className="inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash"><ArrowLeft size={16} aria-hidden />{t("geo.tracks.back")}</Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><LifecycleBadge status={k.lifecycle_status} /><VerificationStatusBadge status={k.verification_status} /></div>
        <h1 className="break-words font-display text-4xl leading-none md:text-5xl">{k.name}</h1><div className="stripe" aria-hidden />
      </header>
      <section className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {(k.lifecycle_status === "draft" || k.lifecycle_status === "rejected") && <Link href={`/admin/venues/${id}/tracks/${k.id}/edit`} className="inline-flex min-h-11 items-center border border-line px-4 font-display text-lg">{t("act.edit")}</Link>}
        </div>
        <GeoLifecycleActions subject="track" id={k.id} venueId={id} lifecycle={k.lifecycle_status} approvalBlockers={k.approval_blockers} />
        <Blockers review={k.review_blockers} approval={k.approval_blockers} lifecycle={k.lifecycle_status} />
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("geo.map.preview")}</h2>
        <GeoMap provider={resolveMapProvider()} data={{ boundary: geo.boundary?.geometry, tracks: [{ id: k.id, name: k.name, layout: k.layout, gates, active: true }] }} />
        <p role="note" className="text-xs text-ash">{t("geo.boundary.rule")}</p>
      </section>
      <section>
        <DataRow k={t("geo.tracks.kind")} v={t(`geo.kind.${k.layout_kind}`)} /><DataRow k={t("geo.tracks.direction")} v={t(`geo.direction.${k.direction}`)} />
        <DataRow k={t("geo.tracks.length")} v={k.layout_length_m !== null ? formatKm(k.layout_length_m) : t("unknown")} />
        <DataRow k={t("geo.tracks.discipline")} v={k.discipline ? t(`discipline.${k.discipline}`) : t("unknown")} />
        {k.description && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{k.description}</p>}
        {k.verified_at && <p className="mt-2 font-mono text-[11px] text-ash">{t("detail.verifiedAt")} {formatInZone(k.verified_at, "WIB")}</p>}
        <p role="note" className="mt-2 text-xs text-ash">{t("geo.tracks.futureNote")}</p>
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("verify.title")}</h2><GeoVerificationPanel subject="track" id={k.id} venueId={id} lifecycle={k.lifecycle_status} verification={k.verification_status} sourceCount={sources} /></section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("links.title")}</h2><GeoLinksPanel subject="track" id={k.id} venueId={id} lifecycle={k.lifecycle_status} links={k.links} /></section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("geo.audit.title")}</h2><GeoAuditList entries={audit.entries.filter((a) => a.track_configuration_id === k.id)} trackNames={{ [k.id]: k.name }} /></section>
    </article>
  );
}
