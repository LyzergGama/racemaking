"use client";

import { useTranslations } from "next-intl";
import { Button, DataRow, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import type { DiscoveryState } from "./discovery/controller";
import type { VenueGeometryState } from "./discovery/useVenueGeometry";
import { JoinPanel } from "@/features/participation/JoinPanel";
import { backendConfigured } from "@/lib/env";
import { GeoSchematic } from "@/features/venues/GeoPreview";
import { toPreviewData } from "@/features/sessions/geometry";
import type { Spot } from "./discovery/spots";
import { isCompeteCategory, type PublicSession } from "./discovery/types";

type Props = {
  venueGeometry?: VenueGeometryState;
  state: DiscoveryState;
  /** False when discovery cannot run (backend not configured, or the map is not up). */
  active: boolean;
  spots: Spot[];
  selectedSpotKey: string | null;
  selectedSessionId: string | null;
  onSelect: (session: PublicSession) => void;
  onBack: () => void;
  onRetry: () => void;
};

/** The sheet next to (desktop) or under (phone) the map: status, the session list for the current viewport, and a safe public preview. Uses only fields sessions_in_bounds returns. */
export function DiscoveryPanel({ venueGeometry, state, active, spots, selectedSpotKey, selectedSessionId, onSelect, onBack, onRetry }: Props) {
  const t = useTranslations("discovery");
  const m = useTranslations("map");
  const result = state.result;
  const all = spots.flatMap((s) => s.sessions).sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const selectedSpot = spots.find((s) => s.key === selectedSpotKey) ?? null;
  const selected = all.find((s) => s.id === selectedSessionId) ?? null;
  const list = selectedSpot ? selectedSpot.sessions : all;
  const cellTotal = result?.tier === "cells" ? result.cells.reduce((n, c) => n + c.count, 0) : 0;
  const empty = state.status === "ready" && result !== null && (result.tier === "cells" ? result.cells.length === 0 : result.sessions.length === 0);

  return (
    <section aria-label={m("sheet")} className="absolute inset-x-0 bottom-0 z-10 flex h-44 flex-col border-t border-line bg-graphite md:inset-y-0 md:left-auto md:h-auto md:w-80 md:border-l md:border-t-0">
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <h2 className="font-display text-2xl">{m("sheet")}</h2>
        {active && state.status === "loading" && <TechLabel>{state.retrying ? t("retrying") : t("loading")}</TechLabel>}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 pt-2" aria-busy={state.status === "loading"}>
        {!active && <p className="text-sm text-ash">{t("inactive")}</p>}
        {active && state.status === "error" && (
          <div role="alert" className="border border-signal p-3 text-sm">
            <p>{state.error === "forbidden" ? t("errorForbidden") : t("error")}</p>
            <Button type="button" className="mt-2 min-h-11 px-3 text-base" onClick={onRetry}>{t("retry")}</Button>
          </div>
        )}
        {active && empty && (
          <div role="status" className="border border-dashed border-line p-4 text-center">
            <p className="font-display text-xl">{t("empty")}</p>
            <p className="mt-1 text-sm text-ash">{t("emptyHint")}</p>
          </div>
        )}
        {active && result?.truncated && <p role="status" className="text-xs text-ash">{t("truncated")}</p>}

        {active && result?.tier === "cells" && result.cells.length > 0 && (
          <div role="status">
            <p className="text-sm">{t("cellsSummary", { n: cellTotal, areas: result.cells.length })}{result.truncated ? "+" : ""}</p>
            <p className="mt-1 text-xs text-ash">{t("cellsHint")}</p>
          </div>
        )}

        {active && result?.tier === "points" && selected && <SessionPreview session={selected} onBack={onBack} geometry={venueGeometry} />}
        {active && result?.tier === "points" && !selected && list.length > 0 && (
          <>
            {selectedSpot && (
              <button type="button" className="font-mono text-xs uppercase tracking-widest text-signal" onClick={onBack}>{t("allSessions")}</button>
            )}
            <ul className="space-y-2">
              {list.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => onSelect(s)} className="block min-h-11 w-full border border-line p-3 text-left hover:border-ash">
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-display text-xl">{t(`category.${s.category}`)}</span>
                      <StatusPill>{t(`status.${s.status}`)}</StatusPill>
                    </span>
                    <span className="mt-1 block font-mono text-xs text-ash">{formatDateTime(s.startsAt)}</span>
                    <span className="block font-mono text-xs text-ash">{s.venueName ?? t("approxArea")}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function SessionPreview({ session: s, onBack, geometry }: { session: PublicSession; onBack: () => void; geometry?: VenueGeometryState }) {
  const t = useTranslations("discovery");
  return (
    <article aria-label={t("previewLabel")} className="space-y-2">
      <button type="button" className="font-mono text-xs uppercase tracking-widest text-signal" onClick={onBack}>{t("back")}</button>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-3xl">{t(`category.${s.category}`)}</h3>
        <StatusPill>{t(`status.${s.status}`)}</StatusPill>
        {s.venueId && <VerificationBadge label={t("venueVerified")} />}
      </div>
      <div>
        <DataRow k={t("rowVehicle")} v={s.vehicleKind ? t(`vehicle.${s.vehicleKind}`) : t("vehicleAny")} />
        <DataRow k={t("rowStart")} v={formatDateTime(s.startsAt)} />
        <DataRow k={t("rowEnd")} v={formatDateTime(s.endsAt)} />
        <DataRow k={t("rowCapacity")} v={String(s.capacity)} />
        <DataRow k={t("rowPlace")} v={s.venueName ?? t("approxArea")} />
      </div>
      {s.venueId && geometry?.status === "loading" && <p role="status" className="text-xs text-ash">{t("geometryLoading")}</p>}
      {s.venueId && geometry?.status === "ready" && geometry.geometry && (
        <div className="space-y-1" aria-label={t("geometryTitle")}>
          <TechLabel>{t("geometryTitle")}</TechLabel>
          <GeoSchematic data={toPreviewData(geometry.geometry)} />
          {geometry.geometry.track && <p className="font-mono text-xs text-ash">{geometry.geometry.track.name}{geometry.geometry.track.lengthM ? ` · ${(geometry.geometry.track.lengthM / 1000).toFixed(2)} km` : ""}</p>}
          <p className="text-xs text-ash">{t("geometryNote")}</p>
        </div>
      )}
      {s.venueId && geometry?.status === "error" && <p role="status" className="text-xs text-ash">{t("geometryError")}</p>}
      <p className="text-xs text-ash">{isCompeteCategory(s.category) ? t("noteVenue") : t("noteApprox")}</p>
      <JoinPanel key={s.id} sessionId={s.id} sessionStatus={s.status} capacity={s.capacity} enabled={backendConfigured} />
    </article>
  );
}
