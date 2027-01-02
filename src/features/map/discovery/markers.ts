import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import { isCompeteCategory, isFrozenSession, type DiscoveryResult, type DiscoverySort } from "./types";
import { groupIntoSpots, type Spot } from "./spots";

export type MarkerLabels = { stack(count: number): string; single(spot: Spot): string };
export type MarkerHandlers = { onSelectSpot(key: string): void };
export type MarkerKind = "compete" | "ride" | "frozen" | "stack";
type Entry = { marker: Marker; el: HTMLButtonElement; sig: string };
type Maplibre = typeof import("maplibre-gl");

export function classifySpotMarker(spot: Spot): MarkerKind {
  if (spot.sessions.length > 1) return "stack";
  const s = spot.sessions[0];
  if (isFrozenSession(s)) return "frozen";
  return isCompeteCategory(s.category) ? "compete" : "ride";
}

function markerClasses(kind: MarkerKind, spot: Spot, selected: boolean): string {
  const allFrozen = spot.sessions.every(isFrozenSession);
  const hasCompete = spot.sessions.some((s) => isCompeteCategory(s.category));

  if (kind === "stack") {
    return cn(
      "rm-press flex h-8 min-w-8 cursor-pointer items-center justify-center border-2 px-1.5 font-mono text-xs font-semibold tabular-nums shadow-[0_6px_18px_rgba(0,0,0,0.72)]",
      allFrozen
        ? "border-signal bg-graphite text-bone"
        : hasCompete
          ? "border-obsidian bg-signal text-obsidian rm-glow-signal"
          : "border-obsidian bg-acid text-obsidian rm-glow-acid",
      selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian",
    );
  }

  if (kind === "frozen") {
    return cn(
      "rm-press flex h-7 w-7 cursor-pointer items-center justify-center border-2 border-signal bg-graphite text-[10px] font-mono font-bold text-signal shadow-[0_6px_18px_rgba(0,0,0,0.72)]",
      selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian",
    );
  }

  if (kind === "compete") {
    // Signal Orange motorsport diamond beacon for COMPETE (track / drag / track day) sessions
    return cn(
      "rm-press flex h-7 w-7 cursor-pointer items-center justify-center border-2 border-obsidian bg-signal text-obsidian shadow-[0_6px_18px_rgba(0,0,0,0.75)] rm-glow-signal",
      selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian",
    );
  }

  // Acid Lime street-run marker for RIDE sessions
  return cn(
    "rm-press flex h-7 w-7 cursor-pointer items-center justify-center border-2 border-obsidian bg-acid text-obsidian shadow-[0_6px_18px_rgba(0,0,0,0.75)] rm-glow-acid",
    selected && "ring-2 ring-bone ring-offset-2 ring-offset-obsidian",
  );
}

/**
 * Draws nearby discovery results as real accessible <button> markers (focusable, labelled, no glyph/font dependency).
 * Visually distinguishes COMPETE (Signal Orange diamond-accent), RIDE (Acid Lime street beacon), FROZEN, and STACK spots.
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
    const wanted = new Map<
      string,
      {
        lon: number;
        lat: number;
        kind: MarkerKind;
        text: string;
        label: string;
        cls: string;
        selected: boolean;
        act: () => void;
      }
    >();
    if (result) {
      for (const spot of groupIntoSpots(result.sessions, sort)) {
        const n = spot.sessions.length;
        const kind = classifySpotMarker(spot);
        const selected = spot.key === selectedSpotKey;
        const glyph = kind === "stack" ? String(n) : kind === "compete" ? "R" : kind === "frozen" ? "!" : "S";
        wanted.set(`s:${spot.key}`, {
          lon: spot.lon,
          lat: spot.lat,
          kind,
          text: glyph,
          label: n > 1 ? this.labels.stack(n) : this.labels.single(spot),
          cls: markerClasses(kind, spot, selected),
          selected,
          act: () => {
            triggerHaptic("select");
            this.handlers.onSelectSpot(spot.key);
          },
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
      const sig = `${w.kind}|${w.text}|${w.label}|${w.cls}|${w.selected}`;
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
        e.el.className = w.cls;
        e.el.style.clipPath =
          w.kind === "compete"
            ? "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)"
            : w.kind === "ride"
              ? "polygon(18% 0%, 82% 0%, 100% 50%, 82% 100%, 18% 100%, 0% 50%)"
              : "polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 5px 100%, 0 calc(100% - 5px))";
        e.el.textContent = w.text;
        e.el.setAttribute("data-marker-kind", w.kind);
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
