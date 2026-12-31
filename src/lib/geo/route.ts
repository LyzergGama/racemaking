import { z } from "zod";
import { INDONESIA_BBOX as B, ROUTE_LIMITS as L } from "./constants";
import { routeLengthM } from "./distance";
// Messages are i18n keys. The database re-checks everything; this gives early, friendly errors.
const lon = z.number().finite().min(B.west, "routes.err.bounds").max(B.east, "routes.err.bounds");
const lat = z.number().finite().min(B.south, "routes.err.bounds").max(B.north, "routes.err.bounds");
export const waypointsSchema = z.array(z.tuple([lon, lat]))
  .min(L.minWaypoints, "routes.err.minWaypoints").max(L.maxWaypoints, "routes.err.maxWaypoints")
  .superRefine((pts, ctx) => {
    const len = routeLengthM(pts);
    if (len > L.maxLengthM) ctx.addIssue({ code: "custom", message: "routes.err.tooLong" });
    else if (len < L.minLengthM) ctx.addIssue({ code: "custom", message: "routes.err.tooShort" });
  });
export const routeMetaSchema = z.object({
  title: z.string().trim().min(1, "routes.err.title").max(80, "routes.err.title"),
  description: z.string().trim().max(500, "routes.err.description").transform((v) => (v === "" ? null : v)),
});
export const routeInputSchema = routeMetaSchema.extend({ waypoints: waypointsSchema });
export type Waypoint = [number, number];
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const roundWaypoints = (pts: readonly (readonly number[])[]): Waypoint[] => pts.map((p) => [round6(p[0]), round6(p[1])]);
export const toLineString = (pts: Waypoint[]) => ({ type: "LineString" as const, coordinates: pts });
/** Parses a JSON string of coordinates; returns [] on any problem so validation reports it. */
export function parseWaypoints(raw: string): unknown {
  try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}
