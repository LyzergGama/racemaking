import { expect, test } from "vitest";
import { ROUTE_LIMITS } from "./constants";
import { haversineM, routeLengthM } from "./distance";
import { parseWaypoints, roundWaypoints, routeInputSchema } from "./route";
import { bboxKey, snapBbox, zoomTier, gridStep } from "./viewport";
import { resolveMapProvider } from "../map/provider";

const JKT: [number, number] = [106.8456, -6.2088], BDG: [number, number] = [107.6191, -6.9175];
const base = { title: "Tur", description: "" };
test("haversine is close to the known Jakarta to Bandung distance", () => {
  const d = haversineM(JKT, BDG);
  expect(d).toBeGreaterThan(115_000); expect(d).toBeLessThan(122_000);
  expect(routeLengthM([JKT, BDG, JKT])).toBeCloseTo(2 * d, 0);
});
test("route schema enforces waypoint count, length and bounds", () => {
  expect(routeInputSchema.safeParse({ ...base, waypoints: [JKT, BDG] }).success).toBe(true);
  expect(routeInputSchema.safeParse({ ...base, waypoints: [JKT] }).success).toBe(false);
  const many = (n: number) => Array.from({ length: n }, (_, i) => [106 + i * 0.001, -6]);
  expect(routeInputSchema.safeParse({ ...base, waypoints: many(ROUTE_LIMITS.maxWaypoints) }).success).toBe(true);
  expect(routeInputSchema.safeParse({ ...base, waypoints: many(ROUTE_LIMITS.maxWaypoints + 1) }).success).toBe(false);
  expect(routeInputSchema.safeParse({ ...base, waypoints: [[95.32, 5.55], [140.4, -8.5]] }).success).toBe(false); // > 2,000 km
  expect(routeInputSchema.safeParse({ ...base, waypoints: [[95.32, 5.55], [106.85, -6.2]] }).success).toBe(true); // under 2,000 km
  expect(routeInputSchema.safeParse({ ...base, waypoints: [[-0.12, 51.5], [-0.1, 51.6]] }).success).toBe(false); // outside Indonesia
  expect(routeInputSchema.safeParse({ ...base, waypoints: [JKT, [106.8457, -6.2088]] }).success).toBe(false); // too short
  expect(routeInputSchema.safeParse({ ...base, title: "", waypoints: [JKT, BDG] }).success).toBe(false);
  expect(routeInputSchema.safeParse({ ...base, waypoints: [[NaN, -6], BDG] }).success).toBe(false);
});
test("waypoint parsing and rounding", () => {
  expect(parseWaypoints("not json")).toEqual([]);
  expect(parseWaypoints('{"a":1}')).toEqual([]);
  expect(roundWaypoints([[106.84561234567, -6.20881234567]])).toEqual([[106.845612, -6.208812]]);
});
test("viewport snapping shares cache keys for nearby views and always covers the original", () => {
  const a = { west: 106.81, south: -6.31, east: 106.95, north: -6.2 };
  const cell = snapBbox(a, 12);
  const inner = { west: cell.west + 0.002, south: cell.south + 0.002, east: cell.east - 0.002, north: cell.north - 0.002 };
  const moved = { west: inner.west + 0.0005, south: inner.south + 0.0005, east: inner.east - 0.0005, north: inner.north - 0.0005 };
  expect(bboxKey(inner, 12.2)).toBe(bboxKey(moved, 12.7));
  expect(bboxKey(a, 12)).not.toBe(bboxKey(a, 8));
  const s = snapBbox(a, 12);
  expect(s.west).toBeLessThanOrEqual(a.west); expect(s.east).toBeGreaterThanOrEqual(a.east);
  expect(s.south).toBeLessThanOrEqual(a.south); expect(s.north).toBeGreaterThanOrEqual(a.north);
  expect(gridStep(8)).toBeGreaterThan(gridStep(12));
  expect(zoomTier(6)).toBe("cells"); expect(zoomTier(10)).toBe("points");
});
test("map provider config assembles the key without hardcoding a vendor", () => {
  const src = { mapStyleUrl: "https://tiles.example/style.json", mapApiKey: "K", mapApiKeyParam: "token", mapAttribution: "© Example", mapLogoUrl: "https://tiles.example/logo.svg", mapLogoLink: "https://example.com" };
  const p = resolveMapProvider(src);
  expect(p?.styleUrl).toBe("https://tiles.example/style.json?token=K");
  expect(p?.logo?.src).toBe("https://tiles.example/logo.svg");
  expect(resolveMapProvider({ ...src, mapStyleUrl: undefined })).toBeNull();
  expect(resolveMapProvider({ ...src, mapStyleUrl: "javascript:alert(1)" })).toBeNull();
});
