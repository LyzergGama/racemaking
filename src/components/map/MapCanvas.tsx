
"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useTranslations } from "next-intl";
import { INDONESIA_VIEW } from "@/lib/geo/constants";
import type { MapProviderConfig } from "@/lib/map/provider";

/** Client-only map. MapLibre is imported lazily so it stays out of the initial bundle. */
export function MapCanvas({
  provider,
  onReady,
}: {
  provider: MapProviderConfig;
  onReady?: (map: MapLibreMap) => void | (() => void);
}) {
  const el = useRef<HTMLDivElement>(null);
  const t = useTranslations("map");

  useEffect(() => {
    let map: MapLibreMap | undefined;
    let cleanup: void | (() => void);
    let dead = false;

    (async () => {
      try {
        const ml = await import("maplibre-gl");

        // Explicitly configure the MapLibre worker for Next.js.
        ml.setWorkerUrl(
          new URL(
            "maplibre-gl/dist/maplibre-gl-worker.mjs",
            import.meta.url
          ).toString()
        );

        if (dead || !el.current) return;

        map = new ml.Map({
          container: el.current,
          style: provider.styleUrl,
          center: INDONESIA_VIEW.center,
          zoom: INDONESIA_VIEW.zoom,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        });

        map.touchZoomRotate.disableRotation();

        map.addControl(
          new ml.NavigationControl({ showCompass: false }),
          "top-right"
        );

        map.addControl(
          new ml.AttributionControl({
            compact: true,
            customAttribution: provider.attribution,
          }),
          "bottom-right"
        );

        map.once("load", () => {
          if (map && !dead) {
            cleanup = onReady?.(map);
          }
        });
      } catch (error) {
        console.error("[RaceMAKING] Map initialization failed:", error);
      }
    })();

    return () => {
      dead = true;

      if (typeof cleanup === "function") {
        cleanup();
      }

      map?.remove();
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  return (
    <>
      <div
  ref={el}
  style={{
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
  }}
/>

      {provider.logo && (
        <a
          href={provider.logo.href}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            bottom: "calc(0.5rem + var(--map-bottom-inset, 0px))",
          }}
          className="absolute left-2 z-10"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={provider.logo.src}
            alt={t("providerLogoAlt")}
            className="h-6"
          />
        </a>
      )}
    </>
  );
}
