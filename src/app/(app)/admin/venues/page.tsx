import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader, TechLabel } from "@/components/ui";
import { LifecycleBadge, VerificationStatusBadge } from "@/features/venues/badges";
import { DISCIPLINES, LIFECYCLES, VERIFICATIONS, isDiscipline, isLifecycle, isVerification } from "@/features/venues/model";
import { LIST_LIMIT, filterVenues, listVenues } from "@/features/venues/queries";
export const dynamic = "force-dynamic";
const input = "mt-1 min-h-11 w-full border border-line bg-graphite px-3 text-sm";
type SP = { q?: string; lifecycle?: string; verification?: string; discipline?: string; province?: string };
export default async function VenueCatalogue({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await getTranslations("admin.venues");
  const sp = await searchParams;
  const f = { q: sp.q?.slice(0, 100), lifecycle: isLifecycle(sp.lifecycle) ? sp.lifecycle : undefined, verification: isVerification(sp.verification) ? sp.verification : undefined,
    discipline: isDiscipline(sp.discipline) ? sp.discipline : undefined, province: sp.province?.slice(0, 80) };
  const { venues, failed, truncated } = await listVenues();
  const shown = filterVenues(venues, f);
  const provinces = [...new Set(venues.map((v) => v.province).filter((p): p is string => !!p))].sort();
  const filtered = !!(f.q || f.lifecycle || f.verification || f.discipline || f.province);
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>{t("title")}</SectionHeader>
        <Link href="/admin/venues/new" className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal">{t("new")}</Link>
      </div>
      <div className="stripe" aria-hidden />
      {failed ? (
        <div role="alert" className="border border-signal p-6 text-center"><p className="font-display text-2xl">{t("error")}</p><p className="mt-2 text-sm text-ash">{t("errorHint")}</p></div>
      ) : (
        <>
          <form method="get" className="grid gap-3 border border-line p-3 sm:grid-cols-2" role="search">
            <label className="sm:col-span-2"><TechLabel>{t("search")}</TechLabel><input name="q" defaultValue={f.q ?? ""} className={input} /></label>
            <label><TechLabel>{t("filterLifecycle")}</TechLabel><select name="lifecycle" defaultValue={f.lifecycle ?? ""} className={input}><option value="">{t("all")}</option>{LIFECYCLES.map((x) => <option key={x} value={x}>{t(`lifecycle.${x}`)}</option>)}</select></label>
            <label><TechLabel>{t("filterVerification")}</TechLabel><select name="verification" defaultValue={f.verification ?? ""} className={input}><option value="">{t("all")}</option>{VERIFICATIONS.map((x) => <option key={x} value={x}>{t(`verification.${x}`)}</option>)}</select></label>
            <label><TechLabel>{t("filterDiscipline")}</TechLabel><select name="discipline" defaultValue={f.discipline ?? ""} className={input}><option value="">{t("all")}</option>{DISCIPLINES.map((x) => <option key={x} value={x}>{t(`discipline.${x}`)}</option>)}</select></label>
            <label><TechLabel>{t("filterProvince")}</TechLabel><select name="province" defaultValue={f.province ?? ""} className={input}><option value="">{t("all")}</option>{provinces.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" className="min-h-11 border border-signal px-4 font-display text-lg text-signal">{t("searchAction")}</button>
              {filtered && <Link href="/admin/venues" className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("reset")}</Link>}
            </div>
          </form>
          <p className="font-mono text-[11px] text-ash">{t("count", { n: shown.length })}{truncated ? ` · ${t("truncated", { n: LIST_LIMIT })}` : ""}</p>
          {venues.length === 0 ? <EmptyState title={t("empty")} hint={t("emptyHint")} />
            : shown.length === 0 ? <EmptyState title={t("emptyFilter")} hint={t("emptyFilterHint")} />
            : (
              <ul className="space-y-2">
                {shown.map((v) => (
                  <li key={v.id}>
                    <Link href={`/admin/venues/${v.id}`} className="block space-y-2 border border-line p-3 hover:border-signal">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="break-words font-display text-2xl leading-none">{v.name}</span>
                        <span className="flex flex-wrap gap-1"><LifecycleBadge status={v.lifecycle_status} /><VerificationStatusBadge status={v.verification_status} /></span>
                      </div>
                      <p className="font-mono text-[11px] text-ash">{[v.city, v.province].filter(Boolean).join(", ") || t("unknown")}{v.disciplines.length ? ` · ${v.disciplines.map((d) => t(`discipline.${d}`)).join(", ")}` : ""}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
        </>
      )}
    </div>
  );
}
