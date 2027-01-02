"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Clock, MapPin, ShieldCheck, User, Users, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { VerificationBadge } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { JoinPanel } from "@/features/participation/JoinPanel";
import type { JoinReadClient } from "@/features/participation/useMyJoinRequests";
import { CategoryChips, SessionAvailabilityBadge } from "@/features/sessions/StatusBadge";
import {
  deriveAvailabilityState,
  getSessionVisualIdentity,
} from "@/features/sessions/visualIdentity";
import { toPreviewData } from "@/features/sessions/geometry";
import { GeoSchematic } from "@/features/venues/GeoPreview";
import { formatDiscoveryDistance } from "./discovery/distance";
import type { SessionMapMeta, SessionQuickPreview } from "./discovery/quickPreview";
import { isCompeteCategory, type PublicSession } from "./discovery/types";
import type { VenueGeometryState } from "./discovery/useVenueGeometry";

/**
 * Compact, native-style Quick Join popup opened directly on the map when tapping a session marker (Phase 9).
 * - Displays session name, 9-kind visual badge (icon + color), distance, available slots, time, and organizer.
 * - Embeds JoinPanel with default-preselected Garage vehicle picker for instant Request to Join.
 * - Tapping the session name expands full public-safe session details (description, requirements,
 *   drag/track info, venue schematic) without leaking private meeting coordinates.
 */
export function QuickJoinPopup({
  session: s,
  mapMeta,
  preview,
  previewLoading,
  venueGeometry,
  onClose,
  getJoinClient,
}: {
  session: PublicSession;
  mapMeta?: SessionMapMeta | null;
  preview: SessionQuickPreview | null;
  previewLoading: boolean;
  venueGeometry?: VenueGeometryState;
  onClose: () => void;
  getJoinClient?: () => JoinReadClient;
}) {
  const t = useTranslations();
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const sessionKind = preview?.sessionKind ?? mapMeta?.sessionKind ?? null;
  const paymentStatus = preview?.paymentStatus ?? mapMeta?.paymentStatus ?? null;
  const registrationClosed = preview?.registrationClosed ?? mapMeta?.registrationClosed ?? false;
  const acceptsRequests = preview ? preview.acceptsRequests : s.acceptsRequests && !registrationClosed;
  const visual = getSessionVisualIdentity(sessionKind, s.category);
  const avail = deriveAvailabilityState({
    status: preview?.status ?? s.status,
    acceptsRequests,
    registrationClosed,
  });
  const compete = isCompeteCategory(s.category);
  const displayName =
    preview?.title ??
    (sessionKind && t.has(`sessions.kind.${sessionKind}`)
      ? t(`sessions.kind.${sessionKind}`)
      : t(`discovery.category.${s.category}`));
  const slotsText = preview
    ? t("map.quickJoin.slotsAvailable", {
        available: preview.slotsAvailable,
        capacity: preview.capacity,
      })
    : t("sessions.capacity", { n: s.capacity });
  const schematic = venueGeometry?.geometry ? toPreviewData(venueGeometry.geometry) : null;

  return (
    <div
      role="dialog"
      aria-label={t("map.quickJoin.ariaLabel")}
      data-testid="map-quick-join-popup"
      className="rm-sheet-enter rm-hud-panel pointer-events-auto w-full max-w-md border-l-4 bg-obsidian/96 shadow-2xl backdrop-blur-md"
      style={{ borderLeftColor: visual.hex }}
    >
      <div className="max-h-[68dvh] overflow-y-auto overscroll-contain p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <CategoryChips
                category={s.category}
                sessionKind={sessionKind}
                paymentStatus={paymentStatus}
              />
              <SessionAvailabilityBadge state={avail} />
            </div>

            <button
              type="button"
              onClick={() => setDetailsExpanded((o) => !o)}
              aria-expanded={detailsExpanded}
              data-testid="quick-join-session-title"
              className="group flex w-full cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="break-words font-display text-2xl leading-none tracking-[0.04em] text-bone transition-colors group-hover:text-signal">
                {displayName}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] uppercase tracking-wider text-ash group-hover:text-bone">
                {detailsExpanded ? (
                  <>
                    <span>{t("map.quickJoin.hideDetails")}</span>
                    <ChevronUp size={13} aria-hidden />
                  </>
                ) : (
                  <>
                    <span>{t("map.quickJoin.viewDetails")}</span>
                    <ChevronDown size={13} aria-hidden />
                  </>
                )}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("map.quickJoin.close")}
            className="rm-press flex min-h-9 min-w-9 shrink-0 cursor-pointer items-center justify-center border border-line bg-graphite text-ash hover:border-signal hover:text-bone"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {/* Compact 2x2 telemetry grid: Distance, Available Slots, Time, Organizer */}
        <dl className="mt-3 grid grid-cols-2 gap-1.5 border-y border-line/80 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 text-bone">
            <MapPin size={13} className="shrink-0 text-signal" aria-hidden />
            <div className="min-w-0">
              <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
                {t("discovery.rowDistance")}
              </dt>
              <dd className="truncate font-mono font-semibold tabular-nums">
                {formatDiscoveryDistance(s.distanceM)}
              </dd>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-bone">
            <Users size={13} className="shrink-0 text-acid" aria-hidden />
            <div className="min-w-0">
              <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
                {t("map.quickJoin.slotsLabel")}
              </dt>
              <dd data-testid="quick-join-slots" className="truncate font-mono font-semibold tabular-nums">
                {previewLoading ? "…" : slotsText}
              </dd>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-bone">
            <Clock size={13} className="shrink-0 text-ash" aria-hidden />
            <div className="min-w-0">
              <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
                {t("discovery.rowStart")}
              </dt>
              <dd className="truncate font-mono tabular-nums">{formatDateTime(s.startsAt)}</dd>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-bone">
            <User size={13} className="shrink-0 text-ash" aria-hidden />
            <div className="min-w-0">
              <dt className="font-mono text-[9px] uppercase tracking-widest text-ash">
                {t("map.quickJoin.organizerLabel")}
              </dt>
              <dd data-testid="quick-join-organizer" className="flex items-center gap-1 truncate font-mono">
                <span className="truncate">
                  {previewLoading
                    ? "…"
                    : (preview?.organizerName ?? t("map.quickJoin.organizerSignInHint"))}
                </span>
                {preview?.organizerVerified && preview.organizerVerified !== "unverified" && (
                  <ShieldCheck size={12} className="shrink-0 text-acid" aria-hidden />
                )}
              </dd>
            </div>
          </div>
        </dl>

        {/* Expandable full safe session details (triggered by tapping the session name) */}
        {detailsExpanded && (
          <div
            data-testid="quick-join-full-details"
            className="mt-3 space-y-2.5 border border-line bg-graphite/75 p-3 text-xs"
          >
            {s.venueId && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <VerificationBadge label={t("discovery.venueVerified")} />
                <span className="font-mono text-bone">
                  {preview?.venueName ?? s.venueName}
                  {preview?.venueProvince ? ` · ${preview.venueProvince}` : ""}
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <div>
                <span className="block text-[9px] uppercase tracking-widest text-ash">
                  {t("discovery.rowEnd")}
                </span>
                <span className="text-bone">{formatDateTime(s.endsAt)}</span>
              </div>
              <div>
                <span className="block text-[9px] uppercase tracking-widest text-ash">
                  {t("discovery.rowVehicle")}
                </span>
                <span className="text-bone">
                  {s.vehicleKind ? t(`discovery.vehicle.${s.vehicleKind}`) : t("discovery.vehicleAny")}
                </span>
              </div>
            </div>

            {preview?.description && (
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-ash">
                  {t("sessions.detail.description")}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-bone">{preview.description}</p>
              </div>
            )}

            {preview?.requirements && (
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-ash">
                  {t("sessions.detail.requirements")}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-bone">{preview.requirements}</p>
              </div>
            )}

            {preview?.dragConfig && (
              <p className="font-mono text-[11px] text-acid">
                {preview.dragConfig.distance_m} m ·{" "}
                {t(`create.drag.mode.${preview.dragConfig.timing_mode}`)}
              </p>
            )}

            {s.venueId && schematic && (
              <div className="space-y-1.5 border-t border-line pt-2">
                <p className="font-mono text-[10px] uppercase tracking-widest text-ash">
                  {t("discovery.geometryTitle")}
                </p>
                <GeoSchematic data={schematic} />
              </div>
            )}

            <p className="border-t border-line pt-2 text-[11px] text-ash">
              {compete ? t("discovery.noteVenue") : t("discovery.noteApprox")}
            </p>
          </div>
        )}

        {/* Prominent Request to Join + Garage vehicle selector (default preselected) */}
        <div className="mt-3">
          <JoinPanel
            sessionId={s.id}
            sessionStatus={preview?.status === "open" || preview?.status === "full" || preview?.status === "published" ? preview.status : s.status}
            acceptsRequests={acceptsRequests}
            capacity={preview?.capacity ?? s.capacity}
            requiredVehicleKind={preview?.vehicleKind ?? s.vehicleKind}
            getClient={getJoinClient}
          />
        </div>
      </div>
    </div>
  );
}
