import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { SectionHeader } from "@/components/ui";
import { OfflineLapSyncBanner } from "@/features/timing/OfflineLapSyncBanner";
import { PersonalLapHistory } from "@/features/timing/PersonalLapHistory";
import { listMyLaps } from "@/features/timing/queries";

// Owner-private lap history: never statically generated or cached (inherits /sessions/:path* no-store).
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function MyLapsPage() {
  const t = await getTranslations("timing");
  const { data: laps, failed } = await listMyLaps(null, 100);

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link
        href="/sessions"
        className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"
      >
        <ArrowLeft size={16} aria-hidden />
        {t("history.back")}
      </Link>

      <header className="space-y-2">
        <SectionHeader>{t("history.title")}</SectionHeader>
        <p className="font-mono text-xs text-ash">{t("provisionalNote")}</p>
        <div className="stripe" aria-hidden />
      </header>

      <OfflineLapSyncBanner />

      {failed ? (
        <div role="alert" className="border border-signal p-6 text-center">
          <p className="font-display text-2xl">{t("history.loadFailed")}</p>
          <Link
            href="/sessions/laps"
            className="mt-4 inline-flex min-h-11 items-center border border-signal px-4 text-signal"
          >
            {(await getTranslations("system"))("retry")}
          </Link>
        </div>
      ) : (
        <PersonalLapHistory laps={laps ?? []} />
      )}
    </div>
  );
}
