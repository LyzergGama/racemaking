/**
 * Lightweight, safe tactile haptic feedback helper for mobile browsers that support the Vibration API.
 * Automatically silenced when `prefers-reduced-motion: reduce` is active or when unavailable.
 */

export type HapticPattern = "tap" | "select" | "confirm" | "warn";

const PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 8,
  select: 12,
  confirm: [12, 36, 16],
  warn: [20, 40, 20],
};

function isReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function triggerHaptic(pattern: HapticPattern = "tap"): boolean {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
  if (isReducedMotion()) return false;
  try {
    return navigator.vibrate(PATTERNS[pattern]);
  } catch {
    return false;
  }
}
