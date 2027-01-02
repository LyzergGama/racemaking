"use client";

import { useEffect, useId, useRef } from "react";
import {
  AlertTriangle,
  Building2,
  Crosshair,
  Flag,
  Globe,
  Loader2,
  MapPin,
  RefreshCw,
  Route,
  Search,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import type { PlaceSearchFetcher } from "./client";
import type { PlaceCategory, PlaceSearchErrorCode, PlaceSearchResult } from "./types";
import { usePlaceSearch, type PlaceSearchProximity } from "./usePlaceSearch";

function PlaceCategoryIcon({ category }: { category?: PlaceCategory }) {
  switch (category) {
    case "circuit":
      return <Flag size={16} className="mt-0.5 shrink-0 text-acid" aria-hidden />;
    case "street":
      return <Route size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />;
    case "city":
    case "district":
    case "region":
    case "neighborhood":
      return <Building2 size={16} className="mt-0.5 shrink-0 text-ash" aria-hidden />;
    case "country":
      return <Globe size={16} className="mt-0.5 shrink-0 text-ash" aria-hidden />;
    case "coordinates":
      return <Crosshair size={16} className="mt-0.5 shrink-0 text-acid" aria-hidden />;
    case "poi":
    case "address":
    default:
      return <MapPin size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />;
  }
}

function errorKey(code: PlaceSearchErrorCode): string {
  switch (code) {
    case "geocoder_not_configured":
      return "err.notConfigured";
    case "rate_limited":
      return "err.rateLimited";
    case "network_error":
      return "err.network";
    case "invalid_request":
      return "err.invalid";
    case "provider_unavailable":
    default:
      return "err.unavailable";
  }
}

export type GlobalPlaceSearchProps = {
  /** Called when the user picks a search result. */
  onSelect: (place: PlaceSearchResult) => void;
  /** Optional callback when the user clears the search input. */
  onClear?: () => void;
  /** Optional passive proximity bias from already-acquired in-memory GPS (never prompts for GPS). */
  proximity?: PlaceSearchProximity;
  /** Visual presentation preset. */
  variant?: "map-overlay" | "inline";
  /** Accessible input label. Defaults to translated global place search label. */
  label?: string;
  /** Input placeholder text. */
  placeholder?: string;
  /** Controlled initial text shown in the input (e.g., restored selected place name). */
  initialQuery?: string;
  /** Whether to show an explicit Search button alongside the input. */
  showSubmitButton?: boolean;
  /** Optional limit (1..8, defaults to 6). */
  limit?: number;
  /** Debounce interval in ms (defaults to 260). */
  debounceMs?: number;
  /** Optional extra classes on root container. */
  className?: string;
  /** Optional injectable search fetcher for testing or custom endpoints. */
  fetcher?: PlaceSearchFetcher;
  /** Whether selecting a result fills the input with the selected place name. Defaults to true. */
  fillOnSelect?: boolean;
  /** Test id prefix. */
  testId?: string;
};

/**
 * Reusable global place search autocomplete component backed by MapTiler (primary) and Photon (fallback).
 * Safe to embed both standalone (MAP, NAVIGASI) and inside HTML `<form>` containers (CREATE SESSION, ROUTES).
 */
export function GlobalPlaceSearch({
  onSelect,
  onClear,
  proximity = null,
  variant = "inline",
  label,
  placeholder,
  initialQuery = "",
  showSubmitButton = false,
  limit = 6,
  debounceMs = 260,
  className,
  fetcher,
  fillOnSelect = true,
  testId = "global-place-search",
}: GlobalPlaceSearchProps) {
  const t = useTranslations("placeSearch");
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listboxId = `${baseId}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);

  const search = usePlaceSearch({
    proximity,
    limit,
    debounceMs,
    initialQuery,
    fetcher,
  });

  // Dismiss dropdown when clicking/tapping outside the component
  useEffect(() => {
    if (!search.open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        search.setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [search]);

  const handlePick = (place: PlaceSearchResult) => {
    if (fillOnSelect) {
      search.setQuerySilently(place.name ?? place.label);
    } else {
      search.setOpen(false);
    }
    onSelect(place);
  };

  const handleClear = () => {
    search.clear();
    onClear?.();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (!search.open && search.results.length > 0) {
        e.preventDefault();
        search.setOpen(true);
        search.setActiveIndex(0);
        return;
      }
      if (search.results.length > 0) {
        e.preventDefault();
        search.setActiveIndex((search.activeIndex + 1) % search.results.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      if (search.results.length > 0 && search.open) {
        e.preventDefault();
        search.setActiveIndex(
          search.activeIndex <= 0 ? search.results.length - 1 : search.activeIndex - 1,
        );
      }
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (search.open && search.activeIndex >= 0 && search.results[search.activeIndex]) {
        handlePick(search.results[search.activeIndex]);
      } else if (search.query.trim().length >= 2) {
        search.submit();
      }
      return;
    }

    if (e.key === "Escape") {
      if (search.open) {
        e.preventDefault();
        e.stopPropagation();
        search.setOpen(false);
      }
    }
  };

  const resolvedLabel = label ?? t("label");
  const resolvedPlaceholder = placeholder ?? t("placeholder");
  const hasResultsList = search.open && !search.loading && search.results.length > 0;
  const activeOptionId =
    hasResultsList && search.activeIndex >= 0 && search.results[search.activeIndex]
      ? `${baseId}-opt-${search.activeIndex}`
      : undefined;

  const isOverlay = variant === "map-overlay";

  return (
    <div
      ref={rootRef}
      role="search"
      data-testid={testId}
      className={cn("relative w-full", className)}
    >
      <label htmlFor={inputId} className="sr-only">
        {resolvedLabel}
      </label>

      <div className="flex gap-2">
        <div
          className={cn(
            "relative flex-1",
            isOverlay && "rm-hud-brackets shadow-[0_10px_28px_rgba(0,0,0,0.6)]",
          )}
        >
          {search.loading ? (
            <Loader2
              size={16}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 animate-spin text-signal"
            />
          ) : (
            <Search
              size={16}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-signal/85"
            />
          )}

          <input
            id={inputId}
            type="text"
            role="combobox"
            aria-label={resolvedLabel}
            aria-expanded={hasResultsList}
            aria-controls={hasResultsList ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            value={search.query}
            onChange={(e) => search.setQuery(e.target.value)}
            onFocus={() => {
              if (search.results.length > 0 || search.error || (search.hasSearched && search.query.trim().length >= 2)) {
                search.setOpen(true);
              }
            }}
            onKeyDown={handleKeyDown}
            placeholder={resolvedPlaceholder}
            autoComplete="off"
            spellCheck={false}
            className={cn(
              "min-h-11 w-full border border-line pl-9 pr-10 text-sm text-bone transition-colors placeholder:text-ash/80 focus:border-signal focus:outline-none",
              isOverlay ? "bg-obsidian/92 backdrop-blur-md" : "bg-obsidian",
            )}
          />

          {search.query && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={t("clear")}
              className="rm-press absolute right-1.5 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center text-ash hover:text-bone"
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>

        {showSubmitButton && (
          <button
            type="button"
            disabled={search.loading || search.query.trim().length < 2}
            onClick={search.submit}
            className="rm-press min-h-11 shrink-0 cursor-pointer border border-signal bg-signal px-4 font-display text-lg tracking-wide text-obsidian hover:bg-signal/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {search.loading ? t("searchingShort") : t("action")}
          </button>
        )}
      </div>

      {search.open && (
        <div
          className={cn(
            "rm-dropdown-in absolute inset-x-0 top-full z-40 mt-1.5 border border-line bg-obsidian/98 shadow-2xl backdrop-blur-md",
          )}
        >
          {search.loading && (
            <div role="status" className="flex items-center gap-2 px-3 py-3 font-mono text-xs text-ash">
              <Loader2 size={14} className="animate-spin text-signal" aria-hidden />
              <span>{t("searching")}</span>
            </div>
          )}

          {!search.loading && search.error && (
            <div role="alert" className="space-y-2 p-3 text-xs text-bone">
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-signal">{t(errorKey(search.error))}</p>
                  <p className="mt-0.5 text-ash">{t("coordinateHint")}</p>
                </div>
              </div>
              {search.error !== "geocoder_not_configured" && search.error !== "invalid_request" && (
                <button
                  type="button"
                  onClick={search.retry}
                  className="rm-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 border border-signal bg-graphite px-3 font-mono text-[11px] uppercase tracking-wider text-signal hover:bg-signal hover:text-obsidian"
                >
                  <RefreshCw size={12} aria-hidden />
                  <span>{t("retry")}</span>
                </button>
              )}
            </div>
          )}

          {!search.loading && !search.error && search.hasSearched && search.results.length === 0 && (
            <div role="status" className="px-3 py-3 text-xs text-ash">
              <p className="font-medium text-bone">{t("empty")}</p>
              <p className="mt-0.5">{t("emptyHint")}</p>
            </div>
          )}

          {!search.loading && search.results.length > 0 && (
            <>
              <ul
                id={listboxId}
                role="listbox"
                aria-label={t("resultsLabel")}
                className="max-h-72 divide-y divide-line overflow-y-auto overscroll-contain"
              >
                {search.results.map((item, idx) => {
                  const active = idx === search.activeIndex;
                  const title = item.name ?? item.label;
                  const subtitle = item.subtitle;
                  const categoryLabel =
                    item.category && item.category !== "place"
                      ? t(`category.${item.category}`)
                      : null;

                  return (
                    <li
                      key={`${item.placeId ?? item.label}-${idx}`}
                      role="presentation"
                    >
                      <button
                        id={`${baseId}-opt-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => search.setActiveIndex(idx)}
                        onClick={() => handlePick(item)}
                        className={cn(
                          "rm-press flex min-h-12 w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-colors",
                          active ? "bg-graphite text-bone" : "hover:bg-graphite/80",
                        )}
                      >
                        <PlaceCategoryIcon category={item.category} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium text-bone">{title}</span>
                            {categoryLabel && (
                              <span className="shrink-0 border border-line bg-obsidian px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-ash">
                                {categoryLabel}
                              </span>
                            )}
                          </span>
                          {subtitle && (
                            <span className="mt-0.5 block truncate font-mono text-[11px] text-ash">
                              {subtitle}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {search.attribution && (
                <div className="flex items-center justify-between gap-2 border-t border-line bg-graphite/90 px-3 py-1.5 font-mono text-[10px] text-ash">
                  <span className="truncate">{search.attribution}</span>
                  {search.fallbackUsed && (
                    <span className="shrink-0 text-acid">{t("fallbackBadge")}</span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
