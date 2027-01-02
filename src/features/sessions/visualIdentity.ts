import type { LucideIcon } from "lucide-react";
import { Bike, Compass, Crown, Flag, Gauge, Megaphone, Timer, Users, Zap } from "lucide-react";
import {
  ALL_SESSION_KINDS,
  categoryToSessionKind,
  isSessionKind,
  type SessionCategory,
  type SessionGroup,
  type SessionKind,
} from "./lifecycle";

/**
 * Centralized 9-Kind Session Visual Identity (Phase 9 / ADR 0023 D7).
 *
 * Design rules:
 * - Every one of the 9 SessionKind values has a unique Lucide icon and distinct semantic color.
 * - Color strictly represents SESSION TYPE (RIDE vs RACE / Track Day / Drag Race / Touring / Premium).
 * - Availability / status (open, full, closed, check-in frozen) MUST use separate visual indicators
 *   and never override the session type color.
 * - Reused consistently across map markers, clusters, Quick Join popups, session cards,
 *   session detail headers, session-type filters, and the map legend.
 */
export type MarkerShape = "hex" | "shield" | "chamfer";

export type SessionVisualIdentity = {
  kind: SessionKind;
  group: SessionGroup;
  family: "ride" | "touring" | "premium" | "track_day" | "drag_race";
  iconName:
    | "Users"
    | "Bike"
    | "Megaphone"
    | "Compass"
    | "Crown"
    | "Timer"
    | "Flag"
    | "Gauge"
    | "Zap";
  Icon: LucideIcon;
  /** Primary semantic accent color (hex) for borders, markers, and icon tint. */
  hex: string;
  /** Subtle dark tinted fill for badges/chips on Obsidian/Graphite backgrounds. */
  bgHex: string;
  /** High-contrast foreground color when placed directly on top of `hex`. */
  fgOnHex: "#101114" | "#F2F2F2";
  /** Compact 2–3 character industrial tag for dense HUD/cluster indicators. */
  shortCode: string;
  /** Marker silhouette family so RIDE, RACE, and Premium are distinguishable by shape too. */
  markerShape: MarkerShape;
  /** Safe SVG child primitives matching the exact Lucide 24x24 icon geometry (for MapLibre DOM markers). */
  svgPrimitives: ReadonlyArray<
    | { tag: "path"; attrs: Record<string, string> }
    | { tag: "circle"; attrs: Record<string, string> }
    | { tag: "line"; attrs: Record<string, string> }
    | { tag: "polygon"; attrs: Record<string, string> }
  >;
};

export const SESSION_VISUAL_IDENTITY: Readonly<Record<SessionKind, SessionVisualIdentity>> = {
  // ── RIDE FAMILY (cool lime / cyan / emerald / sky / gold) ──
  meet_up: {
    kind: "meet_up",
    group: "ride",
    family: "ride",
    iconName: "Users",
    Icon: Users,
    hex: "#B6FF00", // Acid Lime — classic street meet
    bgHex: "rgba(182, 255, 0, 0.14)",
    fgOnHex: "#101114",
    shortCode: "MT",
    markerShape: "hex",
    svgPrimitives: [
      { tag: "path", attrs: { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" } },
      { tag: "circle", attrs: { cx: "9", cy: "7", r: "4" } },
      { tag: "path", attrs: { d: "M22 21v-2a4 4 0 0 0-3-3.87" } },
      { tag: "path", attrs: { d: "M16 3.13a4 4 0 0 1 0 7.75" } },
    ],
  },
  group_ride: {
    kind: "group_ride",
    group: "ride",
    family: "ride",
    iconName: "Bike",
    Icon: Bike,
    hex: "#00E5FF", // Electric Cyan — convoy / group ride
    bgHex: "rgba(0, 229, 255, 0.14)",
    fgOnHex: "#101114",
    shortCode: "GR",
    markerShape: "hex",
    svgPrimitives: [
      { tag: "circle", attrs: { cx: "18.5", cy: "17.5", r: "3.5" } },
      { tag: "circle", attrs: { cx: "5.5", cy: "17.5", r: "3.5" } },
      { tag: "circle", attrs: { cx: "15", cy: "5", r: "1" } },
      { tag: "path", attrs: { d: "M12 17.5V14l-3-3 4-3 2 3h2" } },
    ],
  },
  community_event: {
    kind: "community_event",
    group: "ride",
    family: "ride",
    iconName: "Megaphone",
    Icon: Megaphone,
    hex: "#34D399", // Motorsport Emerald — community showcase
    bgHex: "rgba(52, 211, 153, 0.14)",
    fgOnHex: "#101114",
    shortCode: "CM",
    markerShape: "hex",
    svgPrimitives: [
      { tag: "path", attrs: { d: "m3 11 18-5v12L3 14v-3z" } },
      { tag: "path", attrs: { d: "M11.6 16.8a3 3 0 1 1-5.8-1.6" } },
    ],
  },
  touring: {
    kind: "touring",
    group: "ride",
    family: "touring",
    iconName: "Compass",
    Icon: Compass,
    hex: "#38BDF8", // Sky Telemetry Blue — multi-checkpoint touring
    bgHex: "rgba(56, 189, 248, 0.15)",
    fgOnHex: "#101114",
    shortCode: "TR",
    markerShape: "hex",
    svgPrimitives: [
      { tag: "circle", attrs: { cx: "12", cy: "12", r: "10" } },
      { tag: "polygon", attrs: { points: "16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" } },
    ],
  },
  premium_event: {
    kind: "premium_event",
    group: "ride",
    family: "premium",
    iconName: "Crown",
    Icon: Crown,
    hex: "#FBBF24", // Podium Gold — global premium event
    bgHex: "rgba(251, 191, 36, 0.16)",
    fgOnHex: "#101114",
    shortCode: "PM",
    markerShape: "chamfer",
    svgPrimitives: [
      {
        tag: "path",
        attrs: { d: "M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" },
      },
      { tag: "path", attrs: { d: "M5 21h14" } },
    ],
  },

  // ── RACE FAMILY (signal orange / racing red / turbo amber / crimson flame) ──
  track_day_solo: {
    kind: "track_day_solo",
    group: "compete",
    family: "track_day",
    iconName: "Timer",
    Icon: Timer,
    hex: "#FF4D24", // Signal Orange — solo circuit time-attack
    bgHex: "rgba(255, 77, 36, 0.16)",
    fgOnHex: "#101114",
    shortCode: "TS",
    markerShape: "shield",
    svgPrimitives: [
      { tag: "line", attrs: { x1: "10", x2: "14", y1: "2", y2: "2" } },
      { tag: "line", attrs: { x1: "12", x2: "15", y1: "14", y2: "11" } },
      { tag: "circle", attrs: { cx: "12", cy: "14", r: "8" } },
    ],
  },
  track_day_multiplayer: {
    kind: "track_day_multiplayer",
    group: "compete",
    family: "track_day",
    iconName: "Flag",
    Icon: Flag,
    hex: "#EF4444", // Racing Red — multiplayer track day
    bgHex: "rgba(239, 68, 68, 0.16)",
    fgOnHex: "#101114",
    shortCode: "TM",
    markerShape: "shield",
    svgPrimitives: [
      { tag: "path", attrs: { d: "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" } },
      { tag: "line", attrs: { x1: "4", x2: "4", y1: "22", y2: "15" } },
    ],
  },
  drag_race_solo: {
    kind: "drag_race_solo",
    group: "compete",
    family: "drag_race",
    iconName: "Gauge",
    Icon: Gauge,
    hex: "#FB923C", // Turbo Amber — solo drag strip run
    bgHex: "rgba(251, 146, 60, 0.16)",
    fgOnHex: "#101114",
    shortCode: "DS",
    markerShape: "shield",
    svgPrimitives: [
      { tag: "path", attrs: { d: "m12 14 4-4" } },
      { tag: "path", attrs: { d: "M3.34 19a10 10 0 1 1 17.32 0" } },
    ],
  },
  drag_race_multiplayer: {
    kind: "drag_race_multiplayer",
    group: "compete",
    family: "drag_race",
    iconName: "Zap",
    Icon: Zap,
    hex: "#F43F5E", // Crimson Flame — head-to-head multiplayer drag
    bgHex: "rgba(244, 63, 94, 0.16)",
    fgOnHex: "#101114",
    shortCode: "DM",
    markerShape: "shield",
    svgPrimitives: [
      {
        tag: "path",
        attrs: { d: "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" },
      },
    ],
  },
};

export const ALL_VISUAL_IDENTITIES: ReadonlyArray<SessionVisualIdentity> = ALL_SESSION_KINDS.map(
  (k) => SESSION_VISUAL_IDENTITY[k],
);

/** Resolves a canonical 9-kind SessionKind from an optional session_kind and legacy category. */
export function resolveSessionKind(
  sessionKind: SessionKind | string | null | undefined,
  category: SessionCategory,
): SessionKind {
  if (sessionKind && isSessionKind(sessionKind)) return sessionKind;
  return categoryToSessionKind(category);
}

/** Returns the centralized visual identity config for a SessionKind or legacy SessionCategory. */
export function getSessionVisualIdentity(
  sessionKind: SessionKind | string | null | undefined,
  category: SessionCategory,
): SessionVisualIdentity {
  return SESSION_VISUAL_IDENTITY[resolveSessionKind(sessionKind, category)];
}

/** Direct lookup by strict SessionKind. */
export function visualIdentityForKind(kind: SessionKind): SessionVisualIdentity {
  return SESSION_VISUAL_IDENTITY[kind];
}

/**
 * Availability indicator state kept strictly SEPARATE from session type color (ADR 0023 D7).
 */
export type SessionAvailabilityState = "open" | "full" | "closed" | "frozen" | "upcoming";

export function deriveAvailabilityState(input: {
  status: string;
  acceptsRequests: boolean;
  registrationClosed?: boolean;
}): SessionAvailabilityState {
  if (input.status === "full") return "full";
  if (input.registrationClosed) return "closed";
  if (input.status === "published") return "upcoming";
  if (input.status === "open" && !input.acceptsRequests) return "frozen";
  if (input.acceptsRequests) return "open";
  return "closed";
}

/**
 * Builds a safe SVG DOM element (using createElementNS, never innerHTML) matching the exact Lucide icon
 * for MapLibre HTML markers so map markers and React UI always stay visually identical.
 */
export function createSessionMarkerSvg(
  kind: SessionKind,
  size: number,
  strokeColor: string,
): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const cfg = SESSION_VISUAL_IDENTITY[kind];
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", strokeColor);
  svg.setAttribute("stroke-width", "2.25");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const prim of cfg.svgPrimitives) {
    const el = document.createElementNS(ns, prim.tag);
    for (const [k, v] of Object.entries(prim.attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}
