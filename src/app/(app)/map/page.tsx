import { useTranslations } from "next-intl";
import { Search, SlidersHorizontal } from "lucide-react";
import { PlaceholderTag, TechLabel } from "@/components/ui";
export default function MapPage() {
  const t = useTranslations();
  return (
    <div className="relative h-full min-h-[480px] bg-obsidian"
      style={{ backgroundImage: "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)", backgroundSize: "48px 48px" }}>
      <div className="absolute inset-x-3 top-3 flex gap-2 md:right-auto md:w-96">
        <div className="flex min-h-11 flex-1 items-center gap-2 border border-line bg-graphite px-3 text-ash"><Search size={16} aria-hidden /><span className="text-sm">{t("map.search")}</span></div>
        <div className="flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-ash"><SlidersHorizontal size={16} aria-hidden /><span className="text-sm">{t("map.filter")}</span></div>
      </div>
      <div className="absolute left-3 top-20 flex items-center gap-2"><PlaceholderTag label={t("placeholder.label")} /><TechLabel>{t("map.surface")}</TechLabel></div>
      <section aria-label={t("map.sheet")} className="absolute inset-x-0 bottom-0 border-t border-line bg-graphite p-4 md:inset-y-0 md:left-auto md:right-0 md:w-80 md:border-l md:border-t-0">
        <h2 className="font-display text-2xl">{t("map.sheet")}</h2>
        <p className="mt-2 text-sm text-ash">{t("map.sheetEmpty")}</p>
      </section>
    </div>
  );
}
