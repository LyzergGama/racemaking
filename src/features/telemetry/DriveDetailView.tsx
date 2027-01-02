"use client";

import Link from "next/link";
import { AlertTriangle, ArrowLeft, Gauge, ShieldAlert, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataRow, StatusPill, TechLabel } from "@/components/ui";
import type { MapProviderConfig } from "@/lib/map/provider";
import { formatInZone } from "@/lib/time/zones";
import { RouteView } from "@/features/routes/RouteView";
import { deleteDriveAction } from "./actions";
import {
  formatDriveDistance,
  formatDriveDuration,
  formatLeanAngle,
  formatSpeedValue,
  formatSplitSeconds,
  type DriveRecordingDetail,
} from "./types";

function MetricTile({
  label,
  value,
  sublabel,
  accent = "bone",
}: {
  label: string;
  value: string;
  sublabel?: string;
  accent?: "bone" | "acid" | "signal";
}) {
  const valueCls =
    accent === "acid" ? "text-acid" : accent === "signal" ? "text-signal" : "text-bone";
  return (
    <div className="border border-line bg-obsidian/80 p-3">
      <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ash">{label}</div>
      <div className={`mt-1 font-display text-3xl leading-none tracking-wide tabular-nums ${valueCls}`}>
        {value}
      </div>
      {sublabel && <div className="mt-1 font-mono text-[10px] text-ash">{sublabel}</div>}
    </div>
  );
}

export function DriveDetailView({
  drive,
  provider,
}: {
  drive: DriveRecordingDetail;
  provider: MapProviderConfig | null;
}) {
  const t = useTranslations("telemetry");

  return (
    <article className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link
        href="/drives"
        className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"
      >
        <ArrowLeft size={16} aria-hidden />
        <span>{t("history.back")}</span>
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-acid">
            <Gauge size={14} aria-hidden />
            <span>{t("badgeDriveTelemetry")}</span>
          </span>
          <StatusPill>{t(`status.${drive.status}`)}</StatusPill>
        </div>
        <h1 className="break-words font-display text-4xl leading-none tracking-wide md:text-5xl">
          {drive.title}
        </h1>
        <p className="font-mono text-xs text-ash">
          {formatInZone(drive.started_at, "WIB")} → {formatInZone(drive.ended_at, "WIB")}
          {drive.vehicle_snapshot ? ` · ${drive.vehicle_snapshot.label}` : ""}
        </p>
        <div className="stripe" aria-hidden />
      </header>

      {/* Closed-course & controlled environment safety notice */}
      <div role="note" className="flex items-start gap-2.5 border border-signal/70 bg-graphite p-3 text-xs">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />
        <p className="text-ash">{t("safetyDisclaimer")}</p>
      </div>

      {/* Primary summary metrics */}
      <section aria-label={t("section.overview")} className="space-y-2">
        <h2 className="font-display text-2xl">{t("section.overview")}</h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <MetricTile label={t("metric.distance")} value={formatDriveDistance(drive.distance_m)} />
          <MetricTile label={t("metric.duration")} value={formatDriveDuration(drive.duration_ms)} />
          <MetricTile label={t("metric.avgSpeed")} value={formatSpeedValue(drive.avg_speed_kmh)} />
          <MetricTile
            label={t("metric.topSpeed")}
            value={formatSpeedValue(drive.top_speed_kmh)}
            accent="acid"
          />
        </div>
      </section>

      {/* Acceleration & distance segment performance */}
      <section aria-label={t("section.splits")} className="space-y-2">
        <h2 className="font-display text-2xl">{t("section.splits")}</h2>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          <MetricTile
            label={t("metric.zeroToHundred")}
            value={formatSplitSeconds(drive.zero_to_hundred_ms)}
            accent="signal"
          />
          <MetricTile label={t("metric.best100m")} value={formatSplitSeconds(drive.best_100m_ms)} />
          <MetricTile label={t("metric.best200m")} value={formatSplitSeconds(drive.best_200m_ms)} />
          <MetricTile label={t("metric.best400m")} value={formatSplitSeconds(drive.best_400m_ms)} />
          <MetricTile label={t("metric.best1000m")} value={formatSplitSeconds(drive.best_1000m_ms)} />
        </div>
      </section>

      {/* Estimated lean angles — explicitly labeled as estimates with sensor method */}
      <section aria-label={t("section.lean")} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{t("section.lean")}</h2>
          <span className="border border-line bg-obsidian px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
            {t("estimateBadge")} · {t(`leanMethod.${drive.lean_estimation_method}`)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <MetricTile
            label={t("metric.leanLeft")}
            value={formatLeanAngle(drive.max_lean_left_deg)}
            sublabel={t("estimateSublabel")}
          />
          <MetricTile
            label={t("metric.leanRight")}
            value={formatLeanAngle(drive.max_lean_right_deg)}
            sublabel={t("estimateSublabel")}
          />
        </div>
      </section>

      {/* Recorded route map visualization */}
      {drive.route_geometry && drive.route_geometry.coordinates.length >= 2 && (
        <section aria-label={t("section.routeMap")} className="space-y-2">
          <h2 className="font-display text-2xl">{t("section.routeMap")}</h2>
          {provider ? (
            <div className="h-72 w-full overflow-hidden border border-line bg-obsidian">
              <RouteView provider={provider} coordinates={drive.route_geometry.coordinates} />
            </div>
          ) : (
            <p className="border border-line bg-graphite p-3 text-xs text-ash">{t("mapUnavailable")}</p>
          )}
        </section>
      )}

      {/* Telemetry quality & sensor honesty disclosure */}
      <section aria-label={t("section.quality")} className="space-y-1 border border-line bg-graphite/60 p-4">
        <TechLabel>{t("section.quality")}</TechLabel>
        <DataRow
          k={t("quality.samples")}
          v={t("quality.samplesValue", {
            valid: drive.valid_sample_count,
            total: drive.gps_sample_count,
            rejected: drive.rejected_sample_count,
          })}
        />
        <DataRow
          k={t("quality.imu")}
          v={
            !drive.imu_supported
              ? t("quality.imuUnsupported")
              : drive.imu_permission_granted
                ? t("quality.imuGranted")
                : t("quality.imuDenied")
          }
        />
        {drive.paused_ms > 0 && (
          <DataRow k={t("quality.paused")} v={formatDriveDuration(drive.paused_ms)} />
        )}
        {drive.quality_notes.length > 0 && (
          <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs text-ash">
            {drive.quality_notes.map((note) => (
              <li key={note} className="flex items-center gap-1.5">
                <AlertTriangle size={12} className="shrink-0 text-signal" aria-hidden />
                <span>{t.has(`qualityNote.${note}`) ? t(`qualityNote.${note}`) : note}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-ash">{t("privacyOwnerOnly")}</p>
      </section>

      <div className="flex justify-end border-t border-line pt-4">
        <form action={deleteDriveAction}>
          <input type="hidden" name="driveId" value={drive.id} />
          <button
            type="submit"
            className="rm-press inline-flex min-h-11 cursor-pointer items-center gap-2 border border-signal px-4 font-mono text-xs uppercase tracking-wider text-signal hover:bg-signal hover:text-obsidian"
          >
            <Trash2 size={14} aria-hidden />
            <span>{t("history.delete")}</span>
          </button>
        </form>
      </div>
    </article>
  );
}
