import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import type { SessionKind } from "@/features/sessions/lifecycle";
import {
  createSessionMarkerSvg,
  deriveAvailabilityState,
  getSessionVisualIdentity,
  visualIdentityForKind,
  type MarkerShape,
  type SessionAvailabilityState,
} from "@/features/sessions/visualIdentity";
import type { SessionMapMeta } from "./quickPreview";
import { isCompeteCategory, isFrozenSession, type DiscoveryResult, type DiscoverySort } from "./types";
import { groupIntoSpots, type Spot } from "./spots";

export type MarkerLabels = {
  stack(count: number): string;
  cluster?(count: number): string;
  single(spot: Spot, sessionKind?: SessionKind | null): string;
};
export type MarkerHandlers = {
  onSelectSpot(key: string): void;
  onZoomCluster?(center: [number, number], targetZoom: number): void;
};
export type MarkerKind = "compete" | "ride" | "frozen" | "stack";
type Entry = { marker: Marker; el: HTMLButtonElement; sig: string };
type Maplibre = typeof import("maplibre-gl");

export type MarkerCluster =
  | { kind: "spot"; key: string; spot: Spot; lon: number; lat: number }
  | {
      kind: "cluster";
      key: string;
      spots: Spot[];
      sessionCount: number;
      lon: number;
      lat: number;
      dominantKinds: SessionKind[];
    };

export function classifySpotMarker(spot: Spot): MarkerKind {
  if (spot.sessions.length > 1) return "stack";
  const s = spot.sessions[0];
  if (isFrozenSession(s)) return "frozen";
  return isCompeteCategory(s.category) ? "compete" : "ride";
}

/**
 * Spatial clustering grid size in degrees by map zoom.
 * Tight enough that distant spots (>25 km apart) stay distinct while overlapping neighbors merge cleanly.
 */
export function clusterCellDegForZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom >= 10) return 0;
  if (zoom >= 8.5) return 0.04;
  if (zoom >= 7) return 0.08;
  return 0.16;
}

/** Groups spatially adjacent spots at wide zoom levels into interactive cluster nodes. */
export function clusterSpotsByZoom(
  spots: Spot[],
  zoom: number,
  mapMeta?: ReadonlyMap<string, SessionMapMeta>,
): MarkerCluster[] {
  const cellDeg = clusterCellDegForZoom(zoom);
  if (cellDeg <= 0 || spots.length <= 1) {
    return spots.map((spot) => ({ kind: "spot", key: `s:${spot.key}`, spot, lon: spot.lon, lat: spot.lat }));
  }

  const buckets = new Map<string, Spot[]>();
  for (const spot of spots) {
    const gx = Math.floor(spot.lon / cellDeg);
    const gy = Math.floor(spot.lat / cellDeg);
    const bk = `${gx}:${gy}`;
    const list = buckets.get(bk);
    if (list) list.push(spot);
    else buckets.set(bk, [spot]);
  }

  const out: MarkerCluster[] = [];
  for (const [bk, group] of buckets) {
    if (group.length === 1) {
      const spot = group[0];
      out.push({ kind: "spot", key: `s:${spot.key}`, spot, lon: spot.lon, lat: spot.lat });
      continue;
    }

    let lonSum = 0;
    let latSum = 0;
    let sessionCount = 0;
    const kindCounts = new Map<SessionKind, number>();
    for (const spot of group) {
      lonSum += spot.lon;
      latSum += spot.lat;
      sessionCount += spot.sessions.length;
      for (const s of spot.sessions) {
        const visual = getSessionVisualIdentity(mapMeta?.get(s.id)?.sessionKind ?? null, s.category);
        kindCounts.set(visual.kind, (kindCounts.get(visual.kind) ?? 0) + 1);
      }
    }
    const dominantKinds = [...kindCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);

    out.push({
      kind: "cluster",
      key: `c:${bk}`,
      spots: group,
      sessionCount,
      lon: lonSum / group.length,
      lat: latSum / group.length,
      dominantKinds,
    });
  }

  return out;
}

function shapeClipPath(shape: MarkerShape): string {
  switch (shape) {
    case "hex":
      return "polygon(18% 0%, 82% 0%, 100% 50%, 82% 100%, 18% 100%, 0% 50%)";
    case "shield":
      return "polygon(50% 0%, 100% 18%, 100% 72%, 50% 100%, 0% 72%, 0% 18%)";
    case "chamfer":
      return "polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 6px 100%, 0 calc(100% - 6px))";
  }
}

function availabilityDotColor(state: SessionAvailabilityState): string {
  switch (state) {
    case "open":
      return "#B6FF00";
    case "full":
      return "#FF4D24";
    case "closed":
      return "#85888F";
    case "frozen":
      return "#FF4D24";
    case "upcoming":
      return "#F2F2F2";
  }
}

function buildSingleMarkerContent(
  el: HTMLButtonElement,
  kind: SessionKind,
  hex: string,
  fgOnHex: string,
  shape: MarkerShape,
  availability: SessionAvailabilityState,
  selected: boolean,
) {
  el.replaceChildren();
  el.style.clipPath = "";

  // Main semantic session-type badge (color strictly represents session kind)
  const body = document.createElement("span");
  body.className = cn(
    "flex items-center justify-center border-2 transition-transform",
    selected ? "h-9 w-9 border-bone" : "h-8 w-8 border-obsidian",
  );
  body.style.backgroundColor = hex;
  body.style.color = fgOnHex;
  body.style.clipPath = shapeClipPath(shape);
  body.style.boxShadow = selected
    ? "0 0 0 2px #101114, 0 8px 22px rgba(0,0,0,0.85)"
    : "0 6px 16px rgba(0,0,0,0.72)";
  body.appendChild(createSessionMarkerSvg(kind, selected ? 16 : 15, fgOnHex));
  el.appendChild(body);

  // Separate availability/status corner indicator (never conflated with session-type color)
  const statusBadge = document.createElement("span");
  statusBadge.setAttribute("data-availability-indicator", availability);
  statusBadge.setAttribute("aria-hidden", "true");
  statusBadge.className =
    "pointer-events-none absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-obsidian font-mono text-[8px] font-bold leading-none";
  if (availability === "frozen") {
    statusBadge.style.backgroundColor = "#101114";
    statusBadge.style.color = "#FF4D24";
    statusBadge.style.borderColor = "#FF4D24";
    statusBadge.textContent = "!";
  } else if (availability === "closed") {
    statusBadge.style.backgroundColor = "#202329";
    statusBadge.style.color = "#F2F2F2";
    statusBadge.style.borderColor = "#85888F";
    statusBadge.textContent = "×";
  } else {
    statusBadge.style.backgroundColor = availabilityDotColor(availability);
  }
  el.appendChild(statusBadge);
}

function buildMultiMarkerContent(
  el: HTMLButtonElement,
  count: number,
  dominantKinds: SessionKind[],
  selected: boolean,
  isZoomCluster: boolean,
) {
  el.replaceChildren();
  el.style.clipPath = "";

  const wrap = document.createElement("span");
  wrap.className = cn(
    "flex flex-col items-center justify-center border-2 bg-obsidian/95 px-2 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.8)]",
    selected ? "border-bone" : isZoomCluster ? "border-ash" : "border-signal",
  );
  wrap.style.clipPath = shapeClipPath("chamfer");

  const num = document.createElement("span");
  num.className = "font-mono text-xs font-bold leading-none tabular-nums text-bone";
  num.textContent = String(count);
  wrap.appendChild(num);

  // Semantic kind color swatch strip representing the session types inside this cluster/stack
  if (dominantKinds.length > 0) {
    const strip = document.createElement("span");
    strip.className = "mt-1 flex items-center gap-0.5";
    strip.setAttribute("aria-hidden", "true");
    for (const k of dominantKinds.slice(0, 3)) {
      const bar = document.createElement("span");
      bar.className = "h-1 w-2.5";
      bar.style.backgroundColor = visualIdentityForKind(k).hex;
      strip.appendChild(bar);
    }
    wrap.appendChild(strip);
  }

  el.appendChild(wrap);
}

/**
 * Draws nearby discovery results as accessible <button> markers with centralized 9-kind Lucide SVG icons,
 * semantic session-type colors, separate availability/status corner indicators, and zoom-aware spatial clustering.
 * Positions are only ever the coordinates sessions_nearby returned (verified venue point or coarse grid-cell centre).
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

  update(
    result: DiscoveryResult | null,
    sort: DiscoverySort,
    selectedSpotKey: string | null,
    mapMeta?: ReadonlyMap<string, SessionMapMeta>,
    zoom = 11,
  ) {
    type WantedMarker = {
      lon: number;
      lat: number;
      markerKind: MarkerKind;
      sessionKind: SessionKind | null;
      availability: SessionAvailabilityState | null;
      count: number;
      dominantKinds: SessionKind[];
      isZoomCluster: boolean;
      label: string;
      selected: boolean;
      act: () => void;
    };

    const wanted = new Map<string, WantedMarker>();
    if (result) {
      const spots = groupIntoSpots(result.sessions, sort);
      const clusters = clusterSpotsByZoom(spots, zoom, mapMeta);

      for (const item of clusters) {
        if (item.kind === "cluster") {
          const targetZoom = Math.min(Math.max(zoom + 2, 10.2), 13);
          const clusterLabel = this.labels.cluster
            ? this.labels.cluster(item.sessionCount)
            : this.labels.stack(item.sessionCount);
          wanted.set(item.key, {
            lon: item.lon,
            lat: item.lat,
            markerKind: "stack",
            sessionKind: null,
            availability: null,
            count: item.sessionCount,
            dominantKinds: item.dominantKinds,
            isZoomCluster: true,
            label: clusterLabel,
            selected: false,
            act: () => {
              triggerHaptic("select");
              if (this.handlers.onZoomCluster) {
                this.handlers.onZoomCluster([item.lon, item.lat], targetZoom);
              } else {
                this.map.easeTo({ center: [item.lon, item.lat], zoom: targetZoom, duration: 350 });
              }
            },
          });
          continue;
        }

        const spot = item.spot;
        const n = spot.sessions.length;
        const markerKind = classifySpotMarker(spot);
        const selected = spot.key === selectedSpotKey;

        if (n > 1) {
          const kindSet: SessionKind[] = [];
          for (const s of spot.sessions) {
            const v = getSessionVisualIdentity(mapMeta?.get(s.id)?.sessionKind ?? null, s.category);
            if (!kindSet.includes(v.kind)) kindSet.push(v.kind);
          }
          wanted.set(item.key, {
            lon: spot.lon,
            lat: spot.lat,
            markerKind,
            sessionKind: null,
            availability: null,
            count: n,
            dominantKinds: kindSet.slice(0, 3),
            isZoomCluster: false,
            label: this.labels.stack(n),
            selected,
            act: () => {
              triggerHaptic("select");
              this.handlers.onSelectSpot(spot.key);
            },
          });
        } else {
          const s = spot.sessions[0];
          const meta = mapMeta?.get(s.id) ?? null;
          const visual = getSessionVisualIdentity(meta?.sessionKind ?? null, s.category);
          const availability = deriveAvailabilityState({
            status: s.status,
            acceptsRequests: s.acceptsRequests,
            registrationClosed: meta?.registrationClosed ?? false,
          });
          wanted.set(item.key, {
            lon: spot.lon,
            lat: spot.lat,
            markerKind,
            sessionKind: visual.kind,
            availability,
            count: 1,
            dominantKinds: [visual.kind],
            isZoomCluster: false,
            label: this.labels.single(spot, meta?.sessionKind ?? null),
            selected,
            act: () => {
              triggerHaptic("select");
              this.handlers.onSelectSpot(spot.key);
            },
          });
        }
      }
    }

    for (const [key, e] of this.entries) {
      if (!wanted.has(key)) {
        e.marker.remove();
        this.entries.delete(key);
      }
    }

    for (const [key, w] of wanted) {
      const sig = `${w.markerKind}|${w.sessionKind ?? ""}|${w.availability ?? ""}|${w.count}|${w.dominantKinds.join(",")}|${w.isZoomCluster}|${w.label}|${w.selected}`;
      let e = this.entries.get(key);
      if (!e) {
        const el = document.createElement("button");
        el.type = "button";
        const marker = new this.ml.Marker({ element: el, anchor: "center" }).setLngLat([w.lon, w.lat]).addTo(this.map);
        e = { marker, el, sig: "" };
        this.entries.set(key, e);
      } else {
        e.marker.setLngLat([w.lon, w.lat]);
      }

      e.el.onclick = (ev) => {
        ev.stopPropagation();
        w.act();
      };

      if (e.sig !== sig) {
        e.sig = sig;
        e.el.className = cn(
          "rm-press relative flex cursor-pointer items-center justify-center bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bone",
          w.selected ? "z-20 scale-110" : "z-10",
        );

        if (w.sessionKind && w.availability) {
          const visual = visualIdentityForKind(w.sessionKind);
          buildSingleMarkerContent(
            e.el,
            visual.kind,
            visual.hex,
            visual.fgOnHex,
            visual.markerShape,
            w.availability,
            w.selected,
          );
          e.el.setAttribute("data-session-kind", visual.kind);
          e.el.setAttribute("data-availability", w.availability);
        } else {
          buildMultiMarkerContent(e.el, w.count, w.dominantKinds, w.selected, w.isZoomCluster);
          e.el.removeAttribute("data-session-kind");
          e.el.removeAttribute("data-availability");
        }

        e.el.setAttribute("data-marker-kind", w.markerKind);
        if (w.isZoomCluster) e.el.setAttribute("data-cluster", "true");
        else e.el.removeAttribute("data-cluster");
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

