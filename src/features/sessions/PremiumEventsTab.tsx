"use client";

import { useCallback, useEffect, useState } from "react";
import { Globe, Lock, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataRow, EmptyState, StatusPill } from "@/components/ui";
import { backendConfigured } from "@/lib/env";
import { formatInZone } from "@/lib/time/zones";
import {
  fetchGlobalPremiumEvents,
  type GlobalPremiumSession,
} from "@/features/map/discovery/premium";
import { JoinPanel } from "@/features/participation/JoinPanel";
import { CategoryChips, SessionStatusBadge } from "./StatusBadge";

export function PremiumEventsTab({ enabled = backendConfigured }: { enabled?: boolean }) {
  const t = useTranslations("sessions.premium");
  const d = useTranslations("discovery");
  const [sessions, setSessions] = useState<GlobalPremiumSession[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setFailed(false);
    const res = await fetchGlobalPremiumEvents({ sort: "starts_at" });
    setLoading(false);
    if (res.failed) {
      setFailed(true);
      return;
    }
    setSessions(res.sessions);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetchGlobalPremiumEvents({ sort: "starts_at" }).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (res.failed) {
        setFailed(true);
        return;
      }
      setFailed(false);
      setSessions(res.sessions);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return (
    <section aria-label={t("heading")} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border border-signal/50 bg-graphite p-3">
        <div className="flex items-start gap-2.5">
          <Globe size={18} className="mt-0.5 shrink-0 text-signal" aria-hidden />
          <div>
            <p className="font-display text-xl tracking-wide text-bone">{t("heading")}</p>
            <p className="text-xs text-ash">{t("globalHint")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={!enabled || loading}
          className="rm-press inline-flex min-h-10 items-center gap-1.5 border border-line bg-obsidian px-3 font-mono text-xs uppercase tracking-wider text-bone hover:border-signal disabled:opacity-40"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : undefined} aria-hidden />
          <span>{t("refresh")}</span>
        </button>
      </div>

      <div role="note" className="flex items-center gap-2 border border-line bg-obsidian/80 px-3 py-2 text-xs text-ash">
        <Lock size={13} className="shrink-0 text-signal" aria-hidden />
        <span>{t("paymentDisabledNotice")}</span>
      </div>

      {!enabled && <p className="text-xs text-ash">{d("inactive")}</p>}

      {failed && (
        <div role="alert" className="border border-signal bg-graphite p-4 text-sm">
          <p>{t("loadFailed")}</p>
        </div>
      )}

      {!loading && !failed && enabled && sessions.length === 0 && (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      )}

      {sessions.length > 0 && (
        <ul className="space-y-3">
          {sessions.map((s) => {
            const expanded = openId === s.id;
            return (
              <li
                key={s.id}
                className="rm-hud-panel space-y-3 border-l-4 p-4"
                style={{ borderLeftColor: "#FBBF24" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CategoryChips
                    category={s.category}
                    sessionKind="premium_event"
                    paymentStatus={s.paymentStatus}
                  />
                  <SessionStatusBadge status={s.status} />
                </div>
                <div className="space-y-1">
                  <DataRow k={d("rowStart")} v={formatInZone(s.startsAt, "WIB")} />
                  <DataRow k={d("rowPlace")} v={s.venueName ?? d("approxArea")} />
                  <DataRow
                    k={d("rowVehicle")}
                    v={s.vehicleKind ? d(`vehicle.${s.vehicleKind}`) : d("vehicleAny")}
                  />
                  <DataRow k={d("rowCapacity")} v={String(s.capacity)} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusPill>{t("paymentComingSoonShort")}</StatusPill>
                  <button
                    type="button"
                    onClick={() => setOpenId(expanded ? null : s.id)}
                    className="rm-press min-h-10 border border-signal bg-signal px-3.5 font-display text-base tracking-wide text-obsidian"
                  >
                    {expanded ? t("hideDetails") : t("details")}
                  </button>
                </div>
                {expanded && (
                  <JoinPanel
                    sessionId={s.id}
                    sessionStatus={s.status}
                    acceptsRequests={s.acceptsRequests}
                    capacity={s.capacity}
                    requiredVehicleKind={s.vehicleKind}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
