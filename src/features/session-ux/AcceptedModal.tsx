"use client";

import { useEffect } from "react";
import { CheckCircle2, Clock, ExternalLink, Navigation, Radio } from "lucide-react";
import { useTranslations } from "next-intl";
import { CategoryChips } from "@/features/sessions/StatusBadge";
import type { SessionCategory, SessionKind } from "@/features/sessions/lifecycle";
import { getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import { formatInZone } from "@/lib/time/zones";

export type AcceptedSessionPayload = {
  notificationId: string | null;
  sessionId: string;
  title: string;
  sessionKind: SessionKind | null;
  category: SessionCategory;
  startsAt: string;
  endsAt: string;
  googleMapsUrl: string | null;
  venueName: string | null;
};

/**
 * Prominent Phase 9 "YOU'RE ACCEPTED!" full-focus modal shown when an organizer approves a rider.
 * Offers three clear actions:
 *   1. RaceMAKING Navigation (retains live participant visibility on /navigate?session=<id>)
 *   2. Google Maps (opens external directions directly to authorized destination)
 *   3. Later (closes modal & registers Smart Departure Reminder)
 */
export function AcceptedModal({
  payload,
  onNavigate,
  onGoogleMaps,
  onLater,
}: {
  payload: AcceptedSessionPayload;
  onNavigate: () => void;
  onGoogleMaps: () => void;
  onLater: () => void;
}) {
  const t = useTranslations("sessionUx.accepted");
  const visual = getSessionVisualIdentity(payload.sessionKind, payload.category);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onLater();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onLater]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="accepted-modal-heading"
      data-testid="accepted-celebration-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/88 p-4 backdrop-blur-md"
    >
      <div
        className="rm-sheet-enter rm-hud-panel rm-hud-brackets w-full max-w-md border-2 border-acid bg-obsidian p-5 shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
      >
        <div className="h-1 w-full bg-acid" aria-hidden />

        <div className="mt-4 flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-acid bg-acid/15 text-acid">
            <CheckCircle2 size={22} strokeWidth={2.25} aria-hidden />
          </span>
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-acid">
              {t("eyebrow")}
            </p>
            <h2
              id="accepted-modal-heading"
              className="font-display text-4xl leading-none tracking-[0.04em] text-bone"
            >
              {t("headline")}
            </h2>
          </div>
        </div>

        <div
          className="mt-4 space-y-2 border border-line border-l-4 bg-graphite/90 p-3.5"
          style={{ borderLeftColor: visual.hex }}
        >
          <CategoryChips category={payload.category} sessionKind={payload.sessionKind} />
          <p className="font-display text-2xl leading-tight tracking-wide text-bone">
            {payload.title}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ash">
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden />
              {formatInZone(payload.startsAt, "WIB")}
            </span>
            {payload.venueName && <span>· {payload.venueName}</span>}
          </div>
          <p className="flex items-center gap-1.5 font-mono text-[11px] text-acid">
            <Radio size={12} aria-hidden />
            <span>{t("liveTrackingReady")}</span>
          </p>
        </div>

        <p className="mt-3 text-xs text-ash">{t("subtitle")}</p>

        <div className="mt-4 space-y-2">
          <button
            type="button"
            data-testid="accepted-navigate-racemaking"
            onClick={onNavigate}
            className="rm-press rm-glow-signal flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 border border-signal bg-signal px-4 font-display text-xl tracking-[0.06em] text-obsidian hover:opacity-95"
          >
            <Navigation size={18} aria-hidden />
            <span>{t("ctaRacemaking")}</span>
          </button>

          {payload.googleMapsUrl ? (
            <a
              href={payload.googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="accepted-navigate-gmaps"
              onClick={onGoogleMaps}
              className="rm-press flex min-h-11 w-full items-center justify-center gap-2 border border-line bg-graphite px-4 font-mono text-xs font-semibold uppercase tracking-widest text-bone hover:border-bone"
            >
              <ExternalLink size={15} aria-hidden />
              <span>{t("ctaGoogleMaps")}</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              data-testid="accepted-navigate-gmaps-disabled"
              className="flex min-h-11 w-full cursor-not-allowed items-center justify-center gap-2 border border-line/60 bg-graphite/40 px-4 font-mono text-xs uppercase tracking-widest text-ash opacity-60"
            >
              <ExternalLink size={15} aria-hidden />
              <span>{t("ctaGoogleMapsUnavailable")}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="accepted-later-btn"
            onClick={onLater}
            className="rm-press flex min-h-11 w-full cursor-pointer items-center justify-center border border-transparent px-4 font-mono text-xs uppercase tracking-widest text-ash hover:border-line hover:text-bone"
          >
            {t("ctaLater")}
          </button>
        </div>
      </div>
    </div>
  );
}
