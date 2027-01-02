"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { backendConfigured } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { formatDiscoveryDistance } from "@/features/map/discovery/distance";
import { isCompeteCategory, isFrozenSession, type PublicSession } from "@/features/map/discovery/types";
import { useVenueGeometry } from "@/features/map/discovery/useVenueGeometry";
import { JoinPanel } from "@/features/participation/JoinPanel";
import type { JoinReadClient } from "@/features/participation/useMyJoinRequests";
import { GeoSchematic } from "@/features/venues/GeoPreview";
import { toPreviewData } from "./geometry";
import { CategoryChips } from "./StatusBadge";
import { getSessionVisualIdentity } from "./visualIdentity";
import type { SessionKind } from "./lifecycle";

/**
 * Dedicated public-safe nearby session card for /sessions?tab=nearby (ADR 0018).
 * Deliberately separate from organizer-only SessionCard: accepts ONLY the allowlisted public projection from sessions_nearby
 * (never title, area_label, destination_label, organizer_id, meeting_point, counts, or check-in metadata).
 */
export function NearbySessionCard({
  session: s,
  sessionKind,
  paymentStatus,
  getJoinClient,
}: {
  session: PublicSession;
  sessionKind?: SessionKind | null;
  paymentStatus?: "coming_soon" | null;
  getJoinClient?: () => JoinReadClient;
}) {
  const t = useTranslations("discovery");
  const st = useTranslations("sessions");
  const [expanded, setExpanded] = useState(false);
  const frozen = isFrozenSession(s);
  const compete = isCompeteCategory(s.category);
  const visual = getSessionVisualIdentity(sessionKind, s.category);
  const venueGeometry = useVenueGeometry(expanded && s.venueId ? s.id : null, backendConfigured);

  return (
    <li
      className="border border-line border-l-4 bg-graphite p-4 transition-colors hover:border-ash/60"
      style={{ borderLeftColor: visual.hex }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CategoryChips category={s.category} sessionKind={sessionKind} paymentStatus={paymentStatus} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="border border-line bg-obsidian px-2 py-0.5 font-mono text-xs tabular-nums text-bone">
            {formatDiscoveryDistance(s.distanceM)}
          </span>
          {frozen ? (
            <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
              {t("frozenBadge")}
            </span>
          ) : (
            <StatusPill>{t(`status.${s.status}`)}</StatusPill>
          )}
        </div>
      </div>

      {s.venueId && (
        <div className="mt-2">
          <VerificationBadge label={t("venueVerified")} />
        </div>
      )}

      <dl className="mt-3 grid gap-1.5 font-mono text-xs text-ash sm:grid-cols-2">
        <div>
          <dt className="sr-only">{t("rowStart")}</dt>
          <dd>{formatDateTime(s.startsAt)}</dd>
        </div>
        <div>
          <dt className="sr-only">{t("rowPlace")}</dt>
          <dd className="break-words">{s.venueName ?? t("approxArea")}</dd>
        </div>
        <div>
          <dt className="sr-only">{t("rowVehicle")}</dt>
          <dd>{s.vehicleKind ? t(`vehicle.${s.vehicleKind}`) : t("vehicleAny")}</dd>
        </div>
        <div>
          <dt className="sr-only">{t("rowCapacity")}</dt>
          <dd className="tabular-nums">{st("capacity", { n: s.capacity })}</dd>
        </div>
      </dl>

      {frozen && (
        <p role="status" className="mt-2 text-xs text-signal">
          {t("frozenNote")}
        </p>
      )}

      <p className="mt-2 text-xs text-ash">{compete ? t("noteVenue") : t("noteApprox")}</p>

      <div className="mt-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((o) => !o)}
          className="rm-press inline-flex min-h-11 cursor-pointer items-center border border-line bg-obsidian/60 px-4 font-display text-lg tracking-wide text-bone hover:border-signal"
        >
          {expanded ? st("nearby.hideDetails") : st("nearby.details")}
        </button>
      </div>

      {expanded && (
        <div className="rm-dropdown-in mt-3 space-y-3 border-t border-line pt-3">
          {s.venueId && venueGeometry.status === "loading" && (
            <p role="status" className="text-xs text-ash">{t("geometryLoading")}</p>
          )}
          {s.venueId && venueGeometry.status === "ready" && venueGeometry.geometry && (
            <div className="space-y-1" aria-label={t("geometryTitle")}>
              <TechLabel>{t("geometryTitle")}</TechLabel>
              <GeoSchematic data={toPreviewData(venueGeometry.geometry)} />
              {venueGeometry.geometry.track && (
                <p className="font-mono text-xs text-ash">
                  {venueGeometry.geometry.track.name}
                  {venueGeometry.geometry.track.lengthM ? ` · ${(venueGeometry.geometry.track.lengthM / 1000).toFixed(2)} km` : ""}
                </p>
              )}
              <p className="text-xs text-ash">{t("geometryNote")}</p>
            </div>
          )}
          {s.venueId && venueGeometry.status === "error" && (
            <p role="status" className="text-xs text-ash">{t("geometryError")}</p>
          )}
          <JoinPanel
            sessionId={s.id}
            sessionStatus={s.status}
            acceptsRequests={s.acceptsRequests}
            capacity={s.capacity}
            requiredVehicleKind={s.vehicleKind}
            enabled={backendConfigured || Boolean(getJoinClient)}
            getClient={getJoinClient}
          />
        </div>
      )}
    </li>
  );
}
