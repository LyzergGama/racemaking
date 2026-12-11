import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { DataRow, EmptyState, TechLabel } from "@/components/ui";
import { LifecycleBadge, VerificationStatusBadge } from "@/features/venues/badges";
import { getVenue } from "@/features/venues/queries";
import { GeoMap } from "@/features/venues/GeoPreview";
import { Blockers, GeoAuditList, GeoLifecycleActions, GeoLinksPanel, GeoVerificationPanel } from "@/features/venues/GeoPanels";
import { getGeometryAudit, getVenueGeometry } from "@/features/venues/geometry-queries";
import { getSessionAuthorization } from "@/features/venues/authorization-queries";
import { SessionAuthorizationPanel } from "@/features/venues/SessionAuthorizationPanel";
import { resolveMapProvider } from "@/lib/map/provider";
import { LifecycleActions, LinksPanel, VerificationPanel } from "@/features/venues/VenueActions";
import { formatInZone } from "@/lib/time/zones";
export const dynamic = "force-dynamic";
export default async function VenueDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("admin.venues");
  const [{ venue: v, failed }, geo, gaudit, sauth] = await Promise.all([getVenue(id), getVenueGeometry(id), getGeometryAudit(id), getSessionAuthorization(id)]);
  if (failed || geo.failed || gaudit.failed) throw new Error("venue load failed");
  if (!v) return <div className="mx-auto max-w-xl p-8"><EmptyState title={t("detail.notFound")} hint={t("detail.notFoundHint")} /><Link href="/admin/venues" className="mt-4 inline-block text-signal">{t("back")}</Link></div>;
  const unknown = t("unknown");
  const sources = v.links.filter((l) => l.kind === "verification_source").length;
  return (
    <article className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link href="/admin/venues" className="inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash"><ArrowLeft size={16} aria-hidden />{t("back")}</Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><LifecycleBadge status={v.lifecycle_status} /><VerificationStatusBadge status={v.verification_status} /></div>
        <h1 className="break-words font-display text-4xl leading-none tracking-wide md:text-5xl">{v.name}</h1>
        <div className="stripe" aria-hidden />
      </header>
      <section aria-label={t("detail.actions")} className="space-y-2">
        <LifecycleActions id={v.id} lifecycle={v.lifecycle_status} verification={v.verification_status} />
        {v.lifecycle_status === "archived" && <p role="note" className="text-xs text-ash">{t("detail.readOnly")}</p>}
      </section>
      <section><h2 className="font-display text-2xl">{t("detail.info")}</h2>
        <DataRow k={t("detail.type")} v={v.venue_type ? t(`type.${v.venue_type}`) : unknown} />
        <DataRow k={t("detail.country")} v={v.country ?? unknown} /><DataRow k={t("detail.province")} v={v.province ?? unknown} />
        <DataRow k={t("detail.city")} v={v.city ?? unknown} /><DataRow k={t("detail.address")} v={v.address ?? unknown} />
        <DataRow k={t("detail.disciplines")} v={v.disciplines.length ? v.disciplines.map((d) => t(`discipline.${d}`)).join(", ") : unknown} />
        <div className="mt-3 space-y-3">
          <div><TechLabel>{t("detail.altNames")}</TechLabel><p className="mt-1 break-words text-sm">{v.alternative_names.length ? v.alternative_names.join(" · ") : <span className="text-ash">{unknown}</span>}</p></div>
          <div><TechLabel>{t("detail.description")}</TechLabel><p className="mt-1 whitespace-pre-wrap break-words text-sm">{v.description ?? <span className="text-ash">{unknown}</span>}</p></div>
        </div>
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("detail.reference")}</h2>
        {v.reference_lat !== null && v.reference_lng !== null ? <DataRow k="LAT, LNG" v={`${v.reference_lat}, ${v.reference_lng}`} /> : <p className="text-sm text-ash">{t("detail.noReference")}</p>}
        <p role="note" className="border border-line p-3 text-xs text-ash">{t("detail.referenceNote")}</p>
        <p role="note" className="text-xs text-ash">{t("detail.futureNote")}</p>
      </section>
      <section className="space-y-3"><h2 className="font-display text-2xl">{t("geo.boundary.title")}</h2>
        <p role="note" className="border border-line p-3 text-xs text-ash">{t("geo.boundary.rule")}</p>
        {geo.boundary ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2"><LifecycleBadge status={geo.boundary.lifecycle_status} /><VerificationStatusBadge status={geo.boundary.verification_status} /></div>
            <GeoMap provider={resolveMapProvider()} data={{ boundary: geo.boundary.geometry, tracks: geo.tracks.map((k) => ({ id: k.id, name: k.name, layout: k.layout, gates: [k.start_finish_line, k.finish_line].filter((g): g is NonNullable<typeof g> => g !== null) })) }} />
            {geo.boundary.area_m2 !== null && <DataRow k={t("geo.boundary.area")} v={`${(geo.boundary.area_m2 / 1e6).toFixed(3)} km²`} />}
            {geo.boundary.notes && <p className="whitespace-pre-wrap break-words text-sm">{geo.boundary.notes}</p>}
            {(geo.boundary.lifecycle_status === "draft" || geo.boundary.lifecycle_status === "rejected") && <Link href={`/admin/venues/${v.id}/boundary`} className="inline-flex min-h-11 items-center border border-line px-4 font-display text-lg">{t("geo.boundary.edit")}</Link>}
            <GeoLifecycleActions subject="boundary" id={geo.boundary.id} venueId={v.id} lifecycle={geo.boundary.lifecycle_status} approvalBlockers={geo.boundary.approval_blockers} />
            <Blockers review={geo.boundary.review_blockers} approval={geo.boundary.approval_blockers} lifecycle={geo.boundary.lifecycle_status} />
            <GeoVerificationPanel subject="boundary" id={geo.boundary.id} venueId={v.id} lifecycle={geo.boundary.lifecycle_status} verification={geo.boundary.verification_status} sourceCount={geo.boundary.links.filter((l) => l.kind === "verification_source").length} />
            <GeoLinksPanel subject="boundary" id={geo.boundary.id} venueId={v.id} lifecycle={geo.boundary.lifecycle_status} links={geo.boundary.links} />
          </div>
        ) : (
          <div className="space-y-2"><p className="text-sm text-ash">{t("geo.boundary.none")}</p><p className="text-xs text-ash">{t("geo.boundary.noneHint")}</p>
            {v.lifecycle_status !== "archived" && <Link href={`/admin/venues/${v.id}/boundary`} className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg text-signal">{t("geo.boundary.add")}</Link>}</div>
        )}
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("geo.tracks.title")}</h2>
        {geo.tracks.length === 0 ? <div><p className="text-sm text-ash">{t("geo.tracks.none")}</p><p className="text-xs text-ash">{t("geo.tracks.noneHint")}</p></div> : (
          <ul className="space-y-2">{geo.tracks.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 border border-line p-3">
              <div className="min-w-0"><p className="break-words font-display text-xl">{k.name}</p><p className="font-mono text-[11px] text-ash">{t(`geo.kind.${k.layout_kind}`)} · {t(`geo.direction.${k.direction}`)}</p>
                <div className="mt-1 flex gap-2"><LifecycleBadge status={k.lifecycle_status} /><VerificationStatusBadge status={k.verification_status} /></div></div>
              <Link href={`/admin/venues/${v.id}/tracks/${k.id}`} className="inline-flex min-h-11 items-center border border-line px-4 font-display text-lg">{t("geo.tracks.open")}</Link>
            </li>))}</ul>)}
        {v.lifecycle_status !== "archived" && <Link href={`/admin/venues/${v.id}/tracks/new`} className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg text-signal">{t("geo.tracks.add")}</Link>}
      </section>
      <section aria-label={t("authorization.title")} className="space-y-2"><h2 className="font-display text-2xl">{t("authorization.title")}</h2>
        {sauth.failed || !sauth.data ? <p role="alert" className="border border-signal p-3 text-sm">{t("authorization.loadFailed")}</p> : <SessionAuthorizationPanel venueId={v.id} data={sauth.data} archived={v.lifecycle_status === "archived"} />}
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("geo.audit.title")}</h2><GeoAuditList entries={gaudit.entries} trackNames={Object.fromEntries(geo.tracks.map((k) => [k.id, k.name]))} /></section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("verify.title")}</h2>
        {v.verified_at && <p className="font-mono text-[11px] text-ash">{t("detail.verifiedAt")} {formatInZone(v.verified_at, "WIB")}</p>}
        <VerificationPanel id={v.id} lifecycle={v.lifecycle_status} verification={v.verification_status} sourceCount={sources} />
      </section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("links.title")}</h2><LinksPanel id={v.id} lifecycle={v.lifecycle_status} links={v.links} /></section>
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("audit.title")}</h2>
        {v.audit.length === 0 ? <p className="text-sm text-ash">{t("audit.none")}</p> : (
          <ol className="space-y-2">
            {v.audit.map((a) => (
              <li key={a.id} className="border border-line p-3 text-sm">
                <p className="font-mono text-[11px] uppercase tracking-widest text-ash">{formatInZone(a.created_at, "WIB")} · {a.actor ?? t("audit.system")}</p>
                <p className="mt-1">{t(`audit.action.${a.action}`)}
                  {a.from_lifecycle !== a.to_lifecycle && a.from_lifecycle && a.to_lifecycle ? ` · ${t(`lifecycle.${a.from_lifecycle}`)} → ${t(`lifecycle.${a.to_lifecycle}`)}` : ""}
                  {a.from_verification !== a.to_verification && a.from_verification && a.to_verification ? ` · ${t(`verification.${a.from_verification}`)} → ${t(`verification.${a.to_verification}`)}` : ""}</p>
                {a.note && <p className="mt-1 whitespace-pre-wrap break-words text-ash">{a.note}</p>}
                {Object.keys(a.changes).length > 0 && <p className="mt-1 break-words font-mono text-[11px] text-ash">{t("audit.fields")}: {Object.keys(a.changes).join(", ")}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="font-mono text-[11px] text-ash">{t("detail.created")} {formatInZone(v.created_at, "WIB")} · {t("detail.updated")} {formatInZone(v.updated_at, "WIB")}</p>
    </article>
  );
}
