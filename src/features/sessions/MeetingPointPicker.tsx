"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { MapStatus } from "@/features/map/discovery/mapStatus";
import type { LngLat } from "@/lib/geo/ewkb";
const MapCanvas = dynamic(() => import("@/components/map/MapCanvas").then((m) => m.MapCanvas), { ssr: false });
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Click-to-place, draggable meeting point. Pointer-only by nature: the numeric latitude/longitude inputs beside it are the keyboard
 * and fallback path and stay in sync. Read-only mode shows the owner's saved point and accepts no input.
 */
export function MeetingPointPicker({ provider, value, onChange, readOnly = false, label }: {
  provider: MapProviderConfig | null; value: LngLat | null; onChange?: (p: LngLat) => void; readOnly?: boolean; label: string;
}) {
  const t = useTranslations("create");
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<MapStatus>("loading");
  const mapRef = useRef<MapLibreMap | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const cb = useRef(onChange);
  useEffect(() => { cb.current = onChange; });

  const onReady = useCallback((map: MapLibreMap) => {
    let off = false;
    (async () => {
      const ml = await import("maplibre-gl");
      if (off) return;
      mlRef.current = ml; mapRef.current = map;
      if (!readOnly) map.on("click", (e) => cb.current?.({ lat: round6(e.lngLat.lat), lng: round6(e.lngLat.lng) }));
      setReady(true);
    })();
    return () => { off = true; markerRef.current?.remove(); markerRef.current = null; mapRef.current = null; mlRef.current = null; setReady(false); };
  }, [readOnly]);

  useEffect(() => {
    const map = mapRef.current, ml = mlRef.current;
    if (!ready || !map || !ml) return;
    if (!value) { markerRef.current?.remove(); markerRef.current = null; return; }
    const at: [number, number] = [value.lng, value.lat];
    if (!markerRef.current) {
      const m = new ml.Marker({ draggable: !readOnly, color: "#ff5a1f" }).setLngLat(at).addTo(map);
      if (!readOnly) m.on("dragend", () => { const p = m.getLngLat(); cb.current?.({ lat: round6(p.lat), lng: round6(p.lng) }); });
      markerRef.current = m;
      map.jumpTo({ center: at, zoom: readOnly ? 14 : Math.max(map.getZoom(), 12) });
    } else {
      markerRef.current.setLngLat(at);
      if (!map.getBounds().contains(at)) map.easeTo({ center: at });
    }
  }, [ready, value, readOnly]);

  if (!provider) return readOnly ? null : <p role="note" className="border border-line p-3 text-sm text-ash">{t("mapUnavailable")}</p>;
  return (
    <div>
      <div role="region" aria-label={label} className="relative h-72 border border-line bg-obsidian md:h-96">
        <MapCanvas provider={provider} onReady={onReady} onStatus={setStatus} />
      </div>
      {status === "failed" && <p role="alert" className="mt-1 text-xs text-signal">{t("mapUnavailable")}</p>}
    </div>
  );
}
