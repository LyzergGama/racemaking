import { expect, test } from "vitest";
import { haversineM } from "@/lib/geo/distance";
import { geodesicCircleBounds, geodesicCircleGeoJSON, geodesicCircleRing } from "./circle";
import { DISCOVERY_RADIUS_M } from "./types";

test("geodesicCircleRing produces a closed 100 km ring accurately matching haversine distance", () => {
  const center = { lat: -6.2, lng: 106.82 };
  const ring = geodesicCircleRing(center, DISCOVERY_RADIUS_M, 96);
  expect(ring).toHaveLength(97);
  expect(ring[0]).toEqual(ring[ring.length - 1]);
  for (const [lng, lat] of ring) {
    const d = haversineM([center.lng, center.lat], [lng, lat]);
    expect(Math.abs(d - DISCOVERY_RADIUS_M)).toBeLessThan(1); // exact spherical formula
  }
});

test("geodesicCircleGeoJSON wraps the polygon with fixed radius metadata", () => {
  const fc = geodesicCircleGeoJSON({ lat: -6.2, lng: 106.82 });
  expect(fc.type).toBe("FeatureCollection");
  expect(fc.features).toHaveLength(1);
  expect(fc.features[0].geometry.type).toBe("Polygon");
  expect(fc.features[0].properties.radius_m).toBe(100_000);
});

test("geodesicCircleBounds encloses all vertices of the 100 km circle", () => {
  const center = { lat: -6.2, lng: 106.82 };
  const [[west, south], [east, north]] = geodesicCircleBounds(center);
  expect(west).toBeLessThan(center.lng);
  expect(east).toBeGreaterThan(center.lng);
  expect(south).toBeLessThan(center.lat);
  expect(north).toBeGreaterThan(center.lat);
  // 100 km at -6.2 deg lat is roughly ~0.9 deg in each cardinal direction
  expect(east - west).toBeGreaterThan(1.7);
  expect(east - west).toBeLessThan(2.0);
  expect(north - south).toBeGreaterThan(1.7);
  expect(north - south).toBeLessThan(2.0);
});
