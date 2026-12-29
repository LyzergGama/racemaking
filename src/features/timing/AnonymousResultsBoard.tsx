import Link from "next/link";
import { useTranslations } from "next-intl";
import { EmptyState, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { formatLapMs, type SessionRaceResults } from "./types";

/**
 * Anonymous shared GROUP session results board (ADR 0019 §7 / ADR 0014 A7).
 * Strictly displays ONLY rank, is_me badge, generic vehicle_kind, best_lap_ms, valid_lap_count,
 * and web_unverified badge. Zero peer usernames, aliases, UUIDs, avatars, or vehicle labels.
 */
export function AnonymousResultsBoard({
  data,
  showFullPageLink = false,
}: {
  data: SessionRaceResults;
  showFullPageLink?: boolean;
}) {
  const t = useTranslations("timing");
  const d = useTranslations("discovery");

  return (
    <section aria-label={t("results.title")} className="space-y-4 border border-line bg-graphite/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="font-display text-3xl leading-none tracking-wide">{t("results.title")}</h2>
          <p className="font-mono text-xs text-ash">
            {data.venue_name} · {data.track_name}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VerificationBadge label={t("provisionalBadge")} />
          {showFullPageLink && (
            <Link
              href={`/sessions/results/${data.session_id}`}
              className="inline-flex min-h-11 items-center border border-line px-3 font-mono text-xs uppercase tracking-widest text-bone hover:border-signal"
            >
              {t("results.openLink")}
            </Link>
          )}
        </div>
      </div>

      <p role="note" className="border-l-2 border-signal pl-3 text-xs text-ash">
        {t("results.anonymousNote")}
      </p>

      {data.results.length === 0 ? (
        <EmptyState title={t("results.empty")} hint={t("results.emptyHint")} />
      ) : (
        <ol className="divide-y divide-line border border-line bg-obsidian">
          {data.results.map((row) => (
            <li
              key={row.rank}
              data-testid={`result-row-${row.rank}`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex h-9 w-9 items-center justify-center border border-line font-display text-xl text-bone">
                  #{row.rank}
                </span>
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-xl tracking-wide text-bone">
                      {t("results.competitor", { rank: row.rank })}
                    </span>
                    {row.is_me && <StatusPill>{t("results.you")}</StatusPill>}
                  </div>
                  <p className="font-mono text-xs text-ash">
                    {row.vehicle_kind ? d(`vehicle.${row.vehicle_kind}`) : t("results.vehicleAny")} ·{" "}
                    {t("results.lapsCount", { n: row.valid_lap_count })}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="font-mono text-xl font-semibold tabular-nums text-acid">
                  {formatLapMs(row.best_lap_ms)}
                </p>
                <TechLabel className="text-[10px]">{row.verification_tier}</TechLabel>
              </div>
            </li>
          ))}
        </ol>
      )}

      <p className="font-mono text-[11px] text-ash">
        {t("provisionalNote")} · {t("results.snapshotId", { hash: data.geometry_sha256.slice(0, 12) })}
      </p>
    </section>
  );
}
