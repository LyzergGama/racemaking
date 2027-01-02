import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, SectionHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { listNotifications } from "@/features/arrival/queries";
import { NearbySessionsTab } from "@/features/sessions/NearbySessionsTab";
import { PremiumEventsTab } from "@/features/sessions/PremiumEventsTab";
import { SessionCard } from "@/features/sessions/SessionCard";
import { listMySessions, LIST_LIMIT } from "@/features/sessions/queries";
import { FILTERS, filterOf, isFilter } from "@/features/sessions/lifecycle";

export const dynamic = "force-dynamic";
const pill =
  "rm-press inline-flex min-h-11 shrink-0 items-center border px-3 font-mono text-[11px] uppercase tracking-widest tabular-nums";
const tabCls =
  "rm-press inline-flex min-h-11 shrink-0 items-center border-b-2 px-4 font-display text-xl tracking-wide";

export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; tab?: string }>;
}) {
  const t = await getTranslations("sessions");
  const { status, tab } = await searchParams;
  const isNearby = tab === "nearby";
  const isPremium = tab === "premium";
  const unread = (await listNotifications()).data?.filter((x) => !x.read_at).length ?? 0;

  const myData = isNearby || isPremium ? null : await listMySessions();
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
          className="rm-press rm-chamfer-sm inline-flex min-h-11 items-center border border-signal bg-signal px-4 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
        >
          {t("new")}
        </Link>
      </div>
      <div className="no-scrollbar flex items-center gap-4 overflow-x-auto">
        <Link
          href="/sessions/requests"
          className="rm-press inline-flex min-h-11 shrink-0 items-center font-mono text-xs uppercase tracking-widest text-ash underline hover:text-bone"
        >
          {t("myRequests")}
        </Link>
        <Link
          href="/sessions/notifications"
          className="rm-press inline-flex min-h-11 shrink-0 items-center font-mono text-xs uppercase tracking-widest text-ash underline hover:text-bone"
        >
          {(await getTranslations("arrival.notifications"))("link", { n: unread })}
        </Link>
        <Link
          href="/sessions/laps"
          className="rm-press inline-flex min-h-11 shrink-0 items-center font-mono text-xs uppercase tracking-widest text-ash underline hover:text-bone"
        >
          {(await getTranslations("timing.history"))("link")}
        </Link>
        <Link
          href="/drives"
          className="rm-press inline-flex min-h-11 shrink-0 items-center font-mono text-xs uppercase tracking-widest text-acid underline hover:text-bone"
        >
          {(await getTranslations("telemetry.history"))("link")}
        </Link>
      </div>
      <div className="stripe" aria-hidden />

      <nav aria-label={t("tabsLabel")} className="no-scrollbar flex gap-2 overflow-x-auto border-b border-line">
        <Link
          href="/sessions"
          aria-current={!isNearby && !isPremium ? "page" : undefined}
          className={cn(
            tabCls,
            !isNearby && !isPremium ? "border-signal text-bone" : "border-transparent text-ash hover:text-bone",
          )}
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
        <Link
          href="/sessions?tab=premium"
          aria-current={isPremium ? "page" : undefined}
          className={cn(tabCls, isPremium ? "border-signal text-bone" : "border-transparent text-ash hover:text-bone")}
        >
          {t("tabPremium")}
        </Link>
      </nav>

      {isNearby ? (
        <NearbySessionsTab />
      ) : isPremium ? (
        <PremiumEventsTab />
      ) : myData?.failed ? (
        <div role="alert" className="border border-signal bg-graphite p-6 text-center">
          <p className="font-display text-2xl">{t("error")}</p>
          <p className="mt-2 text-sm text-ash">{t("errorHint")}</p>
          <Link
            href="/sessions"
            className="rm-press mt-4 inline-flex min-h-11 items-center border border-signal px-4 text-signal hover:bg-signal hover:text-obsidian"
          >
            {(await getTranslations("system"))("retry")}
          </Link>
        </div>
      ) : (
        <>
          <nav aria-label={t("filterLabel")} className="no-scrollbar flex flex-nowrap gap-2 overflow-x-auto sm:flex-wrap">
            {[null, ...FILTERS].map((f) => (
              <Link
                key={f ?? "all"}
                href={f ? `/sessions?status=${f}` : "/sessions"}
                aria-current={f === active ? "page" : undefined}
                className={cn(
                  pill,
                  f === active
                    ? "border-signal bg-graphite text-signal"
                    : "border-line bg-obsidian/40 text-ash hover:border-ash hover:text-bone",
                )}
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
