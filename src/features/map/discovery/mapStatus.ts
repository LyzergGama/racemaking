/** How the map itself is doing, independent of session data. */
export type MapStatus = "loading" | "ready" | "failed" | "degraded";

type MapErrorLike = { error?: { url?: string; status?: number } | null; sourceId?: string };

/**
 * Decides what a MapLibre "error" event means.
 *  - Before the style has loaded, a failure of the style document itself is fatal: the map will never become usable.
 *  - Any other error (a tile, sprite or glyph that did not load, or any error once the map is up) leaves a usable map, so it is only "degraded".
 */
export function classifyMapError(ev: MapErrorLike, styleUrl: string, loaded: boolean): "failed" | "degraded" {
  if (loaded) return "degraded";
  const url = ev.error?.url;
  if (typeof url === "string" && url.split("?")[0] === styleUrl.split("?")[0] && !ev.sourceId) return "failed";
  return "degraded";
}
export const MAP_LOAD_TIMEOUT_MS = 20_000;
export const MAP_DEGRADED_NOTICE_MS = 8_000;
