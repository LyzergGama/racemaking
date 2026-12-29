import Link from "next/link";
import { useTranslations } from "next-intl";
import { EmptyState, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { formatInZone } from "@/lib/time/zones";
import { rejectionReasonKey } from "./errors";
import { formatLapMs, type PersonalLap } from "./types";

/**
 * Owner-only personal lap history view (ADR 0019 §8).
 * Displays both valid and server-rejected attempts with transparent rejection reasons,
 * scalar quality telemetry, and immutable venue/track snapshot details even if the session was deleted.
 */
export function PersonalLapHistory({
  laps,
  showSessionLinks = true,
}: {
  laps: PersonalLap[];
  showSessionLinks?: boolean;
}) {
  const t = useTranslations();

  if (laps.length === 0) {
    return <EmptyState title={t("timing.history.empty")} hint={t("timing.history.emptyHint")} />;
  }

  return (
    <ul className="space-y-3" data-testid="personal-lap-history">
      {laps.map((lap) => {
        const isValid = lap.validation_status === "valid";
        return (
          <li
            key={lap.lap_id}
            data-testid={`personal-lap-${lap.lap_id}`}
            className="space-y-2 border border-line bg-obsidian p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {isValid ? (
                    <StatusPill>{t("timing.hud.valid")}</StatusPill>
                  ) : (
                    <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
                      {t("timing.hud.rejected")}
                    </span>
                  )}
                  <VerificationBadge label={t("timing.provisionalBadge")} />
                  <TechLabel>{t("timing.history.lapTag", { n: lap.lap_number })}</TechLabel>
                </div>
                <p className="font-display text-2xl leading-tight tracking-wide text-bone">
                  {lap.venue_name} · {lap.track_name}
                </p>
                <p className="font-mono text-xs text-ash">
                  {formatInZone(lap.lap_ended_at, "WIB")}
                  {lap.vehicle_label ? ` · ${lap.vehicle_label}` : ""}
                </p>
              </div>
              <div className="text-right">
                <p className={`font-mono text-2xl font-semibold tabular-nums ${isValid ? "text-acid" : "text-ash line-through"}`}>
                  {formatLapMs(lap.server_lap_ms)}
                </p>
                <TechLabel className="text-[10px]">{lap.verification_tier}</TechLabel>
              </div>
            </div>

            <p className="font-mono text-[11px] text-ash">
              {t("timing.history.metrics", {
                fixes: lap.fix_count,
                acc: Math.round(lap.median_accuracy_m),
                corridor: Math.round(lap.corridor_pct),
                dist: Math.round(lap.measured_distance_m),
              })}
            </p>

            {!isValid && lap.rejection_reasons.length > 0 && (
              <ul role="list" className="space-y-1 border-l-2 border-signal pl-3 text-xs text-signal">
                {lap.rejection_reasons.map((reason) => (
                  <li key={reason}>{t(rejectionReasonKey(reason))}</li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[11px] text-ash">
              <span>{t("timing.results.snapshotId", { hash: lap.geometry_sha256.slice(0, 12) })}</span>
              {showSessionLinks &&
                (lap.session_id ? (
                  <Link
                    href={`/sessions/results/${lap.session_id}`}
                    className="inline-flex min-h-9 items-center text-signal underline"
                  >
                    {t("timing.history.viewSessionResults")}
                  </Link>
                ) : (
                  <span>{t("timing.history.deletedSession")}</span>
                ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
