import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { EmptyState, SectionHeader } from "@/components/ui";
import { idSchema } from "@/features/sessions/schema";
import { CategoryChips, SessionStatusBadge } from "@/features/sessions/StatusBadge";
import type { SessionCategory, SessionStatus } from "@/features/sessions/lifecycle";
import { AnonymousResultsBoard } from "@/features/timing/AnonymousResultsBoard";
import { OfflineLapSyncBanner } from "@/features/timing/OfflineLapSyncBanner";
import { PersonalLapHistory } from "@/features/timing/PersonalLapHistory";
import { getSessionRaceResults, listMyLaps } from "@/features/timing/queries";
import { formatInZone } from "@/lib/time/zones";

// Results-only authenticated page: never statically generated or cached (inherits /sessions/:path* no-store).
// Contains ZERO private session fields (no meeting_point, no route, no organizer identity, no peer identities).
export const dynamic = "force-dynamic";
export const revalidate = 0;

const CATEGORIES = new Set<string>([
  "track_session",
  "drag_event",
  "meet_up",
  "convoy",
  "track_day",
  "community_event",
]);
const STATUSES = new Set<string>([
  "draft",
  "published",
  "open",
  "full",
  "in_progress",
  "completed",
  "cancelled",
  "expired",
]);

export default async function SessionResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const t = await getTranslations("timing");
  const [{ data: results, failed }, { data: myLaps }] = await Promise.all([
    getSessionRaceResults(id),
    listMyLaps(id, 50),
  ]);
  if (failed) throw new Error("session race results load failed");
  if (!results) {
    return (
      <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8">
        <EmptyState title={t("results.notFound")} hint={t("results.notFoundHint")} />
        <Link href="/sessions" className="inline-flex min-h-11 items-center text-signal underline">
          {t("results.back")}
        </Link>
      </div>
    );
  }

  const category = CATEGORIES.has(results.category) ? (results.category as SessionCategory) : null;
  const status: SessionStatus | null = STATUSES.has(results.session_status)
    ? (results.session_status as SessionStatus)
    : null;

  return (
    <article className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <Link
        href="/sessions"
        className="inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash"
      >
        <ArrowLeft size={16} aria-hidden />
        {t("results.back")}
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {category && <CategoryChips category={category} />}
          {status && <SessionStatusBadge status={status} />}
        </div>
        <SectionHeader>{results.venue_name}</SectionHeader>
        <p className="font-mono text-xs text-ash">
          {results.track_name} · {formatInZone(results.starts_at, "WIB")}
        </p>
        <div className="stripe" aria-hidden />
      </header>

      <OfflineLapSyncBanner sessionId={id} />
      <AnonymousResultsBoard data={results} />

      {myLaps && myLaps.length > 0 && (
        <section className="space-y-3" aria-label={t("results.myLapsTitle")}>
          <h2 className="font-display text-2xl tracking-wide">{t("results.myLapsTitle")}</h2>
          <PersonalLapHistory laps={myLaps} showSessionLinks={false} />
        </section>
      )}
    </article>
  );
}
