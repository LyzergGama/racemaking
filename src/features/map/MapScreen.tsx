"use client";
import dynamic from "next/dynamic";
import { Search, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { PlaceholderTag, TechLabel } from "@/components/ui";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { Map as MapLibreMap } from "maplibre-gl";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
// Sample points exist only outside production builds; the branch is removed at build time.
const SHOW_SAMPLES = process.env.NODE_ENV !== "production";
const grid = { backgroundImage: "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)", backgroundSize: "48px 48px" };

export function MapScreen({ provider }: { provider: MapProviderConfig | null }) {
  const t = useTranslations();
  const onReady = (map: MapLibreMap) => {
    if (!SHOW_SAMPLES) return;
    let off: (() => void) | undefined; let gone = false;
    import("./dev-samples-layer").then((m) => { if (!gone) off = m.attachDevSamples(map); });
    return () => { gone = true; off?.(); };
  };
  return (
    <div className="relative h-full min-h-[480px] bg-obsidian [--map-bottom-inset:8rem] md:[--map-bottom-inset:0px] md:[--map-right-inset:20rem]" style={provider ? undefined : grid}>
      {provider ? <MapCanvas provider={provider} onReady={onReady} /> : null}
      <div className="absolute inset-x-3 top-3 z-10 flex gap-2 md:right-auto md:w-96">
        <div className="flex min-h-11 flex-1 items-center gap-2 border border-line bg-graphite px-3 text-ash"><Search size={16} aria-hidden /><span className="text-sm">{t("map.search")}</span></div>
        <div className="flex min-h-11 items-center gap-2 border border-line bg-graphite px-3 text-ash"><SlidersHorizontal size={16} aria-hidden /><span className="text-sm">{t("map.filter")}</span></div>
      </div>
      <div className="absolute left-3 top-[4.5rem] z-10 flex flex-wrap items-center gap-2">
        {!provider && <><PlaceholderTag label={t("placeholder.label")} /><TechLabel>{t("map.notConfigured")}</TechLabel></>}
        {provider && SHOW_SAMPLES && <PlaceholderTag label={t("map.devSamples")} />}
      </div>
      <section aria-label={t("map.sheet")} className="absolute inset-x-0 bottom-0 z-10 h-32 border-t border-line bg-graphite p-4 md:inset-y-0 md:left-auto md:h-auto md:w-80 md:border-l md:border-t-0">
        <h2 className="font-display text-2xl">{t("map.sheet")}</h2>
        <p className="mt-2 text-sm text-ash">{t("map.sheetEmpty")}</p>
      </section>
    </div>
  );
}
