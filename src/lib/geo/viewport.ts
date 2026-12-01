export type Bbox = { west: number; south: number; east: number; north: number };
export type ViewportQuery = { bbox: Bbox; zoom: number };
/** Hard cap on features per viewport request (ADR 0002). */
export const ROW_CAP = 500;
/** At or below this zoom the server returns aggregated cells; above it, individual points. */
export const CELL_ZOOM_MAX = 8;
export const zoomTier = (zoom: number): "cells" | "points" => (zoom <= CELL_ZOOM_MAX ? "cells" : "points");
export const gridStep = (zoom: number) => 360 / 2 ** (Math.min(Math.max(Math.floor(zoom), 0), 20) + 2);
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** Snaps a bbox outward to a fixed grid so nearby views share one cache key. */
export function snapBbox(b: Bbox, zoom: number): Bbox {
  const s = gridStep(zoom);
  return { west: r6(Math.floor(b.west / s) * s), south: r6(Math.floor(b.south / s) * s), east: r6(Math.ceil(b.east / s) * s), north: r6(Math.ceil(b.north / s) * s) };
}
export function bboxKey(b: Bbox, zoom: number): string {
  const s = snapBbox(b, zoom);
  return `${Math.floor(zoom)}:${s.west},${s.south},${s.east},${s.north}`;
}
