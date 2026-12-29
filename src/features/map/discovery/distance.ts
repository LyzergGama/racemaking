import { DISCOVERY_RADIUS_M } from "./types";

const oneDecimal = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const wholeNumber = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });

/**
 * Formats distance from the user's discovery origin to a session's public_location.
 * Sub-kilometre distances collapse to "< 1 km" so coarse 0.05 deg cells never imply street-level precision.
 */
export function formatDiscoveryDistance(distanceM: number): string {
  if (!Number.isFinite(distanceM) || distanceM < 1000) return "< 1 km";
  const clamped = Math.min(distanceM, DISCOVERY_RADIUS_M);
  if (clamped < 9_950) return `${oneDecimal.format(clamped / 1000)} km`;
  return `${wholeNumber.format(Math.min(100, Math.round(clamped / 1000)))} km`;
}
