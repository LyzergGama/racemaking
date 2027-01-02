import Link from "next/link";
import { getTranslations } from "next-intl/server";
export default async function NotFound() {
  const t = await getTranslations("system");
  return (
    <div className="rm-grid-bg grid h-dvh place-items-center bg-obsidian p-6 text-center">
      <div className="rm-hud-panel rm-hud-brackets max-w-sm space-y-3 p-8">
        <p className="font-mono text-xs uppercase tracking-[0.24em] text-signal">ERR // 404</p>
        <h1 className="font-display text-5xl leading-none tracking-[0.06em]">{t("notFound")}</h1>
        <Link
          href="/map"
          className="rm-press rm-chamfer-sm mt-3 inline-flex min-h-11 items-center border border-signal bg-signal px-5 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-signal/90"
        >
          {t("home")}
        </Link>
      </div>
    </div>
  );
}
