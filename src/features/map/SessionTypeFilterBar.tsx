"use client";

import { useState } from "react";
import { Info, Lock, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { RACE_KINDS, RIDE_KINDS, type SessionKind } from "@/features/sessions/lifecycle";
import {
  ALL_VISUAL_IDENTITIES,
  SESSION_VISUAL_IDENTITY,
} from "@/features/sessions/visualIdentity";

export type MapTypeFilterValue = "all" | "ride" | "compete" | SessionKind;

export function SessionTypeFilterBar({
  value,
  onChange,
  countsByKind,
}: {
  value: MapTypeFilterValue;
  onChange: (next: MapTypeFilterValue) => void;
  countsByKind: ReadonlyMap<SessionKind, number>;
}) {
  const t = useTranslations();
  const [legendOpen, setLegendOpen] = useState(false);

  const chipCls =
    "rm-press inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 border px-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] shadow-md backdrop-blur-md transition-colors";

  return (
    <div className="pointer-events-auto flex w-full flex-col items-start gap-1.5">
      <div
        role="group"
        aria-label={t("map.typeFilterLabel")}
        data-testid="map-session-type-filters"
        className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pr-2"
      >
        <button
          type="button"
          aria-pressed={value === "all"}
          onClick={() => onChange("all")}
          className={cn(
            chipCls,
            value === "all"
              ? "border-bone bg-bone text-obsidian"
              : "border-line bg-obsidian/92 text-bone hover:border-ash",
          )}
        >
          {t("map.typeFilterAll")}
        </button>
        <button
          type="button"
          aria-pressed={value === "ride"}
          onClick={() => onChange(value === "ride" ? "all" : "ride")}
          className={cn(
            chipCls,
            value === "ride"
              ? "border-acid bg-acid text-obsidian"
              : "border-line bg-obsidian/92 text-acid hover:border-acid",
          )}
        >
          {t("sessions.group.ride")}
        </button>
        <button
          type="button"
          aria-pressed={value === "compete"}
          onClick={() => onChange(value === "compete" ? "all" : "compete")}
          className={cn(
            chipCls,
            value === "compete"
              ? "border-signal bg-signal text-obsidian"
              : "border-line bg-obsidian/92 text-signal hover:border-signal",
          )}
        >
          {t("sessions.group.compete")}
        </button>

        {ALL_VISUAL_IDENTITIES.map((v) => {
          const Icon = v.Icon;
          const active = value === v.kind;
          const count = countsByKind.get(v.kind) ?? 0;
          return (
            <button
              key={v.kind}
              type="button"
              aria-pressed={active}
              data-filter-kind={v.kind}
              onClick={() => onChange(active ? "all" : v.kind)}
              className={chipCls}
              style={{
                borderColor: active ? v.hex : "var(--color-line)",
                backgroundColor: active ? v.hex : "rgba(16, 17, 20, 0.94)",
                color: active ? v.fgOnHex : "#F2F2F2",
              }}
            >
              <Icon
                size={12}
                strokeWidth={2.25}
                style={{ color: active ? v.fgOnHex : v.hex }}
                aria-hidden
              />
              <span>{t(`sessions.kind.${v.kind}`)}</span>
              {count > 0 && (
                <span
                  className="ml-0.5 px-1 font-mono text-[9px] tabular-nums"
                  style={{
                    backgroundColor: active ? "rgba(16,17,20,0.22)" : "rgba(242,242,242,0.1)",
                    color: active ? v.fgOnHex : "#F2F2F2",
                  }}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          aria-expanded={legendOpen}
          data-testid="map-legend-toggle"
          onClick={() => setLegendOpen((o) => !o)}
          className={cn(
            chipCls,
            legendOpen
              ? "border-bone bg-graphite text-bone"
              : "border-line bg-obsidian/92 text-ash hover:border-bone hover:text-bone",
          )}
        >
          <Info size={12} aria-hidden />
          <span>{t("map.legendToggle")}</span>
        </button>
      </div>

      {legendOpen && (
        <section
          aria-label={t("map.legendTitle")}
          data-testid="map-legend-panel"
          className="rm-dropdown-in rm-hud-panel w-full max-w-md border border-line bg-obsidian/96 p-3 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between border-b border-line pb-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-bone">
              {t("map.legendTitle")}
            </span>
            <button
              type="button"
              onClick={() => setLegendOpen(false)}
              aria-label={t("map.legendClose")}
              className="flex min-h-8 min-w-8 items-center justify-center border border-line bg-graphite text-ash hover:text-bone"
            >
              <X size={14} aria-hidden />
            </button>
          </div>

          <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-acid">
                {t("sessions.group.ride")}
              </p>
              <ul className="space-y-1">
                {RIDE_KINDS.map((k) => {
                  const v = SESSION_VISUAL_IDENTITY[k];
                  const Icon = v.Icon;
                  return (
                    <li key={k} className="flex items-center gap-2 text-xs text-bone">
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center border"
                        style={{
                          borderColor: v.hex,
                          backgroundColor: v.hex,
                          color: v.fgOnHex,
                        }}
                      >
                        <Icon size={12} strokeWidth={2.25} aria-hidden />
                      </span>
                      <span>{t(`sessions.kind.${k}`)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="space-y-1.5">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-signal">
                {t("sessions.group.compete")}
              </p>
              <ul className="space-y-1">
                {RACE_KINDS.map((k) => {
                  const v = SESSION_VISUAL_IDENTITY[k];
                  const Icon = v.Icon;
                  return (
                    <li key={k} className="flex items-center gap-2 text-xs text-bone">
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center border"
                        style={{
                          borderColor: v.hex,
                          backgroundColor: v.hex,
                          color: v.fgOnHex,
                        }}
                      >
                        <Icon size={12} strokeWidth={2.25} aria-hidden />
                      </span>
                      <span>{t(`sessions.kind.${k}`)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          <div className="mt-3 border-t border-line pt-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ash">
              {t("map.legendAvailabilityTitle")}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-bone">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-acid" aria-hidden />
                {t("sessions.availability.open")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-signal" aria-hidden />
                {t("sessions.availability.full")}
              </span>
              <span className="inline-flex items-center gap-1.5 text-ash">
                <Lock size={10} aria-hidden />
                {t("sessions.availability.closed")}
              </span>
              <span className="inline-flex items-center gap-1.5 text-signal">
                <span className="font-bold">!</span>
                {t("sessions.availability.frozen")}
              </span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
