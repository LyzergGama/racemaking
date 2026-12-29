import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { listNotifications } from "@/features/arrival/queries";
import { NearbySessionsTab } from "@/features/sessions/NearbySessionsTab";
import { SessionCard } from "@/features/sessions/SessionCard";
import { listMySessions, LIST_LIMIT } from "@/features/sessions/queries";
import { FILTERS, filterOf, isFilter } from "@/features/sessions/lifecycle";

export const dynamic = "force-dynamic";
const pill = "inline-flex min-h-11 items-center border px-3 font-mono text-[11px] uppercase tracking-widest";
const tabCls = "inline-flex min-h-11 items-center border-b-2 px-4 font-display text-xl tracking-wide";

export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; tab?: string }>;
}) {
  const t = await getTranslations("sessions");
  const { status, tab } = await searchParams;
  const isNearby = tab === "nearby";
  const unread = (await listNotifications()).data?.filter((x) => !x.read_at).length ?? 0;

  const myData = isNearby ? null : await listMySessions();
  const active = isFilter(status) ? status : null;
  const sessions = myData?.sessions ?? [];
  const shown = active ? sessions.filter((s) => filterOf(s.status) === active) : sessions;
  const n = (f: (typeof FILTERS)[number] | null) =>
    f ? sessions.filter((s) => filterOf(s.status) === f).length : sessions.length;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>{t("title")}</SectionHeader>
        <Link
          href="/create"
          className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal"
        >
          {t("new")}
        </Link>
      </div>
      <div>
        <Link
          href="/sessions/requests"
          className="inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-widest text-ash underline"
        >
          {t("myRequests")}
        </Link>
        <Link
          href="/sessions/notifications"
          className="ml-4 inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-widest text-ash underline"
        >
          {(await getTranslations("arrival.notifications"))("link", { n: unread })}
        </Link>
        <Link
          href="/sessions/laps"
          className="ml-4 inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-widest text-ash underline"
        >
          {(await getTranslations("timing.history"))("link")}
        </Link>
      </div>
      <div className="stripe" aria-hidden />

      <nav aria-label={t("tabsLabel")} className="flex gap-2 border-b border-line">
        <Link
          href="/sessions"
          aria-current={!isNearby ? "page" : undefined}
          className={cn(tabCls, !isNearby ? "border-signal text-bone" : "border-transparent text-ash hover:text-bone")}
        >
          {t("tabMine")}
        </Link>
        <Link
          href="/sessions?tab=nearby"
          aria-current={isNearby ? "page" : undefined}
          className={cn(tabCls, isNearby ? "border-signal text-bone" : "border-transparent text-ash hover:text-bone")}
        >
          {t("tabNearby")}
        </Link>
      </nav>

      {isNearby ? (
        <NearbySessionsTab />
      ) : myData?.failed ? (
        <div role="alert" className="border border-signal p-6 text-center">
          <p className="font-display text-2xl">{t("error")}</p>
          <p className="mt-2 text-sm text-ash">{t("errorHint")}</p>
          <Link
            href="/sessions"
            className="mt-4 inline-flex min-h-11 items-center border border-signal px-4 text-signal"
          >
            {(await getTranslations("system"))("retry")}
          </Link>
        </div>
      ) : (
        <>
          <nav aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
            {[null, ...FILTERS].map((f) => (
              <Link
                key={f ?? "all"}
                href={f ? `/sessions?status=${f}` : "/sessions"}
                aria-current={f === active ? "page" : undefined}
                className={cn(pill, f === active ? "border-signal text-signal" : "border-line text-ash")}
              >
                {t(`filter.${f ?? "all"}`)} · {n(f)}
              </Link>
            ))}
          </nav>
          {sessions.length === 0 ? (
            <EmptyState title={t("empty")} hint={t("emptyHint")} />
          ) : shown.length === 0 ? (
            <EmptyState title={t("emptyFilter")} hint={t("emptyFilterHint")} />
          ) : (
            <ul className="space-y-3">
              {shown.map((s) => (
                <SessionCard key={s.id} s={s} />
              ))}
            </ul>
          )}
          <p className="font-mono text-[11px] text-ash">
            {t("listTz")}
            {myData?.truncated ? ` ${t("truncated", { n: LIST_LIMIT })}` : ""}
          </p>
        </>
      )}
    </div>
  );
}
