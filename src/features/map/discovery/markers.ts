import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { cn } from "@/lib/cn";
import type { DiscoveryResult } from "./types";
import { groupIntoSpots, type Spot } from "./spots";

export type MarkerLabels = { cell(count: number): string; stack(count: number): string; single(spot: Spot): string };
export type MarkerHandlers = { onSelectSpot(key: string): void; onZoomCell(lon: number, lat: number): void };
type Entry = { marker: Marker; el: HTMLButtonElement; sig: string };
type Maplibre = typeof import("maplibre-gl");

/**
 * Draws discovery results as real <button> markers (focusable, labelled, no glyph/font dependency, unlike text layers which need provider glyphs).
 * Cells tier: one count badge per cell; clicking zooms in. Points tier: sessions that share a public location are merged into one stack marker,
 * because every non-venue session in a 0.05 degree grid cell has the identical stored position and would otherwise sit exactly on top of each other.
 * Positions are only ever the coordinates the RPC returned (a venue point or a coarse cell centre).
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

  update(result: DiscoveryResult | null, selectedSpotKey: string | null) {
    const wanted = new Map<string, { lon: number; lat: number; text: string; label: string; cls: string; selected: boolean; act: () => void }>();
    if (result?.tier === "cells") {
      for (const c of result.cells) {
        const key = `c:${c.lon},${c.lat}`;
        wanted.set(key, { lon: c.lon, lat: c.lat, text: String(c.count), label: this.labels.cell(c.count), cls: "min-h-8 min-w-8 rounded-full border border-bone bg-signal px-2 text-obsidian", selected: false, act: () => this.handlers.onZoomCell(c.lon, c.lat) });
      }
    } else if (result?.tier === "points") {
      for (const spot of groupIntoSpots(result.sessions)) {
        const n = spot.sessions.length;
        wanted.set(`s:${spot.key}`, {
          lon: spot.lon,
          lat: spot.lat,
          text: n > 1 ? String(n) : "",
          label: n > 1 ? this.labels.stack(n) : this.labels.single(spot),
          cls: n > 1 ? "h-8 min-w-8 border-2 border-obsidian bg-acid px-1 text-obsidian" : "h-6 w-6 rounded-full border-2 border-obsidian bg-acid",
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
        e.el.className = cn("flex items-center justify-center font-mono text-xs font-bold", w.cls, w.selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian");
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
