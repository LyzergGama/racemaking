"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { SheetSnap } from "@/components/AppShellState";
import { BottomSheet } from "@/components/BottomSheet";
import { Button, DataRow, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { cn } from "@/lib/cn";
import { backendConfigured } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { JoinPanel } from "@/features/participation/JoinPanel";
import { toPreviewData } from "@/features/sessions/geometry";
import { CategoryChips, SessionAvailabilityBadge } from "@/features/sessions/StatusBadge";
import { deriveAvailabilityState, getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import { GeoSchematic } from "@/features/venues/GeoPreview";
import type { DiscoveryState } from "./discovery/controller";
import { formatDiscoveryDistance } from "./discovery/distance";
import type { OriginState } from "./discovery/originStore";
import type { SessionMapMeta, SessionQuickPreview } from "./discovery/quickPreview";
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
  mapMeta?: ReadonlyMap<string, SessionMapMeta>;
  selectedQuickPreview?: SessionQuickPreview | null;
  selectedSpotKey: string | null;
  selectedSessionId: string | null;
  onSelect: (session: PublicSession) => void;
  onBack: () => void;
  onRetryDiscovery: () => void;
  onRetryLocation: () => void;
  sheetSnap?: SheetSnap;
  onSheetSnapChange?: (next: SheetSnap) => void;
};

/**
 * Side/bottom discovery sheet on /map: displays location-required state, nearby session list within the fixed 100 km radius,
 * distance, sorting, 9-kind visual identity, frozen check-in indicators, truncation notice, and safe public preview.
 * Uses only fields returned by public.sessions_nearby (+ optional safe visual metadata and authenticated quick preview).
 */
export function DiscoveryPanel({
  venueGeometry,
  originState,
  state,
  active,
  sort,
  onSortChange,
  spots,
  mapMeta,
  selectedQuickPreview,
  selectedSpotKey,
  selectedSessionId,
  onSelect,
  onBack,
  onRetryDiscovery,
  onRetryLocation,
  sheetSnap,
  onSheetSnapChange,
}: Props) {
  const t = useTranslations("discovery");
  const m = useTranslations("map");
  const sT = useTranslations("sessions");
  const [localSnap, setLocalSnap] = useState<SheetSnap>("peek");
  const snap = sheetSnap ?? localSnap;
  const setSnap = onSheetSnapChange ?? setLocalSnap;
  const result = state.result;
  const all = spots.flatMap((s) => s.sessions).sort((a, b) => compareSessions(a, b, sort));
  const selectedSpot = spots.find((s) => s.key === selectedSpotKey) ?? null;
  const selected = all.find((s) => s.id === selectedSessionId) ?? null;
  const list = selectedSpot ? selectedSpot.sessions : all;
  const locationReady = originState.status === "ready";
  const empty = locationReady && state.status === "ready" && result !== null && all.length === 0;

  return (
    <BottomSheet
      ariaLabel={m("sheet")}
      snap={snap}
      onSnapChange={setSnap}
      bodyAriaBusy={originState.status === "locating" || state.status === "loading"}
      header={
        <>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-2xl leading-none tracking-wide">{m("sheet")}</h2>
            {locationReady && all.length > 0 && (
              <span className="border border-line bg-obsidian px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-bone">
                {all.length}
              </span>
            )}
          </div>
          {active && originState.status === "locating" && <TechLabel>{t("locating")}</TechLabel>}
          {active && locationReady && state.status === "loading" && (
            <TechLabel>{state.retrying ? t("retrying") : t("loading")}</TechLabel>
          )}
        </>
      }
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
                    "rm-press min-h-9 cursor-pointer border px-2 font-mono text-[11px] uppercase tracking-wider",
                    sort === opt ? "border-signal bg-obsidian text-signal" : "border-line text-ash hover:text-bone",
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
            <div role="status" className="border border-dashed border-line bg-obsidian/40 p-4 text-center">
              <p className="font-display text-xl">{t("empty")}</p>
              <p className="mt-1 text-sm text-ash">{t("emptyHint")}</p>
            </div>
          )}

          {result?.truncated && (
            <p role="status" className="border border-line bg-obsidian px-2.5 py-2 text-xs text-ash">
              {t("truncated")}
            </p>
          )}

          {selected && (
            <SessionPreview
              session={selected}
              meta={mapMeta?.get(selected.id) ?? null}
              preview={selectedQuickPreview?.id === selected.id ? selectedQuickPreview : null}
              onBack={onBack}
              geometry={venueGeometry}
            />
          )}

          {!selected && list.length > 0 && (
            <>
              {selectedSpot && (
                <button
                  type="button"
                  className="rm-press min-h-9 font-mono text-xs uppercase tracking-widest text-signal"
                  onClick={onBack}
                >
                  {t("allSessions")}
                </button>
              )}
              <ul className="space-y-2.5">
                {list.map((s) => {
                  const frozen = isFrozenSession(s);
                  const meta = mapMeta?.get(s.id) ?? null;
                  const visual = getSessionVisualIdentity(meta?.sessionKind ?? null, s.category);
                  const Icon = visual.Icon;
                  const avail = deriveAvailabilityState({
                    status: s.status,
                    acceptsRequests: s.acceptsRequests,
                    registrationClosed: meta?.registrationClosed ?? false,
                  });
                  const heading =
                    meta?.sessionKind && sT.has(`kind.${meta.sessionKind}`)
                      ? sT(`kind.${meta.sessionKind}`)
                      : t(`category.${s.category}`);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(s)}
                        className="rm-card-press block min-h-11 w-full cursor-pointer border border-line border-l-4 bg-obsidian/70 p-3 text-left hover:border-ash hover:bg-obsidian/90"
                        style={{ borderLeftColor: visual.hex }}
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-display text-xl leading-none tracking-[0.05em] text-bone">
                            <Icon size={15} style={{ color: visual.hex }} aria-hidden />
                            <span>{heading}</span>
                          </span>
                          <span className="flex flex-wrap items-center gap-1">
                            {frozen ? (
                              <span className="border border-signal bg-signal/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
                                {t("frozenBadge")}
                              </span>
                            ) : meta?.registrationClosed ? (
                              <SessionAvailabilityBadge state={avail} />
                            ) : (
                              <StatusPill>{t(`status.${s.status}`)}</StatusPill>
                            )}
                          </span>
                        </span>
                        <span className="mt-1.5 flex items-center justify-between gap-2 font-mono text-xs text-ash">
                          <span className="tabular-nums">{formatDateTime(s.startsAt)}</span>
                          <span className="border border-line bg-graphite px-1.5 py-0.5 text-[11px] tabular-nums text-bone">
                            {formatDiscoveryDistance(s.distanceM)}
                          </span>
                        </span>
                        <span className="mt-1 block font-mono text-[11px] text-ash">{s.venueName ?? t("approxArea")}</span>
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
    </BottomSheet>
  );
}

function SessionPreview({
  session: s,
  meta,
  preview,
  onBack,
  geometry,
}: {
  session: PublicSession;
  meta: SessionMapMeta | null;
  preview: SessionQuickPreview | null;
  onBack: () => void;
  geometry?: VenueGeometryState;
}) {
  const t = useTranslations("discovery");
  const frozen = isFrozenSession(s);
  const sessionKind = preview?.sessionKind ?? meta?.sessionKind ?? null;
  const registrationClosed = preview?.registrationClosed ?? meta?.registrationClosed ?? false;
  const acceptsRequests = preview ? preview.acceptsRequests : s.acceptsRequests && !registrationClosed;
  const avail = deriveAvailabilityState({
    status: preview?.status ?? s.status,
    acceptsRequests,
    registrationClosed,
  });

  return (
    <article aria-label={t("previewLabel")} className="space-y-2">
      <button type="button" className="font-mono text-xs uppercase tracking-widest text-signal" onClick={onBack}>
        {t("back")}
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <CategoryChips
          category={s.category}
          sessionKind={sessionKind}
          paymentStatus={preview?.paymentStatus ?? meta?.paymentStatus ?? null}
        />
        {frozen ? (
          <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
            {t("frozenBadge")}
          </span>
        ) : (
          <SessionAvailabilityBadge state={avail} />
        )}
        {s.venueId && <VerificationBadge label={t("venueVerified")} />}
      </div>
      <h3 className="font-display text-3xl leading-tight">
        {preview?.title ?? t(`category.${s.category}`)}
      </h3>
      <div>
        <DataRow k={t("rowDistance")} v={formatDiscoveryDistance(s.distanceM)} />
        {preview && (
          <DataRow k={t("rowOrganizer")} v={preview.organizerName} />
        )}
        <DataRow k={t("rowVehicle")} v={s.vehicleKind ? t(`vehicle.${s.vehicleKind}`) : t("vehicleAny")} />
        <DataRow k={t("rowStart")} v={formatDateTime(s.startsAt)} />
        <DataRow k={t("rowEnd")} v={formatDateTime(s.endsAt)} />
        <DataRow
          k={t("rowCapacity")}
          v={preview ? `${preview.slotsAvailable}/${preview.capacity}` : String(s.capacity)}
        />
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
        acceptsRequests={acceptsRequests}
        capacity={preview?.capacity ?? s.capacity}
        requiredVehicleKind={s.vehicleKind}
        enabled={backendConfigured}
      />
    </article>
  );
}

