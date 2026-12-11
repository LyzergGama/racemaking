"use client";
import { useTranslations } from "next-intl";
import { DataRow, TechLabel } from "@/components/ui";
import { GeoMap } from "@/features/venues/GeoPreview";
import type { MapProviderConfig } from "@/lib/map/provider";
import { toPreviewData, type SessionGeometry } from "./geometry";

/** The approved boundary and (for COMPETE) the approved track layout of this session's venue, drawn exactly as stored. Display only: it authorises nothing. */
export function VenueGeometry({ geometry, provider }: { geometry: SessionGeometry; provider: MapProviderConfig | null }) {
  const t = useTranslations("sessions.geometry");
  const d = useTranslations("admin.venues.geo");
  const k = geometry.track;
  return (
    <section className="space-y-2" aria-label={t("title")}>
      <h2 className="font-display text-2xl">{t("title")}</h2>
      {k && (
        <div>
          <DataRow k={t("track")} v={k.name} />
          <DataRow k={t("layoutKind")} v={d.has(`kind.${k.layoutKind}`) ? d(`kind.${k.layoutKind}`) : k.layoutKind} />
          <DataRow k={t("direction")} v={d.has(`direction.${k.direction}`) ? d(`direction.${k.direction}`) : k.direction} />
          {k.lengthM !== null && <DataRow k={t("length")} v={`${(k.lengthM / 1000).toFixed(2)} km`} />}
        </div>
      )}
      <GeoMap provider={provider} data={toPreviewData(geometry)} />
      <TechLabel>{t("source")}</TechLabel>
      <p className="text-xs text-ash">{k ? t("noteTrack") : t("noteBoundary")}</p>
    </section>
  );
}
