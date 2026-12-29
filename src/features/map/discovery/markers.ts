import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { cn } from "@/lib/cn";
import { isFrozenSession, type DiscoveryResult, type DiscoverySort } from "./types";
import { groupIntoSpots, type Spot } from "./spots";

export type MarkerLabels = { stack(count: number): string; single(spot: Spot): string };
export type MarkerHandlers = { onSelectSpot(key: string): void };
type Entry = { marker: Marker; el: HTMLButtonElement; sig: string };
type Maplibre = typeof import("maplibre-gl");

/**
 * Draws nearby discovery results as real accessible <button> markers (focusable, labelled, no glyph/font dependency).
 * Sessions sharing a public location (same 0.05 deg grid cell or same venue) are merged into one stack marker.
 * Positions are only ever the coordinates sessions_nearby returned (a verified venue point or coarse grid-cell centre).
 */
export class DiscoveryMarkers {
  private entries = new Map<string, Entry>();
  private map: MapLibreMap;
  private ml: Maplibre;
  private labels: MarkerLabels;
  private handlers: MarkerHandlers;

  constructor(map: MapLibreMap, ml: Maplibre, labels: MarkerLabels, handlers: MarkerHandlers) {
    this.map = map;
    this.ml = ml;
    this.labels = labels;
    this.handlers = handlers;
  }

  setLabels(labels: MarkerLabels) {
    this.labels = labels;
  }

  update(result: DiscoveryResult | null, sort: DiscoverySort, selectedSpotKey: string | null) {
    const wanted = new Map<string, { lon: number; lat: number; text: string; label: string; cls: string; selected: boolean; act: () => void }>();
    if (result) {
      for (const spot of groupIntoSpots(result.sessions, sort)) {
        const n = spot.sessions.length;
        const allFrozen = spot.sessions.every(isFrozenSession);
        const cls =
          n > 1
            ? allFrozen
              ? "h-8 min-w-8 border-2 border-signal bg-graphite px-1 text-bone"
              : "h-8 min-w-8 border-2 border-obsidian bg-acid px-1 text-obsidian"
            : allFrozen
              ? "h-6 w-6 rounded-full border-2 border-signal bg-graphite"
              : "h-6 w-6 rounded-full border-2 border-obsidian bg-acid";
        wanted.set(`s:${spot.key}`, {
          lon: spot.lon,
          lat: spot.lat,
          text: n > 1 ? String(n) : "",
          label: n > 1 ? this.labels.stack(n) : this.labels.single(spot),
          cls,
          selected: spot.key === selectedSpotKey,
          act: () => this.handlers.onSelectSpot(spot.key),
        });
      }
    }
    for (const [key, e] of this.entries) {
      if (!wanted.has(key)) {
        e.marker.remove();
        this.entries.delete(key);
      }
    }
    for (const [key, w] of wanted) {
      const sig = `${w.text}|${w.label}|${w.cls}|${w.selected}`;
      let e = this.entries.get(key);
      if (!e) {
        const el = document.createElement("button");
        el.type = "button";
        const marker = new this.ml.Marker({ element: el, anchor: "center" }).setLngLat([w.lon, w.lat]).addTo(this.map);
        e = { marker, el, sig: "" };
        this.entries.set(key, e);
      }
      e.el.onclick = (ev) => {
        ev.stopPropagation();
        w.act();
      };
      if (e.sig !== sig) {
        e.sig = sig;
        e.el.className = cn(
          "flex items-center justify-center font-mono text-xs font-bold",
          w.cls,
          w.selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian",
        );
        e.el.textContent = w.text;
        e.el.setAttribute("aria-label", w.label);
        e.el.setAttribute("aria-pressed", String(w.selected));
      }
    }
  }

  destroy() {
    for (const e of this.entries.values()) e.marker.remove();
    this.entries.clear();
  }
}
