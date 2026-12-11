import { describe, expect, it } from "vitest";
import { parseSessionGeometry, toPreviewData } from "./geometry";

const poly = { type: "Polygon", coordinates: [[[106.0, -6.0], [106.1, -6.0], [106.1, -5.9], [106.0, -5.9], [106.0, -6.0]]] };
const line = (c: number[][]) => ({ type: "LineString", coordinates: c });
const track = {
  name: "Full", discipline: "road_racing", layout_kind: "closed_circuit", direction: "clockwise", length_m: 2500,
  layout: line([[106.01, -5.99], [106.05, -5.99], [106.05, -5.95], [106.01, -5.95], [106.01, -5.99]]),
  start_finish_line: line([[106.03, -5.9905], [106.03, -5.9895]]), finish_line: null,
};
const ok = { venue: { name: "Sirkuit A", province: "Jawa Barat" }, boundary: poly, track };

describe("parseSessionGeometry", () => {
  it("parses the public projection and keeps only what is drawn", () => {
    const g = parseSessionGeometry(ok)!;
    expect(g.venue).toEqual({ name: "Sirkuit A", province: "Jawa Barat" });
    expect(g.boundary?.type).toBe("Polygon");
    expect(g.track).toMatchObject({ name: "Full", layoutKind: "closed_circuit", direction: "clockwise", lengthM: 2500, finish: null });
  });
  it("is fail-closed: null, arrays, missing venue or nothing drawable yield null", () => {
    for (const bad of [null, undefined, [], "x", 3, {}, { venue: { name: "" }, boundary: poly }, { venue: { name: "A" }, boundary: null, track: null }]) expect(parseSessionGeometry(bad)).toBeNull();
  });
  it("drops a malformed boundary but keeps a valid track, and the reverse", () => {
    const g1 = parseSessionGeometry({ ...ok, boundary: { type: "Polygon", coordinates: [[[1, 1], [2, 2]]] } })!;
    expect(g1.boundary).toBeNull(); expect(g1.track).not.toBeNull();
    const g2 = parseSessionGeometry({ ...ok, track: { ...track, layout: { type: "Point", coordinates: [1, 1] } } })!;
    expect(g2.track).toBeNull(); expect(g2.boundary).not.toBeNull();
  });
  it("hides the whole layout when a gate is malformed instead of drawing a guess", () => {
    expect(parseSessionGeometry({ ...ok, track: { ...track, start_finish_line: line([[106.03, -5.99]]) } })!.track).toBeNull();
    expect(parseSessionGeometry({ ...ok, track: { ...track, finish_line: line([[1, 1], [2, 2], [3, 3]]) } })!.track).toBeNull();
  });
  it("rejects out-of-range coordinates and ignores unknown fields such as evidence or notes", () => {
    expect(parseSessionGeometry({ ...ok, boundary: { type: "Polygon", coordinates: [[[500, 0], [1, 0], [1, 1], [500, 0]]] }, track: null })).toBeNull();
    const g = parseSessionGeometry({ ...ok, evidence: "secret", notes: "n", verification_links: ["x"], venue: { name: "A", province: "P", operator_contact: "c" } })!;
    expect(JSON.stringify(g)).not.toMatch(/secret|operator_contact|verification_links|notes/);
  });
  it("accepts a MultiPolygon boundary and a finish gate for point-to-point layouts", () => {
    const g = parseSessionGeometry({ ...ok, boundary: { type: "MultiPolygon", coordinates: [poly.coordinates] }, track: { ...track, layout_kind: "point_to_point", direction: "forward", finish_line: line([[106.04, -5.96], [106.04, -5.95]]) } })!;
    expect(g.boundary?.type).toBe("MultiPolygon"); expect(g.track?.finish).not.toBeNull();
  });
  it("toPreviewData draws the stored boundary and one active track with its gates only", () => {
    const d = toPreviewData(parseSessionGeometry({ ...ok, track: { ...track, finish_line: line([[106.04, -5.96], [106.04, -5.95]]) } })!);
    expect(d.boundary).not.toBeNull();
    expect(d.tracks).toHaveLength(1);
    expect(d.tracks![0]).toMatchObject({ active: true });
    expect(d.tracks![0].gates).toHaveLength(2);
    expect(toPreviewData(parseSessionGeometry({ ...ok, track: null })!).tracks).toEqual([]);
  });
});
