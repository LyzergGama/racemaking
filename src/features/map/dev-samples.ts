// DEVELOPMENT ONLY: synthetic points so clustering and viewport logic can be exercised before sessions exist (Phase 5).
// Never imported in production builds (see MapScreen). Positions are random offsets around big cities, not real events.
import type { Feature, FeatureCollection, Point } from "geojson";
import { ROW_CAP, type ViewportQuery } from "@/lib/geo/viewport";
const CENTERS: [number, number][] = [[106.85, -6.2], [107.61, -6.91], [112.75, -7.25], [110.37, -7.8], [98.67, 3.59], [119.42, -5.15], [115.22, -8.65], [110.42, -6.97], [104.76, -2.99], [116.83, -1.27]];
function rng(seed: number) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296); }
const ALL: Feature<Point>[] = (() => {
  const r = rng(42); const out: Feature<Point>[] = [];
  for (let i = 0; i < 400; i++) {
    const [lon, lat] = CENTERS[i % CENTERS.length];
    out.push({ type: "Feature", properties: { id: `dev-${i}`, dev: true }, geometry: { type: "Point", coordinates: [lon + (r() - 0.5) * 0.5, lat + (r() - 0.5) * 0.5] } });
  }
  return out;
})();
/** Same shape a Phase 5 RPC-backed provider will have: bbox in, capped GeoJSON out. */
export async function devSamplePoints({ bbox }: ViewportQuery): Promise<FeatureCollection<Point>> {
  const features = ALL.filter(({ geometry: { coordinates: [x, y] } }) => x >= bbox.west && x <= bbox.east && y >= bbox.south && y <= bbox.north).slice(0, ROW_CAP);
  return { type: "FeatureCollection", features };
}
