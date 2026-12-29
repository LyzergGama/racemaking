"use client";

import { useTranslations } from "next-intl";
import { Button, DataRow, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { cn } from "@/lib/cn";
import { backendConfigured } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { JoinPanel } from "@/features/participation/JoinPanel";
import { toPreviewData } from "@/features/sessions/geometry";
import { GeoSchematic } from "@/features/venues/GeoPreview";
import type { DiscoveryState } from "./discovery/controller";
import { formatDiscoveryDistance } from "./discovery/distance";
import type { OriginState } from "./discovery/originStore";
import { compareSessions, type Spot } from "./discovery/spots";
import { DISCOVERY_SORTS, isCompeteCategory, isFrozenSession, type DiscoverySort, type PublicSession } from "./discovery/types";
import type { VenueGeometryState } from "./discovery/useVenueGeometry";
import { LocatingNotice, LocationRequiredNotice } from "./LocationRequiredNotice";

type Props = {
  venueGeometry?: VenueGeometryState;
  originState: OriginState;
  state: DiscoveryState;
  /** False when discovery cannot run (backend not configured). */
  active: boolean;
  sort: DiscoverySort;
  onSortChange: (sort: DiscoverySort) => void;
  spots: Spot[];
  selectedSpotKey: string | null;
  selectedSessionId: string | null;
  onSelect: (session: PublicSession) => void;
  onBack: () => void;
  onRetryDiscovery: () => void;
  onRetryLocation: () => void;
};

/**
 * Side/bottom discovery sheet on /map: displays location-required state, nearby session list within the fixed 100 km radius,
 * distance, sorting, frozen check-in indicators, truncation notice, and safe public preview.
 * Uses only fields returned by public.sessions_nearby.
 */
export function DiscoveryPanel({
  venueGeometry,
  originState,
  state,
  active,
  sort,
  onSortChange,
  spots,
  selectedSpotKey,
  selectedSessionId,
  onSelect,
  onBack,
  onRetryDiscovery,
  onRetryLocation,
}: Props) {
  const t = useTranslations("discovery");
  const m = useTranslations("map");
  const result = state.result;
  const all = spots.flatMap((s) => s.sessions).sort((a, b) => compareSessions(a, b, sort));
  const selectedSpot = spots.find((s) => s.key === selectedSpotKey) ?? null;
  const selected = all.find((s) => s.id === selectedSessionId) ?? null;
  const list = selectedSpot ? selectedSpot.sessions : all;
  const locationReady = originState.status === "ready";
  const empty = locationReady && state.status === "ready" && result !== null && result.sessions.length === 0;

  return (
    <section
      aria-label={m("sheet")}
      className="absolute inset-x-0 bottom-0 z-10 flex h-52 flex-col border-t border-line bg-graphite md:inset-y-0 md:left-auto md:h-auto md:w-80 md:border-l md:border-t-0"
    >
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <h2 className="font-display text-2xl">{m("sheet")}</h2>
        {active && originState.status === "locating" && <TechLabel>{t("locating")}</TechLabel>}
        {active && locationReady && state.status === "loading" && (
          <TechLabel>{state.retrying ? t("retrying") : t("loading")}</TechLabel>
        )}
      </div>
      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 pt-2"
        aria-busy={originState.status === "locating" || state.status === "loading"}
      >
        {!active && <p className="text-sm text-ash">{t("inactive")}</p>}

        {active && originState.status === "locating" && <LocatingNotice />}

        {active && originState.status === "error" && (
          <LocationRequiredNotice reason={originState.reason} onRetry={onRetryLocation} />
        )}

        {active && locationReady && (
          <>
            <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
              <TechLabel>{t("fSort")}</TechLabel>
              <div role="group" aria-label={t("fSort")} className="flex gap-1">
                {DISCOVERY_SORTS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={sort === opt}
                    onClick={() => onSortChange(opt)}
                    className={cn(
                      "min-h-9 border px-2 font-mono text-[11px] uppercase tracking-wider",
                      sort === opt ? "border-signal text-signal" : "border-line text-ash hover:text-bone",
                    )}
                  >
                    {t(`sort.${opt}`)}
                  </button>
                ))}
              </div>
            </div>

            {state.status === "error" && (
              <div role="alert" className="border border-signal p-3 text-sm">
                <p>{state.error === "forbidden" ? t("errorForbidden") : t("error")}</p>
                <Button type="button" className="mt-2 min-h-11 px-3 text-base" onClick={onRetryDiscovery}>
                  {t("retry")}
                </Button>
              </div>
            )}

            {empty && (
              <div role="status" className="border border-dashed border-line p-4 text-center">
                <p className="font-display text-xl">{t("empty")}</p>
                <p className="mt-1 text-sm text-ash">{t("emptyHint")}</p>
              </div>
            )}

            {result?.truncated && (
              <p role="status" className="border border-line bg-obsidian px-2.5 py-2 text-xs text-ash">
                {t("truncated")}
              </p>
            )}

            {selected && <SessionPreview session={selected} onBack={onBack} geometry={venueGeometry} />}

            {!selected && list.length > 0 && (
              <>
                {selectedSpot && (
                  <button
                    type="button"
                    className="font-mono text-xs uppercase tracking-widest text-signal"
                    onClick={onBack}
                  >
                    {t("allSessions")}
                  </button>
                )}
                <ul className="space-y-2">
                  {list.map((s) => {
                    const frozen = isFrozenSession(s);
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => onSelect(s)}
                          className={cn(
                            "block min-h-11 w-full border border-line p-3 text-left hover:border-ash",
                            frozen && "border-l-2 border-l-signal",
                          )}
                        >
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-display text-xl">{t(`category.${s.category}`)}</span>
                            <span className="flex flex-wrap items-center gap-1">
                              {frozen ? (
                                <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
                                  {t("frozenBadge")}
                                </span>
                              ) : (
                                <StatusPill>{t(`status.${s.status}`)}</StatusPill>
                              )}
                            </span>
                          </span>
                          <span className="mt-1 flex items-center justify-between gap-2 font-mono text-xs text-ash">
                            <span>{formatDateTime(s.startsAt)}</span>
                            <span className="text-bone">{formatDiscoveryDistance(s.distanceM)}</span>
                          </span>
                          <span className="block font-mono text-xs text-ash">{s.venueName ?? t("approxArea")}</span>
                          {frozen && <span className="mt-1 block text-xs text-signal">{t("frozenNote")}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {!selected && <p className="text-[11px] text-ash">{t("radiusNote")}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function SessionPreview({ session: s, onBack, geometry }: { session: PublicSession; onBack: () => void; geometry?: VenueGeometryState }) {
  const t = useTranslations("discovery");
  const frozen = isFrozenSession(s);
  return (
    <article aria-label={t("previewLabel")} className="space-y-2">
      <button type="button" className="font-mono text-xs uppercase tracking-widest text-signal" onClick={onBack}>
        {t("back")}
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-3xl">{t(`category.${s.category}`)}</h3>
        {frozen ? (
          <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
            {t("frozenBadge")}
          </span>
        ) : (
          <StatusPill>{t(`status.${s.status}`)}</StatusPill>
        )}
        {s.venueId && <VerificationBadge label={t("venueVerified")} />}
      </div>
      <div>
        <DataRow k={t("rowDistance")} v={formatDiscoveryDistance(s.distanceM)} />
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
          {geometry.geometry.track && (
            <p className="font-mono text-xs text-ash">
              {geometry.geometry.track.name}
              {geometry.geometry.track.lengthM ? ` · ${(geometry.geometry.track.lengthM / 1000).toFixed(2)} km` : ""}
            </p>
          )}
          <p className="text-xs text-ash">{t("geometryNote")}</p>
        </div>
      )}
      {s.venueId && geometry?.status === "error" && <p role="status" className="text-xs text-ash">{t("geometryError")}</p>}
      <p className="text-xs text-ash">{isCompeteCategory(s.category) ? t("noteVenue") : t("noteApprox")}</p>
      <JoinPanel
        key={s.id}
        sessionId={s.id}
        sessionStatus={s.status}
        acceptsRequests={s.acceptsRequests}
        capacity={s.capacity}
        enabled={backendConfigured}
      />
    </article>
  );
}
