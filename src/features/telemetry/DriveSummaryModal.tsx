"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Gauge, Loader2, ShieldAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  formatDriveDistance,
  formatDriveDuration,
  formatLeanAngle,
  formatSpeedValue,
  formatSplitSeconds,
  type DriveTelemetrySummary,
} from "./types";

export function DriveSummaryModal({
  summary,
  saving,
  savedDriveId,
  saveError,
  onSave,
  onClose,
}: {
  summary: DriveTelemetrySummary;
  saving: boolean;
  savedDriveId: string | null;
  saveError: string | null;
  onSave: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("telemetry");

  return (
    <div
      role="dialog"
      aria-label={t("summaryModalTitle")}
      data-testid="drive-summary-modal"
      className="fixed inset-0 z-40 flex items-end justify-center bg-obsidian/80 p-3 backdrop-blur-sm md:items-center md:p-6"
    >
      <div className="rm-sheet-enter rm-hud-panel rm-hud-brackets rm-hud-brackets-acid max-h-[88vh] w-full max-w-xl overflow-y-auto border-2 border-acid bg-graphite p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-acid">
              <Gauge size={13} aria-hidden />
              <span>{t("summaryModalTitle")}</span>
            </div>
            <h2 className="mt-0.5 truncate font-display text-3xl tracking-wide text-bone">
              {summary.title}
            </h2>
            <p className="font-mono text-[11px] uppercase tracking-wider text-ash">
              {t(`status.${summary.status}`)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeSummary")}
            className="rm-press flex min-h-9 min-w-9 items-center justify-center border border-line bg-obsidian text-ash hover:text-bone"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="border border-line bg-obsidian p-2.5">
            <div className="font-mono text-[10px] uppercase text-ash">{t("metric.distance")}</div>
            <div className="font-display text-2xl text-bone tabular-nums">
              {formatDriveDistance(summary.distance_m)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2.5">
            <div className="font-mono text-[10px] uppercase text-ash">{t("metric.duration")}</div>
            <div className="font-display text-2xl text-bone tabular-nums">
              {formatDriveDuration(summary.duration_ms)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2.5">
            <div className="font-mono text-[10px] uppercase text-ash">{t("metric.avgSpeed")}</div>
            <div className="font-display text-2xl text-bone tabular-nums">
              {formatSpeedValue(summary.avg_speed_kmh)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2.5">
            <div className="font-mono text-[10px] uppercase text-ash">{t("metric.topSpeed")}</div>
            <div className="font-display text-2xl text-acid tabular-nums">
              {formatSpeedValue(summary.top_speed_kmh)}
            </div>
          </div>
        </div>

        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
          <div className="border border-line bg-obsidian p-2">
            <div className="font-mono text-[9px] uppercase text-ash">{t("metric.zeroToHundred")}</div>
            <div className="font-display text-xl text-signal tabular-nums">
              {formatSplitSeconds(summary.zero_to_hundred_ms)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2">
            <div className="font-mono text-[9px] uppercase text-ash">{t("metric.best100m")}</div>
            <div className="font-display text-xl text-bone tabular-nums">
              {formatSplitSeconds(summary.best_100m_ms)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2">
            <div className="font-mono text-[9px] uppercase text-ash">{t("metric.best200m")}</div>
            <div className="font-display text-xl text-bone tabular-nums">
              {formatSplitSeconds(summary.best_200m_ms)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2">
            <div className="font-mono text-[9px] uppercase text-ash">{t("metric.best400m")}</div>
            <div className="font-display text-xl text-bone tabular-nums">
              {formatSplitSeconds(summary.best_400m_ms)}
            </div>
          </div>
          <div className="border border-line bg-obsidian p-2">
            <div className="font-mono text-[9px] uppercase text-ash">{t("metric.best1000m")}</div>
            <div className="font-display text-xl text-bone tabular-nums">
              {formatSplitSeconds(summary.best_1000m_ms)}
            </div>
          </div>
        </div>

        <div className="mt-2 border border-line bg-obsidian p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-ash">
              {t("section.lean")}
            </span>
            <span className="border border-signal/60 px-1.5 py-0.5 font-mono text-[9px] uppercase text-signal">
              {t("estimateBadge")} · {t(`leanMethod.${summary.lean_estimation_method}`)}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
            <div>
              <span className="text-ash">{t("metric.leanLeft")}: </span>
              <span className="text-bone">{formatLeanAngle(summary.max_lean_left_deg)}</span>
            </div>
            <div>
              <span className="text-ash">{t("metric.leanRight")}: </span>
              <span className="text-bone">{formatLeanAngle(summary.max_lean_right_deg)}</span>
            </div>
          </div>
        </div>

        <div role="note" className="mt-3 flex items-start gap-2 border border-line bg-obsidian/80 p-2.5 text-[11px] text-ash">
          <ShieldAlert size={14} className="mt-0.5 shrink-0 text-signal" aria-hidden />
          <span>{t("safetyDisclaimer")}</span>
        </div>

        {saveError && (
          <p role="alert" className="mt-2 flex items-center gap-1.5 border border-signal bg-obsidian p-2.5 text-xs text-signal">
            <AlertTriangle size={14} aria-hidden />
            <span>{t(saveError)}</span>
          </p>
        )}

        {savedDriveId && (
          <p role="status" className="mt-2 flex items-center gap-1.5 border border-acid bg-obsidian p-2.5 text-xs text-acid">
            <CheckCircle2 size={14} aria-hidden />
            <span>{t("savedSuccess")}</span>
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {savedDriveId ? (
            <Link
              href={`/drives/${savedDriveId}`}
              className="rm-press inline-flex min-h-11 items-center border border-acid bg-acid px-4 font-display text-lg tracking-wider text-obsidian"
            >
              {t("openSavedDrive")}
            </Link>
          ) : (
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              data-testid="drive-summary-save"
              className="rm-press inline-flex min-h-11 cursor-pointer items-center gap-2 border border-acid bg-acid px-4 font-display text-lg tracking-wider text-obsidian disabled:opacity-40"
            >
              {saving && <Loader2 size={14} className="animate-spin" aria-hidden />}
              <span>{saving ? t("saving") : t("saveToHistory")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rm-press min-h-11 cursor-pointer border border-line bg-obsidian px-4 font-mono text-xs uppercase tracking-wider text-ash hover:text-bone"
          >
            {t("closeSummary")}
          </button>
        </div>
      </div>
    </div>
  );
}
