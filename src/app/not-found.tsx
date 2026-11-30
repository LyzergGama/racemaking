import Link from "next/link";
import { getTranslations } from "next-intl/server";
export default async function NotFound() {
  const t = await getTranslations("system");
  return (<div className="grid h-dvh place-items-center text-center"><div><p className="font-mono text-ash">404</p><h1 className="font-display text-5xl">{t("notFound")}</h1><Link href="/map" className="mt-4 inline-block text-signal">{t("home")}</Link></div></div>);
}
