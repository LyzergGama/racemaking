import type { ManeuverModifier, RouteStep } from "./types";

/**
 * Pure Indonesian turn-by-turn instruction & telemetry formatters for automotive/motorcycle HUD clarity.
 * Kept short and scannable so riders can read maneuvers in a single glance.
 */

function modifierPhrase(modifier: ManeuverModifier): string {
  switch (modifier) {
    case "sharp_left":
      return "Belok tajam kiri";
    case "left":
      return "Belok kiri";
    case "slight_left":
      return "Ambil agak ke kiri";
    case "sharp_right":
      return "Belok tajam kanan";
    case "right":
      return "Belok kanan";
    case "slight_right":
      return "Ambil agak ke kanan";
    case "uturn":
      return "Putar balik";
    case "straight":
    default:
      return "Lurus terus";
  }
}

export function formatStepInstruction(step: Pick<RouteStep, "maneuverType" | "modifier" | "roadName" | "instruction" | "exitNumber">): string {
  const road = step.roadName.trim();
  const onto = road ? ` ke ${road}` : "";
  const onRoad = road ? ` di ${road}` : "";

  switch (step.maneuverType) {
    case "depart":
      return road ? `Mulai perjalanan menuju ${road}` : "Mulai perjalanan mengikuti rute";
    case "arrive":
      return road ? `Tiba di tujuan (${road})` : "Tiba di tujuan";
    case "uturn":
      return `Putar balik${onRoad}`;
    case "roundabout": {
      const exit = step.exitNumber ? `pintu keluar ke-${step.exitNumber}` : "pintu keluar berikutnya";
      return `Di bundaran, ambil ${exit}${onto}`;
    }
    case "fork": {
      const side =
        step.modifier === "left" || step.modifier === "slight_left" || step.modifier === "sharp_left"
          ? "kiri"
          : step.modifier === "right" || step.modifier === "slight_right" || step.modifier === "sharp_right"
            ? "kanan"
            : "lurus";
      return `Di persimpangan, ambil jalur ${side}${onto}`;
    }
    case "merge":
      return `Masuk ke arus jalan${onto}`;
    case "off_ramp":
      return `Keluar jalur${onto}`;
    case "on_ramp":
      return `Masuk jalur penghubung${onto}`;
    case "continue":
      return road ? `Lurus terus di ${road}` : "Lurus terus mengikuti jalan";
    case "turn":
    default:
      return `${modifierPhrase(step.modifier)}${onto}`;
  }
}

/** Formats navigation distance for high-contrast HUD display (e.g. "250 m", "1,4 km", "18 km"). */
export function formatNavDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "--";
  if (meters < 1000) {
    const rounded = meters < 50 ? Math.max(0, Math.round(meters / 5) * 5) : Math.round(meters / 10) * 10;
    return `${rounded} m`;
  }
  const km = meters / 1000;
  if (km < 10) {
    return `${km.toFixed(1).replace(".", ",")} km`;
  }
  return `${Math.round(km)} km`;
}

/** Formats remaining/estimated travel duration concisely (e.g. "1 mnt", "24 mnt", "1 jam 15 mnt"). */
export function formatNavDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "--";
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} mnt`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hours} jam` : `${hours} jam ${rem} mnt`;
}

/** Formats estimated arrival clock as HH:MM (24-hour automotive style). */
export function formatEtaClock(etaMs: number): string {
  if (!Number.isFinite(etaMs)) return "--:--";
  const d = new Date(etaMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Formats speed in km/h integer (returns 0 when stationary or below 2 km/h noise floor). */
export function formatSpeedKmh(speedMps: number | null): number {
  if (speedMps === null || !Number.isFinite(speedMps) || speedMps < 0) return 0;
  const kmh = speedMps * 3.6;
  return kmh < 2 ? 0 : Math.round(kmh);
}
