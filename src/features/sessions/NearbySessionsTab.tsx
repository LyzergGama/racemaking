"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { RefreshCw, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAppShellState } from "@/components/AppShellState";
import { Button, EmptyState, TechLabel } from "@/components/ui";
import { cn } from "@/lib/cn";
import { backendConfigured } from "@/lib/env";
import { DiscoveryFilters } from "@/features/map/DiscoveryFilters";
import { LocatingNotice, LocationRequiredNotice } from "@/features/map/LocationRequiredNotice";
import { compareSessions } from "@/features/map/discovery/spots";
import {
  DISCOVERY_SORTS,
  activeFilterCount,
  type DiscoveryFilters as Filters,
  type DiscoverySort,
} from "@/features/map/discovery/types";
import { useNearbyDiscovery, type UseNearbyDiscoveryOptions } from "@/features/map/discovery/useDiscovery";
import type { JoinReadClient } from "@/features/participation/useMyJoinRequests";
import { NearbySessionCard } from "./NearbySessionCard";

/**
 * Nearby tab for /sessions (ADR 0018).
 * Uses the exact same one-shot GPS origin, fixed 100 km radius, public.sessions_nearby RPC, filters, sorting,
 * frozen joinability handling, and fail-closed location-required state as /map.
 */
export function NearbySessionsTab({
  discoveryOptions,
  getJoinClient,
  enabled = backendConfigured,
}: {
  discoveryOptions?: UseNearbyDiscoveryOptions;
  getJoinClient?: () => JoinReadClient;
  enabled?: boolean;
}) {
  const t = useTranslations("discovery");
  const m = useTranslations("map");
  const st = useTranslations("sessions");
  const filtersId = useId();
  const shellStore = useAppShellState();
  const [initialNearby] = useState(() => shellStore.getNearbyMemory());
  const [filters, setFiltersState] = useState<Filters>(initialNearby.filters);
  const [sort, setSortState] = useState<DiscoverySort>(initialNearby.sort);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const setFilters = useCallback(
    (next: Filters) => {
      setFiltersState(next);
      shellStore.patchNearbyMemory({ filters: next });
    },
    [shellStore],
  );

  const setSort = useCallback(
    (next: DiscoverySort) => {
      setSortState(next);
      shellStore.patchNearbyMemory({ sort: next });
    },
    [shellStore],
  );

  useEffect(() => {
    if (!filtersOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFiltersOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filtersOpen]);

  const { originState, state, refreshLocation, retryLocation, retryDiscovery } = useNearbyDiscovery(
    filters,
    sort,
    enabled,
    discoveryOptions,
  );

  const sessions = useMemo(
    () => (state.result ? [...state.result.sessions].sort((a, b) => compareSessions(a, b, sort)) : []),
    [state.result, sort],
  );
  const nFilters = activeFilterCount(filters);
  const locating = originState.status === "locating";
  const locationReady = originState.status === "ready";
  const empty = locationReady && state.status === "ready" && state.result !== null && sessions.length === 0;

  return (
    <section aria-label={st("nearby.heading")} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto sm:flex-wrap">
          <span className="inline-flex min-h-11 shrink-0 items-center border border-signal/60 bg-graphite px-3 font-mono text-[11px] uppercase tracking-widest text-bone">
            {m("radiusBadge")}
          </span>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            disabled={!enabled}
            onClick={() => setFiltersOpen((o) => !o)}
            className={cn(
              "rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 border bg-graphite px-3 text-sm text-bone hover:border-ash disabled:cursor-not-allowed disabled:opacity-40",
              filtersOpen || nFilters > 0 ? "border-signal text-signal" : "border-line",
            )}
          >
            <SlidersHorizontal size={16} aria-hidden />
            <span>
              {m("filter")}
              {nFilters > 0 ? ` (${nFilters})` : ""}
            </span>
          </button>
          <button
            type="button"
            disabled={!enabled || locating}
            onClick={refreshLocation}
            className="rm-press inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 border border-line bg-graphite px-3 text-sm text-bone hover:border-ash disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw size={16} aria-hidden className={locating ? "animate-spin" : undefined} />
            <span>{locating ? m("refreshingLocation") : m("refreshLocation")}</span>
          </button>
        </div>

        {locationReady && (
          <div className="flex items-center gap-2">
            <TechLabel>{t("fSort")}</TechLabel>
            <div role="group" aria-label={t("fSort")} className="flex gap-1">
              {DISCOVERY_SORTS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  aria-pressed={sort === opt}
                  onClick={() => setSort(opt)}
                  className={cn(
                    "rm-press min-h-11 cursor-pointer border px-3 font-mono text-[11px] uppercase tracking-wider",
                    sort === opt ? "border-signal bg-graphite text-signal" : "border-line text-ash hover:text-bone",
                  )}
                >
                  {t(`sort.${opt}`)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {enabled && filtersOpen && (
        <div className="rm-dropdown-in">
          <DiscoveryFilters id={filtersId} filters={filters} onChange={setFilters} sort={sort} onSortChange={setSort} />
        </div>
      )}

      {!enabled && <p className="text-sm text-ash">{t("inactive")}</p>}

      {enabled && locating && <LocatingNotice />}

      {enabled && originState.status === "error" && (
        <LocationRequiredNotice reason={originState.reason} onRetry={retryLocation} />
      )}

      {enabled && locationReady && (
        <div className="space-y-3" aria-busy={state.status === "loading"}>
          {state.status === "loading" && (
            <p role="status" className="font-mono text-xs uppercase tracking-widest text-ash">
              {state.retrying ? t("retrying") : t("loading")}
            </p>
          )}

          {state.status === "error" && (
            <div role="alert" className="border border-signal bg-graphite p-4 text-sm">
              <p>{state.error === "forbidden" ? t("errorForbidden") : t("error")}</p>
              <Button type="button" className="mt-3" onClick={retryDiscovery}>
                {t("retry")}
              </Button>
            </div>
          )}

          {state.result?.truncated && (
            <p role="status" className="border border-line bg-graphite px-3 py-2 text-xs text-ash">
              {t("truncated")}
            </p>
          )}

          {empty && <EmptyState title={t("empty")} hint={t("emptyHint")} />}

          {sessions.length > 0 && (
            <>
              <p className="font-mono text-xs uppercase tracking-widest text-ash">
                {st("nearby.count", { n: sessions.length })}
              </p>
              <ul className="space-y-3">
                {sessions.map((s) => (
                  <NearbySessionCard key={s.id} session={s} getJoinClient={getJoinClient} />
                ))}
              </ul>
            </>
          )}

          <p className="font-mono text-[11px] text-ash">{t("radiusNote")}</p>
        </div>
      )}
    </section>
  );
}
