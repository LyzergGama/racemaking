"use client";
import { useTranslations } from "next-intl";
export default function Error({ reset }: { error: Error; reset: () => void }) {
  const t = useTranslations("system");
  return (<div className="grid h-dvh place-items-center text-center"><div><h1 className="font-display text-5xl">{t("error")}</h1><button onClick={reset} className="mt-4 min-h-11 border border-signal px-4 text-signal">{t("retry")}</button></div></div>);
}
