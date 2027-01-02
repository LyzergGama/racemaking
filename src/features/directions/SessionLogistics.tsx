"use client";
import Link from "next/link";
import { ExternalLink, Navigation } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataRow, TechLabel } from "@/components/ui";
import { RouteView } from "@/features/routes/RouteView";
import type { SessionStatus } from "@/features/sessions/lifecycle";
import { formatKm } from "@/lib/format";
import type { MapProviderConfig } from "@/lib/map/provider";
import { countdownApplies, directionsVisible, DIRECTIONS_STATUSES, hasEnded } from "./access";
import { countdownState, formatClock, splitRemaining } from "./countdown";
import { googleDirectionsUrl, racemakingNavigateHref, type DestinationSource } from "./directionsUrl";
import { useServerClock } from "./useServerClock";

export type LogisticsDestination = { lat: number; lng: number; source: DestinationSource };
export type LogisticsRoute = { title: string; distanceM: number; coordinates: [number, number][] };

function Countdown({ startsAt, endsAt, now }: { startsAt: string; endsAt: string; now: number }) {
  const t = useTranslations("directions.countdown");
  const state = countdownState(startsAt, endsAt, now);
  if (state.kind === "hidden") return null; // invalid schedule: no countdown, nothing else is affected
  const r = state.kind === "upcoming" ? splitRemaining(state.remainingSeconds) : null;
  return (
    <section aria-label={t("title")} className="rm-hud-panel rm-hud-brackets space-y-1 p-3.5">
      <TechLabel>{t("title")}</TechLabel>
      {r && (
        <p role="timer" aria-label={t("title")} className="font-display text-4xl leading-none tracking-[0.06em] text-acid tabular-nums">
          {r.days > 0 ? `${t("days", { n: r.days })} ` : ""}
          {formatClock(r)}
        </p>
      )}
      {state.kind === "started" && <p className="font-mono text-xs uppercase tracking-wider text-acid">{t("started")}</p>}
      {state.kind === "ended" && <p className="font-mono text-xs text-ash">{t("ended")}</p>}
    </section>
  );
}

/**
 * Countdown, built-in RaceMAKING navigation link, Google Maps directions fallback and the authorized route for ONE session.
 * It only displays what the server already obtained from the existing private RPCs; it holds no way to fetch anything itself,
 * never reads the device position, and never places precise coordinates in the internal /navigate URL.
 * The private parts disappear from the page as soon as the server-based clock reaches ends_at, even if the tab stays open.
 */
export function SessionLogistics({ sessionId, status, startsAt, endsAt, serverNow, destination, hasRoute, route, provider }: {
  sessionId: string; status: SessionStatus; startsAt: string; endsAt: string; serverNow: number;
  destination: LogisticsDestination | null; hasRoute: boolean; route: LogisticsRoute | null; provider: MapProviderConfig | null;
}) {
  const t = useTranslations("directions");
  const now = useServerClock(serverNow);
  const live = directionsVisible(status, endsAt, now);
  const endedHidden = DIRECTIONS_STATUSES.includes(status) && hasEnded(endsAt, now);
  const url = live && destination ? googleDirectionsUrl({ lat: destination.lat, lng: destination.lng }) : null;
  const navHref = live && destination ? racemakingNavigateHref(sessionId) : null;
  return (
    <>
      {countdownApplies(status) && <Countdown startsAt={startsAt} endsAt={endsAt} now={now} />}
      {status === "published" && <p role="note" className="text-xs text-ash">{t("notYet")}</p>}
      {live && (
        <section aria-label={t("title")} className="rm-hud-panel space-y-2.5 p-4">
          <h2 className="font-display text-2xl tracking-[0.05em]">{t("title")}</h2>
          {url && destination ? (
            <>
              <p className="text-sm text-ash">{t(destination.source === "meeting_point" ? "sourceMeetingPoint" : "sourceVenue")}</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                {navHref && (
                  <Link
                    href={navHref}
                    className="rm-press rm-chamfer-sm inline-flex min-h-11 items-center justify-center gap-2 border border-signal bg-signal px-5 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
                  >
                    <Navigation size={18} aria-hidden />
                    <span>{t("navigateWithRacemaking")}</span>
                  </Link>
                )}
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rm-press inline-flex min-h-11 items-center justify-center gap-2 border border-line bg-obsidian/80 px-4 font-display text-lg tracking-wide text-bone hover:border-signal"
                >
                  <ExternalLink size={16} aria-hidden />
                  <span>{t("open")}</span>
                  <span className="sr-only"> {t("newTab")}</span>
                </a>
              </div>
              <p role="note" className="text-xs text-ash">{t("privacy")}</p>
            </>
          ) : <p role="note" className="border border-line p-3 text-sm text-ash">{t("noDestination")}</p>}
        </section>
      )}
      {live && hasRoute && (
        <section className="space-y-2"><h2 className="font-display text-2xl">{t("route.title")}</h2>
          {route ? (
            <>
              <DataRow k={route.title} v={formatKm(route.distanceM)} />
              {provider ? <div role="region" aria-label={t("route.map")} className="relative h-72 border border-line bg-obsidian md:h-96"><RouteView provider={provider} coordinates={route.coordinates} /></div> : <p className="text-sm text-ash">{t("route.noMap")}</p>}
            </>
          ) : <p role="alert" className="border border-signal p-3 text-sm">{t("route.failed")}</p>}
        </section>
      )}
      {endedHidden && <p role="note" className="border border-line p-3 text-sm text-ash">{t("hiddenEnded")}</p>}
    </>
  );
}
