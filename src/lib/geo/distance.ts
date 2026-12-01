const R = 6371008.8; // mean Earth radius in meters
const rad = (d: number) => (d * Math.PI) / 180;
export type LonLat = readonly [number, number];
/** Great-circle distance in meters (spherical; PostGIS uses the spheroid, so differences stay below ~0.5%). */
export function haversineM(a: LonLat, b: LonLat): number {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function routeLengthM(points: readonly LonLat[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineM(points[i - 1], points[i]);
  return total;
}
