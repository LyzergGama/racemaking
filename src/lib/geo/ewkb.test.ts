import { describe, expect, it } from "vitest";
import { parseEwkbPoint, parsePoint } from "./ewkb";
// Fixtures were packed with Python's struct module, independently of the parser.
const LE_SRID = "0101000020E6100000D95F764F1EB65A40849ECDAACFD518C0";
const BE_SRID = "0020000001000010E6405AB61E4F765FD9C018D5CFAACD9E84";
const LE_PLAIN = "01010000000000000000405D4000000000000004C0";
describe("parseEwkbPoint", () => {
  it("reads little-endian EWKB with SRID", () => { expect(parseEwkbPoint(LE_SRID)).toEqual({ lng: 106.8456, lat: -6.2088 }); });
  it("reads big-endian EWKB with SRID", () => { expect(parseEwkbPoint(BE_SRID)).toEqual({ lng: 106.8456, lat: -6.2088 }); });
  it("reads plain WKB without SRID", () => { expect(parseEwkbPoint(LE_PLAIN)).toEqual({ lng: 117, lat: -2.5 }); });
  it("rejects garbage, truncation and non-points", () => {
    expect(parseEwkbPoint("")).toBeNull();
    expect(parseEwkbPoint("zz")).toBeNull();
    expect(parseEwkbPoint(LE_SRID.slice(0, 30))).toBeNull();
    expect(parseEwkbPoint("0102000020E6100000" + LE_SRID.slice(18))).toBeNull(); // type 2 = LineString
  });
});
describe("parsePoint", () => {
  it("accepts hex EWKB and GeoJSON, nothing else", () => {
    expect(parsePoint(LE_SRID)).toEqual({ lng: 106.8456, lat: -6.2088 });
    expect(parsePoint({ type: "Point", coordinates: [106.8456, -6.2088] })).toEqual({ lng: 106.8456, lat: -6.2088 });
    expect(parsePoint({ type: "Point", coordinates: ["a", 1] })).toBeNull();
    expect(parsePoint(null)).toBeNull();
    expect(parsePoint(42)).toBeNull();
  });
});
