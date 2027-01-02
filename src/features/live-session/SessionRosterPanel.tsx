"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bike,
  Car,
  Compass,
  Navigation as NavIcon,
  Radio,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { cardinalDirection } from "@/features/navigation/geo";
import { formatNavDistance } from "@/features/navigation/instructions";
import { useLiveSession } from "./useLiveSession";
import type { LiveParticipantStatus, LiveParticipantView } from "./types";

function statusTone(status: LiveParticipantStatus): string {
  switch (status) {
    case "sharing":
      return "border-acid/70 bg-acid/10 text-acid";
    case "off_route":
      return "border-signal bg-signal/15 text-signal";
    case "behind":
      return "border-signal/80 bg-signal/10 text-signal";
    case "stopped":
      return "border-line bg-obsidian text-bone";
    case "gps_weak":
    case "stale":
    case "disconnected":
      return "border-signal/50 bg-obsidian text-ash";
    case "not_sharing":
    default:
      return "border-line bg-obsidian/70 text-ash";
  }
}

export function VehicleAvatar({
  photoUrl,
  kind,
  alt,
  size = "md",
}: {
  photoUrl: string | null;
  kind?: "car" | "motorcycle" | null;
  alt: string;
  size?: "sm" | "md" | "lg";
}) {
  const dims =
    size === "lg" ? "h-20 w-28" : size === "sm" ? "h-10 w-14" : "h-12 w-16";

  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt={alt}
        className={cn(dims, "shrink-0 border border-line bg-obsidian object-cover")}
      />
    );
  }
  return (
    <div
      aria-hidden
      className={cn(
        dims,
        "flex shrink-0 items-center justify-center border border-line bg-obsidian text-ash",
      )}
    >
      {kind === "car" ? <Car size={size === "lg" ? 26 : 18} /> : <Bike size={size === "lg" ? 26 : 18} />}
    </div>
  );
}

export function ParticipantDetailCard({
  member,
  onClose,
  onFocusMap,
}: {
  member: LiveParticipantView;
  onClose: () => void;
  onFocusMap?: (member: LiveParticipantView) => void;
}) {
  const t = useTranslations("liveSession");
  const headingLabel =
    member.headingDeg !== null
      ? `${cardinalDirection(member.headingDeg)} · ${Math.round(member.headingDeg)}°`
      : "—";

  return (
    <div
      role="dialog"
      aria-label={t("participantDetailTitle", { name: member.displayName })}
      className="rm-hud-panel border border-signal bg-obsidian/98 p-4 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <VehicleAvatar
            photoUrl={member.vehiclePhotoUrl}
            kind={member.vehicleSnapshot?.kind}
            alt={member.vehicleSnapshot?.label ?? member.displayName}
            size="lg"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-display text-2xl tracking-wide text-bone">
                {member.displayName}
              </h3>
              <span
                className={cn(
                  "inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest",
                  statusTone(member.status),
                )}
              >
                {t(`status.${member.status}`)}
              </span>
            </div>
            <p className="font-mono text-xs text-ash">
              @{member.username} · {member.role === "organizer" ? t("role.organizer") : t("role.participant")}
              {member.isMe ? ` · ${t("youBadge")}` : ""}
            </p>
            <p className="mt-1 text-sm text-bone">
              {member.vehicleSnapshot
                ? member.vehicleSnapshot.label
                : t("noVehicleSelected")}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("closeDetail")}
          className="rm-press flex min-h-9 min-w-9 shrink-0 items-center justify-center border border-line bg-graphite text-ash hover:text-bone"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 font-mono text-xs sm:grid-cols-4">
        <div className="border border-line bg-graphite/60 p-2">
          <dt className="text-[10px] uppercase tracking-widest text-ash">{t("metricHeading")}</dt>
          <dd className="mt-0.5 text-bone tabular-nums">{headingLabel}</dd>
        </div>
        <div className="border border-line bg-graphite/60 p-2">
          <dt className="text-[10px] uppercase tracking-widest text-ash">{t("metricSpeed")}</dt>
          <dd className="mt-0.5 text-bone tabular-nums">
            {member.speedKmh !== null ? `${member.speedKmh} km/j` : "—"}
          </dd>
        </div>
        <div className="border border-line bg-graphite/60 p-2">
          <dt className="text-[10px] uppercase tracking-widest text-ash">{t("metricProgress")}</dt>
          <dd className="mt-0.5 text-acid tabular-nums">
            {member.routeProgressM !== null
              ? member.routeProgressRatio !== null
                ? `${formatNavDistance(member.routeProgressM)} (${Math.round(member.routeProgressRatio * 100)}%)`
                : formatNavDistance(member.routeProgressM)
              : "—"}
          </dd>
        </div>
        <div className="border border-line bg-graphite/60 p-2">
          <dt className="text-[10px] uppercase tracking-widest text-ash">{t("metricDeviation")}</dt>
          <dd className="mt-0.5 text-bone tabular-nums">
            {member.status === "off_route" && member.offRouteDistanceM !== null
              ? t("offRouteMeters", { dist: formatNavDistance(member.offRouteDistanceM) })
              : member.status === "behind" && member.lagBehindM !== null
                ? t("behindMeters", { dist: formatNavDistance(member.lagBehindM) })
                : member.liveLocation
                  ? `±${Math.round(member.liveLocation.accuracy_m)} m`
                  : "—"}
          </dd>
        </div>
      </dl>

      {onFocusMap && member.isSharing && member.liveLocation && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => onFocusMap(member)}
            className="rm-press inline-flex min-h-10 items-center gap-1.5 border border-acid bg-acid px-3.5 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian"
          >
            <Compass size={14} aria-hidden />
            <span>{t("focusOnMap")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Presentational roster list reusable in both session detail pages and the in-app navigation drawer. */
export function SessionRosterList({
  members,
  loading,
  failed,
  realtimeConnected,
  onSelect,
  onRefresh,
  selectedUserId,
  navigateHref,
}: {
  members: LiveParticipantView[];
  loading: boolean;
  failed: boolean;
  realtimeConnected: boolean;
  onSelect: (member: LiveParticipantView) => void;
  onRefresh?: () => void;
  selectedUserId?: string | null;
  navigateHref?: string;
}) {
  const t = useTranslations("liveSession");
  const sharingCount = members.filter((m) => m.isSharing).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users size={16} className="text-acid" aria-hidden />
          <span className="font-mono text-xs uppercase tracking-widest text-bone">
            {t("rosterCount", { total: members.length, sharing: sharingCount })}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest",
              realtimeConnected
                ? "border-acid/60 bg-acid/10 text-acid"
                : "border-line bg-obsidian text-ash",
            )}
          >
            <Radio size={10} aria-hidden />
            {realtimeConnected ? t("realtimeLive") : t("realtimeSyncing")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {navigateHref && (
            <Link
              href={navigateHref}
              className="rm-press inline-flex min-h-9 items-center gap-1.5 border border-signal bg-signal px-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-obsidian"
            >
              <NavIcon size={12} aria-hidden />
              <span>{t("openLiveMap")}</span>
            </Link>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label={t("refreshRoster")}
              className="rm-press flex min-h-9 min-w-9 items-center justify-center border border-line bg-obsidian text-ash hover:border-signal hover:text-bone disabled:opacity-40"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {failed && (
        <p role="alert" className="flex items-center gap-2 border border-signal bg-obsidian p-3 text-xs text-signal">
          <AlertTriangle size={14} aria-hidden />
          <span>{t("rosterLoadFailed")}</span>
        </p>
      )}

      {members.length === 0 && !loading && !failed && (
        <p className="border border-line bg-obsidian/60 p-3 text-xs text-ash">{t("rosterEmpty")}</p>
      )}

      <ul className="space-y-2" data-testid="session-roster-list">
        {members.map((m) => (
          <li key={m.userId}>
            <button
              type="button"
              onClick={() => onSelect(m)}
              data-testid={`roster-member-${m.username}`}
              className={cn(
                "rm-card-press flex w-full cursor-pointer items-center gap-3 border p-2.5 text-left transition-colors",
                selectedUserId === m.userId
                  ? "border-signal bg-graphite"
                  : "border-line bg-graphite/70 hover:border-ash",
              )}
            >
              <VehicleAvatar
                photoUrl={m.vehiclePhotoUrl}
                kind={m.vehicleSnapshot?.kind}
                alt={m.vehicleSnapshot?.label ?? m.displayName}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="truncate font-display text-xl leading-tight tracking-wide text-bone">
                    {m.displayName}
                    {m.isMe ? ` (${t("youBadge")})` : ""}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest",
                      statusTone(m.status),
                    )}
                  >
                    {t(`status.${m.status}`)}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-bone/90">
                  {m.vehicleSnapshot ? m.vehicleSnapshot.label : t("noVehicleSelected")}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-ash tabular-nums">
                  {m.headingDeg !== null && (
                    <span>
                      {cardinalDirection(m.headingDeg)} {Math.round(m.headingDeg)}°
                    </span>
                  )}
                  {m.routeProgressM !== null && (
                    <span className="text-acid">{formatNavDistance(m.routeProgressM)}</span>
                  )}
                  {m.status === "off_route" && m.offRouteDistanceM !== null && (
                    <span className="text-signal">
                      {t("offRouteMeters", { dist: formatNavDistance(m.offRouteDistanceM) })}
                    </span>
                  )}
                  {m.status === "behind" && m.lagBehindM !== null && (
                    <span className="text-signal">
                      {t("behindMeters", { dist: formatNavDistance(m.lagBehindM) })}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Self-contained Live Session Roster panel for `/sessions/[id]` and `/sessions/joined/[id]`.
 * Only activates for authorized members while the session is open/full/in_progress and before ends_at.
 */
export function SessionRosterPanel({
  sessionId,
  active,
  plannedRouteCoords = null,
}: {
  sessionId: string;
  active: boolean;
  plannedRouteCoords?: readonly [number, number][] | null;
}) {
  const t = useTranslations("liveSession");
  const live = useLiveSession({ sessionId, enabled: active, plannedRouteCoords });
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  if (!active || live.unauthorized) return null;

  const selectedMember = live.members.find((m) => m.userId === selectedUserId) ?? null;

  return (
    <section aria-label={t("rosterSectionTitle")} className="space-y-3 border border-line bg-graphite/60 p-4">
      <div className="space-y-1">
        <h2 className="font-display text-2xl tracking-wide text-bone">{t("rosterSectionTitle")}</h2>
        <p className="text-xs text-ash">{t("rosterPrivacyNote")}</p>
      </div>

      {live.recentAlerts.length > 0 && (
        <div role="alert" className="space-y-1.5">
          {live.recentAlerts.map((alert, i) => (
            <div
              key={`${alert.participantUserId}-${alert.kind}-${alert.detectedAtMs}`}
              className="flex items-center justify-between gap-2 border border-signal bg-obsidian px-3 py-2 text-xs text-signal"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle size={14} aria-hidden />
                <span>
                  {alert.kind === "off_route"
                    ? t("alert.offRoute", {
                        name: alert.participantName,
                        dist: formatNavDistance(alert.distanceM),
                      })
                    : t("alert.behind", {
                        name: alert.participantName,
                        dist: formatNavDistance(alert.distanceM),
                      })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => live.dismissAlert(i)}
                aria-label={t("dismissAlert")}
                className="text-ash hover:text-bone"
              >
                <X size={13} aria-hidden />
              </button>
            </div>
          ))}
        </div>
      )}

      <SessionRosterList
        members={live.members}
        loading={live.loading}
        failed={live.failed}
        realtimeConnected={live.realtimeConnected}
        selectedUserId={selectedUserId}
        onSelect={(m) => setSelectedUserId((curr) => (curr === m.userId ? null : m.userId))}
        onRefresh={() => void live.refreshRoster()}
        navigateHref={`/navigate?session=${sessionId}`}
      />

      {selectedMember && (
        <ParticipantDetailCard member={selectedMember} onClose={() => setSelectedUserId(null)} />
      )}
    </section>
  );
}
