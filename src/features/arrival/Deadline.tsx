"use client";
import { useTranslations } from "next-intl";
import { formatClock, splitRemaining } from "@/features/directions/countdown";
import { useServerClock } from "@/features/directions/useServerClock";
import { formatInZone } from "@/lib/time/zones";

/** Arrival deadline countdown, anchored to DATABASE time. Reaching zero changes only the text: nothing is started or removed. */
export function Deadline({ deadline, serverNow }: { deadline: string; serverNow: string }) {
  const t = useTranslations("arrival");
  const now = useServerClock(Date.parse(serverNow));
  const left = Math.ceil((Date.parse(deadline) - now) / 1000);
  return (
    <div className="space-y-1">
      <p className="text-sm">{t("deadline", { time: formatInZone(deadline, "WIB") })}</p>
      {left > 0
        ? <p role="timer" aria-label={t("deadlineTimer")} className="font-display text-3xl leading-none">{formatClock(splitRemaining(left))}</p>
        : <p role="status" className="text-sm text-signal">{t("deadlinePassed")}</p>}
    </div>
  );
}
