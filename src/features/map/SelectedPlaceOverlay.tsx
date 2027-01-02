"use client";

import { useEffect, useRef } from "react";
import { MapPin, Navigation, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import type { PlaceCategory, PlaceSearchResult } from "@/features/search/types";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function zoomForPlaceCategory(category?: PlaceCategory): number {
  switch (category) {
    case "country":
      return 5;
    case "region":
      return 8;
    case "city":
      return 11.5;
    case "district":
      return 13;
    case "neighborhood":
      return 14;
    case "street":
      return 15;
    case "circuit":
    case "poi":
    case "address":
    case "coordinates":
    default:
      return 15.2;
  }
}

/**
 * Moves ONLY the MapLibre camera to frame a searched place.
 * Strictly camera-only: never alters the Phase 7 100 km discovery origin or triggers discovery RPCs.
 */
export function focusMapOnPlace(map: MapLibreMap, place: PlaceSearchResult): void {
  const duration = prefersReducedMotion() ? 0 : 600;
  try {
    if (place.bbox) {
      const [west, south, east, north] = place.bbox;
      const span = Math.max(Math.abs(east - west), Math.abs(north - south));
      if (span > 0.0025) {
        map.fitBounds(
          [
            [west, south],
            [east, north],
          ],
          {
            padding: { top: 132, bottom: 190, left: 36, right: 36 },
            maxZoom: 14.5,
            duration,
          },
        );
        return;
      }
    }
    const targetZoom = zoomForPlaceCategory(place.category);
    if (duration === 0) {
      map.jumpTo({ center: [place.lng, place.lat], zoom: targetZoom });
    } else {
      map.flyTo({ center: [place.lng, place.lat], zoom: targetZoom, duration, essential: false });
    }
  } catch {
    try {
      map.easeTo({ center: [place.lng, place.lat], zoom: 13, duration: 0 });
    } catch {
      // ignore in zero-sized headless containers
    }
  }
}

/**
 * Renders a distinct selected-place pin marker on MapLibre, isolated from nearby session markers.
 */
export function SelectedPlaceOverlay({
  map,
  place,
}: {
  map: MapLibreMap | null;
  place: PlaceSearchResult | null;
}) {
  const markerRef = useRef<Marker | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!map || !place) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }

    (async () => {
      const ml = await import("maplibre-gl");
      if (cancelled) return;

      markerRef.current?.remove();
      const el = document.createElement("div");
      el.setAttribute("data-testid", "selected-place-marker");
      el.setAttribute("aria-label", place.name ?? place.label);
      el.className = "pointer-events-none relative flex items-center justify-center";
      el.innerHTML =
        `<span class="rm-marker-ping absolute h-8 w-8 border border-acid/80" style="transform:rotate(45deg);"></span>` +
        `<span style="width:18px;height:18px;background:#B6FF00;border:3px solid #101114;box-shadow:0 0 0 2px #FF4D24,0 6px 20px rgba(0,0,0,0.8);transform:rotate(45deg);display:block;"></span>`;

      markerRef.current = new ml.Marker({ element: el, anchor: "center" })
        .setLngLat([place.lng, place.lat])
        .addTo(map);
    })();

    return () => {
      cancelled = true;
      markerRef.current?.remove();
      markerRef.current = null;
    };
  }, [map, place]);

  return null;
}

/**
 * Retro Motorsport HUD floating card showing details for the selected global search place on /map.
 */
export function SelectedPlaceCard({
  place,
  showDiscoveryNote,
  onClear,
  onNavigate,
}: {
  place: PlaceSearchResult;
  showDiscoveryNote: boolean;
  onClear: () => void;
  onNavigate: (place: PlaceSearchResult) => void;
}) {
  const t = useTranslations("placeSearch");
  const title = place.name ?? place.label;
  const categoryLabel =
    place.category && place.category !== "place" ? t(`category.${place.category}`) : null;

  return (
    <aside
      aria-label={t("selectedTitle")}
      data-testid="selected-place-card"
      className="rm-dropdown-in rm-hud-panel rm-hud-brackets rm-hud-brackets-acid pointer-events-auto w-full max-w-sm border-acid/75 p-3 backdrop-blur-md"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-acid">
              <MapPin size={11} aria-hidden />
              {t("selectedTitle")}
            </span>
            {categoryLabel && (
              <span className="border border-line bg-obsidian px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-ash">
                {categoryLabel}
              </span>
            )}
          </div>
          <h3 className="mt-1 truncate font-display text-2xl leading-tight tracking-[0.05em] text-bone">
            {title}
          </h3>
          {place.subtitle && (
            <p className="mt-0.5 line-clamp-2 text-xs text-ash">{place.subtitle}</p>
          )}
        </div>

        <button
          type="button"
          onClick={onClear}
          aria-label={t("selectedClear")}
          className="rm-press flex min-h-9 min-w-9 shrink-0 cursor-pointer items-center justify-center border border-line bg-obsidian text-ash hover:border-signal hover:text-bone"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
        <span className="font-mono text-[11px] tabular-nums text-ash">
          {place.lat.toFixed(5)}, {place.lng.toFixed(5)}
        </span>
        <button
          type="button"
          onClick={() => onNavigate(place)}
          className="rm-press rm-chamfer-sm inline-flex min-h-9 cursor-pointer items-center gap-1.5 border border-signal bg-signal px-3.5 font-display text-base tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
        >
          <Navigation size={14} aria-hidden />
          <span>{t("navigateHere")}</span>
        </button>
      </div>

      {showDiscoveryNote && (
        <p className="mt-2 font-mono text-[10px] text-ash">{t("discoveryUnchanged")}</p>
      )}
      {place.attribution && (
        <p className="mt-1 font-mono text-[10px] text-ash/85">{place.attribution}</p>
      )}
    </aside>
  );
}
