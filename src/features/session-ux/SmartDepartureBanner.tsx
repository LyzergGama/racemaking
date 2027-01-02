"use client";

import { Clock, ExternalLink, Navigation, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import type { DepartureReminderEntry } from "./reminders";

function formatCountdownMinutes(startsAtIso: string, nowMs: number): number {
  const diffMin = Math.round((Date.parse(startsAtIso) - nowMs) / 60_000);
  return diffMin;
}

/**
 * Contextual, non-spammy Phase 9 departure prompt ("HEADING THERE NOW?") shown after a rider
 * picks "Later" on the Accepted screen and the session enters its departure window.
 */
export function SmartDepartureBanner({
  reminder,
  nowMs,
  onNavigate,
  onGoogleMaps,
  onSnooze,
  onDismiss,
}: {
  reminder: DepartureReminderEntry;
  nowMs: number;
  onNavigate: () => void;
  onGoogleMaps: () => void;
  onSnooze: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations("sessionUx.reminder");
  const visual = getSessionVisualIdentity(reminder.sessionKind, reminder.category);
  const diffMin = formatCountdownMinutes(reminder.startsAt, nowMs);
  const timingLabel =
    diffMin <= 0
      ? t("startingNow")
      : diffMin < 60
        ? t("startsInMinutes", { n: diffMin })
        : t("startsInHours", { n: Math.max(1, Math.round(diffMin / 60)) });

  return (
    <aside
      role="region"
      aria-label={t("ariaLabel")}
      data-testid="smart-departure-banner"
      className="rm-sheet-enter pointer-events-auto mx-auto w-full max-w-xl border border-line border-l-4 bg-obsidian/96 p-3 shadow-2xl backdrop-blur-md"
      style={{ borderLeftColor: visual.hex }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-lg leading-none tracking-[0.06em] text-acid">
              {t("headline")}
            </span>
            <span className="inline-flex items-center gap-1 border border-line bg-graphite px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-bone">
              <Clock size={10} aria-hidden />
              {timingLabel}
            </span>
          </div>
          <p className="mt-1 truncate text-sm font-medium text-bone">{reminder.title}</p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("dismiss")}
          data-testid="reminder-dismiss-btn"
          className="rm-press flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center border border-line bg-graphite text-ash hover:border-signal hover:text-bone"
        >
          <X size={14} aria-hidden />
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="reminder-navigate-btn"
          onClick={onNavigate}
          className="rm-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 border border-signal bg-signal px-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-obsidian hover:opacity-95"
        >
          <Navigation size={13} aria-hidden />
          <span>{t("ctaRacemaking")}</span>
        </button>

        {reminder.googleMapsUrl && (
          <a
            href={reminder.googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="reminder-gmaps-btn"
            onClick={onGoogleMaps}
            className="rm-press inline-flex min-h-9 items-center gap-1.5 border border-line bg-graphite px-2.5 font-mono text-[11px] uppercase tracking-wider text-bone hover:border-bone"
          >
            <ExternalLink size={12} aria-hidden />
            <span>{t("ctaGoogleMaps")}</span>
          </a>
        )}

        <button
          type="button"
          data-testid="reminder-snooze-btn"
          onClick={onSnooze}
          className="rm-press ml-auto inline-flex min-h-9 cursor-pointer items-center border border-line bg-obsidian px-2.5 font-mono text-[10px] uppercase tracking-widest text-ash hover:border-ash hover:text-bone"
        >
          {t("snooze")}
        </button>
      </div>
    </aside>
  );
}
