import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Gauge, Navigation as NavIcon } from "lucide-react";
import { EmptyState, SectionHeader, StatusPill } from "@/components/ui";
import { listMyDrives } from "@/features/telemetry/queries";
import {
  formatDriveDistance,
  formatDriveDuration,
  formatSpeedValue,
  formatSplitSeconds,
} from "@/features/telemetry/types";
import { formatInZone } from "@/lib/time/zones";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DrivesHistoryPage() {
  const t = await getTranslations("telemetry");
  const { drives, failed, signedOut } = await listMyDrives(50);
  if (signedOut) redirect("/login");

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader>{t("history.title")}</SectionHeader>
        <Link
          href="/navigate"
          className="rm-press rm-chamfer-sm inline-flex min-h-11 items-center gap-2 border border-acid bg-acid px-4 font-display text-lg tracking-wider text-obsidian"
        >
          <NavIcon size={16} aria-hidden />
          <span>{t("history.startNewDrive")}</span>
        </Link>
      </div>
      <div className="stripe" aria-hidden />
      <p className="text-xs text-ash">{t("history.intro")}</p>

      {failed ? (
        <div role="alert" className="border border-signal bg-graphite p-4 text-sm text-signal">
          {t("history.loadFailed")}
        </div>
      ) : drives.length === 0 ? (
        <EmptyState title={t("history.empty")} hint={t("history.emptyHint")} />
      ) : (
        <ul className="space-y-3" data-testid="drive-history-list">
          {drives.map((d) => (
            <li key={d.id}>
              <Link
                href={`/drives/${d.id}`}
                className="rm-card-press rm-hud-panel block space-y-2 border-l-4 border-l-acid p-4 hover:border-ash"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ash">
                    <Gauge size={13} className="text-acid" aria-hidden />
                    <span>{formatInZone(d.started_at, "WIB")}</span>
                  </span>
                  <StatusPill>{t(`status.${d.status}`)}</StatusPill>
                </div>
                <h2 className="truncate font-display text-2xl tracking-wide text-bone">{d.title}</h2>
                {d.vehicle_snapshot && (
                  <p className="font-mono text-xs text-acid">{d.vehicle_snapshot.label}</p>
                )}
                <dl className="grid grid-cols-2 gap-2 border-t border-line/70 pt-2 font-mono text-xs tabular-nums sm:grid-cols-4">
                  <div>
                    <dt className="text-[10px] uppercase text-ash">{t("metric.distance")}</dt>
                    <dd className="text-bone">{formatDriveDistance(d.distance_m)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-ash">{t("metric.duration")}</dt>
                    <dd className="text-bone">{formatDriveDuration(d.duration_ms)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-ash">{t("metric.topSpeed")}</dt>
                    <dd className="text-acid">{formatSpeedValue(d.top_speed_kmh)}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase text-ash">{t("metric.zeroToHundred")}</dt>
                    <dd className="text-signal">{formatSplitSeconds(d.zero_to_hundred_ms)}</dd>
                  </div>
                </dl>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
