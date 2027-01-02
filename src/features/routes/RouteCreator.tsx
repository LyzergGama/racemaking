"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, PencilLine, Route as RouteIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { NavigationApiClient } from "@/features/navigation/client";
import type { PlaceSearchFetcher } from "@/features/search/client";
import { AtoBRouteBuilder } from "./AtoBRouteBuilder";
import { RouteEditor } from "./RouteEditor";
import type { RouteOriginLocationReader } from "./location";

export type RouteCreationMethod = "manual" | "a_to_b";

export type RouteCreatorProps = {
  provider: MapProviderConfig;
  initialMethod?: RouteCreationMethod;
  routeClient?: NavigationApiClient;
  locationReader?: RouteOriginLocationReader;
  placeSearchFetcher?: PlaceSearchFetcher;
};

/**
 * Unified "Add New Route" experience exposing both creation methods cleanly:
 * - Method A (Manual): preserves the existing TerraDraw manual waypoint builder (`RouteEditor`).
 * - Method B (A to B): generates a routed path via `/api/navigation/route` + `GlobalPlaceSearch` (`AtoBRouteBuilder`).
 * Both methods persist through the exact same `createRoute` server action and `public.routes` schema.
 */
export function RouteCreator({
  provider,
  initialMethod = "manual",
  routeClient,
  locationReader,
  placeSearchFetcher,
}: RouteCreatorProps) {
  const t = useTranslations("routes");
  const [method, setMethod] = useState<RouteCreationMethod>(initialMethod);

  const methodHeader = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-2xl tracking-wide text-bone">{t("new")}</h1>
        <Link
          href="/routes"
          className="inline-flex min-h-8 items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-ash hover:text-bone"
        >
          <ArrowLeft size={12} aria-hidden />
          <span>{t("title")}</span>
        </Link>
      </div>

      <div
        role="tablist"
        aria-label={t("methodLabel")}
        className="grid grid-cols-2 border border-line bg-obsidian p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={method === "manual"}
          data-testid="route-method-manual"
          onClick={() => setMethod("manual")}
          className={cn(
            "rm-press flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-center transition-colors",
            method === "manual"
              ? "bg-signal text-obsidian rm-glow-signal"
              : "text-bone hover:bg-graphite",
          )}
        >
          <span className="inline-flex items-center gap-1.5 font-display text-lg leading-none tracking-[0.06em]">
            <PencilLine size={14} aria-hidden />
            {t("methods.manual")}
          </span>
          <span
            className={cn(
              "font-mono text-[9px] leading-tight",
              method === "manual" ? "text-obsidian/80" : "text-ash",
            )}
          >
            {t("methods.manualDesc")}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={method === "a_to_b"}
          data-testid="route-method-atob"
          onClick={() => setMethod("a_to_b")}
          className={cn(
            "rm-press flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 px-2 py-1.5 text-center transition-colors",
            method === "a_to_b"
              ? "bg-acid text-obsidian rm-glow-acid"
              : "text-bone hover:bg-graphite",
          )}
        >
          <span className="inline-flex items-center gap-1.5 font-display text-lg leading-none tracking-[0.06em]">
            <RouteIcon size={14} aria-hidden />
            {t("methods.aToB")}
          </span>
          <span
            className={cn(
              "font-mono text-[9px] leading-tight",
              method === "a_to_b" ? "text-obsidian/80" : "text-ash",
            )}
          >
            {t("methods.aToBDesc")}
          </span>
        </button>
      </div>
    </div>
  );

  if (method === "a_to_b") {
    return (
      <AtoBRouteBuilder
        provider={provider}
        headerSlot={methodHeader}
        routeClient={routeClient}
        locationReader={locationReader}
        placeSearchFetcher={placeSearchFetcher}
      />
    );
  }

  return <RouteEditor provider={provider} headerSlot={methodHeader} />;
}
