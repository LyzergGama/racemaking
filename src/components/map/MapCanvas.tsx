"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { memo, useEffect, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useTranslations } from "next-intl";
import type { MapCamera } from "@/components/AppShellState";
import { INDONESIA_VIEW } from "@/lib/geo/constants";
import type { MapProviderConfig } from "@/lib/map/provider";
import { classifyMapError, MAP_DEGRADED_NOTICE_MS, MAP_LOAD_TIMEOUT_MS, type MapStatus } from "@/features/map/discovery/mapStatus";

type MapCanvasProps = {
  provider: MapProviderConfig;
  /** Optional initial camera restored from in-memory shell state across SPA tab switches. */
  initialCamera?: MapCamera | null;
  /** Camera-only notification on moveend (strictly for in-memory viewport restoration; never triggers discovery). */
  onCameraChange?: (camera: MapCamera) => void;
  onReady?: (map: MapLibreMap) => void | (() => void);
  /** loading -> ready, or loading -> failed (style could not load, the library failed to start, or the load timed out); degraded = a tile or sprite failed on an otherwise working map. */
  onStatus?: (status: MapStatus) => void;
};

/** Client-only map. MapLibre is imported lazily so it stays out of the initial bundle. */
export const MapCanvas = memo(function MapCanvas({
  provider,
  initialCamera = null,
  onCameraChange,
  onReady,
  onStatus,
}: MapCanvasProps) {
  const el = useRef<HTMLDivElement>(null);
  const t = useTranslations("map");
  const statusRef = useRef(onStatus);
  const readyRef = useRef(onReady);
  const cameraChangeRef = useRef(onCameraChange);
  const initialCameraRef = useRef(initialCamera);

  useEffect(() => {
    statusRef.current = onStatus;
    readyRef.current = onReady;
    cameraChangeRef.current = onCameraChange;
  });

  useEffect(() => {
    let map: MapLibreMap | undefined;
    let cleanup: void | (() => void);
    let dead = false;
    let loaded = false;
    let failed = false;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    let degradedTimer: ReturnType<typeof setTimeout> | undefined;
    const report = (s: MapStatus) => {
      if (!dead) statusRef.current?.(s);
    };
    const fail = () => {
      if (failed || loaded) return;
      failed = true;
      clearTimeout(loadTimer);
      report("failed");
    };
    report("loading");

    (async () => {
      try {
        const ml = await import("maplibre-gl");

        // Explicitly configure the MapLibre worker for Next.js.
        ml.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());

        if (dead || !el.current) return;

        const startCamera = initialCameraRef.current;
        map = new ml.Map({
          container: el.current,
          style: provider.styleUrl,
          center: startCamera ? startCamera.center : INDONESIA_VIEW.center,
          zoom: startCamera ? startCamera.zoom : INDONESIA_VIEW.zoom,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        });

        map.touchZoomRotate.disableRotation();
        map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
        map.addControl(new ml.AttributionControl({ compact: true, customAttribution: provider.attribution }), "bottom-right");

        loadTimer = setTimeout(fail, MAP_LOAD_TIMEOUT_MS);

        const syncZoomAttr = () => {
          if (map && el.current) {
            el.current.setAttribute("data-map-zoom", map.getZoom().toFixed(2));
          }
        };

        map.on("moveend", () => {
          if (!map || dead) return;
          syncZoomAttr();
          const center = map.getCenter();
          cameraChangeRef.current?.({
            center: [center.lng, center.lat],
            zoom: map.getZoom(),
          });
        });

        map.on("error", (ev) => {
          const kind = classifyMapError(ev as unknown as Parameters<typeof classifyMapError>[0], provider.styleUrl, loaded);
          if (kind === "failed") return fail();
          if (failed) return;
          report("degraded");
          clearTimeout(degradedTimer);
          degradedTimer = setTimeout(() => report("ready"), MAP_DEGRADED_NOTICE_MS);
        });

        map.once("load", () => {
          if (!map || dead || failed) return;
          loaded = true;
          clearTimeout(loadTimer);
          syncZoomAttr();
          report("ready");
          cleanup = readyRef.current?.(map);
        });
      } catch (error) {
        console.error("[RaceMAKING] Map initialization failed:", error);
        fail();
      }
    })();

    return () => {
      dead = true;
      clearTimeout(loadTimer);
      clearTimeout(degradedTimer);
      if (typeof cleanup === "function") cleanup();
      map?.remove();
    };
  }, [provider]);

  return (
    <>
      <div ref={el} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />

      {provider.logo && (
        <a
          href={provider.logo.href}
          target="_blank"
          rel="noopener noreferrer"
          style={{ bottom: "calc(0.5rem + var(--map-bottom-inset, 0px))" }}
          className="absolute left-2 z-10"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={provider.logo.src} alt={t("providerLogoAlt")} className="h-6" />
        </a>
      )}
    </>
  );
});
