import { DISCOVERY_RADIUS_M } from "./types";

const EARTH_RADIUS_M = 6_371_008.8; // mean WGS84 Earth radius in metres (matches src/lib/geo/distance.ts)
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export type OriginPoint = { lat: number; lng: number };

function normalizeLng(lng: number): number {
  let x = ((lng + 180) % 360 + 360) % 360 - 180;
  if (x === -180 && lng > 0) x = 180;
  return x;
}

/**
 * Destination point along a great circle from `origin` at `distanceM` metres along `bearingRad` radians clockwise from North.
 */
function destinationPoint(origin: OriginPoint, distanceM: number, bearingRad: number): [number, number] {
  const lat1 = origin.lat * DEG_TO_RAD;
  const lng1 = origin.lng * DEG_TO_RAD;
  const ang = distanceM / EARTH_RADIUS_M;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(ang);
  const cosAng = Math.cos(ang);

  const sinLat2 = Math.max(-1, Math.min(1, sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(bearingRad)));
  const lat2 = Math.asin(sinLat2);
  const lng2 = lng1 + Math.atan2(Math.sin(bearingRad) * sinAng * cosLat1, cosAng - sinLat1 * sinLat2);

  return [normalizeLng(lng2 * RAD_TO_DEG), Math.max(-90, Math.min(90, lat2 * RAD_TO_DEG))];
}

/** Returns a closed geodesic polygon ring ([lng, lat][]) approximating a true circle of `radiusM` around `origin`. */
export function geodesicCircleRing(origin: OriginPoint, radiusM: number = DISCOVERY_RADIUS_M, steps = 96): [number, number][] {
  const n = Math.max(12, Math.floor(steps));
  const ring: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const bearing = (2 * Math.PI * i) / n;
    ring.push(destinationPoint(origin, radiusM, bearing));
  }
  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

/** GeoJSON FeatureCollection containing the fixed-radius geodesic discovery boundary polygon. */
export function geodesicCircleGeoJSON(origin: OriginPoint, radiusM: number = DISCOVERY_RADIUS_M, steps = 96) {
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: { radius_m: radiusM },
        geometry: {
          type: "Polygon" as const,
          coordinates: [geodesicCircleRing(origin, radiusM, steps)],
        },
      },
    ],
  };
}

/** Bounding box [[west, south], [east, north]] enclosing the geodesic circle for camera framing / re-centering. */
export function geodesicCircleBounds(origin: OriginPoint, radiusM: number = DISCOVERY_RADIUS_M): [[number, number], [number, number]] {
  const ring = geodesicCircleRing(origin, radiusM, 64);
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [
    [west, south],
    [east, north],
  ];
}
