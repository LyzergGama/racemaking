/** Reads a point from what PostgREST returns for a geography(Point) column: hex EWKB, or a GeoJSON Point. */
export type LngLat = { lng: number; lat: number };
const HEX = /^(?:[0-9a-fA-F]{2})+$/;
const SRID_FLAG = 0x20000000, Z_FLAG = 0x80000000, M_FLAG = 0x40000000;
export function parseEwkbPoint(hex: string): LngLat | null {
  if (!HEX.test(hex) || hex.length < 42) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const v = new DataView(bytes.buffer);
  const le = bytes[0] === 1;
  if (bytes[0] !== 0 && bytes[0] !== 1) return null;
  const type = v.getUint32(1, le);
  if ((type & 0xff) !== 1) return null; // not a Point
  let at = 5;
  if (type & SRID_FLAG) at += 4;
  const dims = 2 + ((type & Z_FLAG) !== 0 ? 1 : 0) + ((type & M_FLAG) !== 0 ? 1 : 0);
  if (bytes.length < at + dims * 8) return null;
  const lng = v.getFloat64(at, le), lat = v.getFloat64(at + 8, le);
  return Number.isFinite(lng) && Number.isFinite(lat) ? { lng, lat } : null;
}
export function parsePoint(value: unknown): LngLat | null {
  if (typeof value === "string") return parseEwkbPoint(value);
  if (value && typeof value === "object") {
    const g = value as { type?: unknown; coordinates?: unknown };
    if (g.type === "Point" && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      const [lng, lat] = g.coordinates as unknown[];
      if (typeof lng === "number" && typeof lat === "number" && Number.isFinite(lng) && Number.isFinite(lat)) return { lng, lat };
    }
  }
  return null;
}
