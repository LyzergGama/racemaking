"use client";
import { useTranslations } from "next-intl";
export default function SessionsError({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations();
  return (
    <div role="alert" className="mx-auto max-w-xl p-8 text-center">
      <h1 className="font-display text-4xl">{t("sessions.error")}</h1><p className="mt-2 text-sm text-ash">{t("sessions.errorHint")}</p>
      <button onClick={reset} className="mt-4 min-h-11 border border-signal px-4 text-signal">{t("system.retry")}</button>
    </div>
  );
}
