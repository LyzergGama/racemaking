import { describe, expect, it } from "vitest";
import { asBoundary, asGate, asLine, distanceM, gateHint, impliedDirection, isClosed, layoutHint, lineLengthM, parseGeoJsonText, projector, ringOrientation, type Position } from "./geometry";
import { parseBoundaryInput, parseTrackInput, directionsFor } from "./geometry-schema";
import { geometryDetail, mapGeometryError } from "./geometry-errors";
import { toBoundary, toTrack } from "./geometry-queries";

const sq: Position[] = [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]];
const poly = JSON.stringify({ type: "Polygon", coordinates: [sq] });
const ccw: Position[] = [[0, 0], [0.005, 0], [0.005, 0.003], [0, 0.003], [0, 0]];
const line = (c: Position[]) => JSON.stringify({ type: "LineString", coordinates: c });
const gate = line([[0.0025, -0.0002], [0.0025, 0.0002]]);

describe("GeoJSON parsing", () => {
  it("accepts bare geometry, Feature and single-feature collections", () => {
    const g = JSON.parse(poly);
    for (const v of [g, { type: "Feature", geometry: g, properties: {} }, { type: "FeatureCollection", features: [{ type: "Feature", geometry: g }] }]) expect(parseGeoJsonText(JSON.stringify(v)).ok).toBe(true);
  });
  it("rejects empty, malformed, multi-feature and CRS-tagged input without repairing it", () => {
    expect(parseGeoJsonText("  ")).toEqual({ ok: false, error: "admin.venues.geo.err.geojsonEmpty" });
    expect(parseGeoJsonText("{nope").ok).toBe(false);
    expect(parseGeoJsonText(JSON.stringify({ type: "FeatureCollection", features: [] })).ok).toBe(false);
    expect(parseGeoJsonText(JSON.stringify({ ...JSON.parse(poly), crs: {} })).ok).toBe(false);
  });
});

describe("boundary shape", () => {
  const b = (s: string) => { const p = parseGeoJsonText(s); return p.ok ? asBoundary(p.data) : p; };
  it("accepts closed rings", () => expect(b(poly).ok).toBe(true));
  it("rejects open rings, short rings, points and out-of-range coordinates", () => {
    expect(b(JSON.stringify({ type: "Polygon", coordinates: [sq.slice(0, 4)] })).ok).toBe(false);
    expect(b(JSON.stringify({ type: "Polygon", coordinates: [[[0, 0], [1, 1], [0, 0]]] })).ok).toBe(false);
    expect(b(JSON.stringify({ type: "Point", coordinates: [0, 0] })).ok).toBe(false);
    expect(b(JSON.stringify({ type: "Polygon", coordinates: [[[181, 0], [182, 0], [182, 1], [181, 0]]] })).ok).toBe(false);
  });
  it("accepts a MultiPolygon", () => expect(b(JSON.stringify({ type: "MultiPolygon", coordinates: [[sq]] })).ok).toBe(true));
});

describe("lines, gates and measures", () => {
  it("asLine / asGate enforce type and point counts", () => {
    const p = (s: string) => { const r = parseGeoJsonText(s); if (!r.ok) throw new Error("x"); return r.data; };
    expect(asLine(p(line(ccw))).ok).toBe(true);
    expect(asGate(p(gate)).ok).toBe(true);
    expect(asGate(p(line(ccw))).ok).toBe(false);
    expect(asLine(p(poly)).ok).toBe(false);
  });
  it("measures distance and flags layouts and gates outside the allowed size", () => {
    expect(Math.round(distanceM([0, 0], [0.01, 0]))).toBe(1112);
    expect(lineLengthM(ccw)).toBeGreaterThan(1500);
    expect(layoutHint(ccw)).toBeNull();
    expect(layoutHint([[0, 0], [0.0001, 0], [0.0002, 0], [0.0003, 0]])).toBe("admin.venues.geo.err.layoutLength");
    expect(gateHint([[0.0025, -0.0002], [0.0025, 0.0002]])).toBeNull();
    expect(gateHint([[0, 0], [0, 0.01]])).toBe("admin.venues.geo.err.gateLength");
  });
  it("derives direction from point order, matching the database rule", () => {
    expect(isClosed(ccw)).toBe(true);
    expect(ringOrientation(ccw)).toBe("counterclockwise");
    expect(ringOrientation([...ccw].reverse())).toBe("clockwise");
    expect(impliedDirection(ccw.slice(0, 4))).toBe("forward");
  });
  it("projects into the box", () => {
    const pr = projector([0, 0, 0.01, 0.01], 640, 360);
    const [x, y] = pr([0.005, 0.005]);
    expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(640); expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(360);
  });
});

describe("form parsing", () => {
  it("boundary input needs valid GeoJSON and trims notes", () => {
    expect(parseBoundaryInput({ geojson: "" }).ok).toBe(false);
    const r = parseBoundaryInput({ geojson: poly, notes: "  survey  " });
    expect(r.ok && r.data.notes).toBe("survey");
    expect(parseBoundaryInput({ geojson: poly, notes: "x".repeat(1001) }).ok).toBe(false);
  });
  const base = { name: " Full  Circuit ", layoutKind: "closed_circuit", direction: "counterclockwise", layout: line(ccw), startFinish: gate, finish: "" };
  it("track input is normalised and gates are optional drafts", () => {
    const r = parseTrackInput(base);
    expect(r.ok && r.data.name).toBe("Full Circuit");
    expect(parseTrackInput({ ...base, startFinish: "" }).ok).toBe(true);
  });
  it("rejects wrong direction for the kind, a finish line on a circuit, and a bad gate", () => {
    expect(directionsFor("point_to_point")).toEqual(["forward"]);
    expect(parseTrackInput({ ...base, direction: "forward" })).toMatchObject({ ok: false, field: "direction" });
    expect(parseTrackInput({ ...base, finish: gate })).toMatchObject({ ok: false, field: "finish" });
    expect(parseTrackInput({ ...base, startFinish: line([[0, 0], [0, 0.01]]) })).toMatchObject({ ok: false, field: "startFinish" });
    expect(parseTrackInput({ ...base, name: " " })).toMatchObject({ ok: false, field: "name" });
    expect(parseTrackInput({ ...base, layout: "" })).toMatchObject({ ok: false, field: "layout" });
  });
});

describe("error mapping", () => {
  it.each([
    [{ code: "42501", message: "administrator only" }, "admin.venues.err.forbidden"],
    [{ code: "23505", message: 'duplicate key "venue_boundaries_one_per_venue"' }, "admin.venues.geo.err.boundaryExists"],
    [{ code: "23514", message: "the venue must be approved first" }, "admin.venues.geo.err.venueNotApproved"],
    [{ code: "23514", message: "an approved and verified venue boundary is required" }, "admin.venues.geo.err.needBoundary"],
    [{ code: "23514", message: "the layout and its gates must lie inside the approved venue boundary" }, "admin.venues.geo.err.outsideBoundary"],
    [{ code: "23514", message: "invalid polygon: Self-intersection at or near point 1 1" }, "admin.venues.geo.err.invalidPolygon"],
    [{ code: "23514", message: "start/finish line: a gate must cross the track layout exactly once" }, "admin.venues.geo.err.gate"],
    [{ code: "23514", message: "a verification source link is required" }, "admin.venues.err.needSource"],
    [{ code: "23514", message: "the declared direction contradicts the order of the layout points" }, "admin.venues.geo.err.directionMismatch"],
    [{ code: "23514", message: "something unexpected" }, "admin.venues.err.rejected"],
    [{ code: "XX000", message: "boom" }, "auth.generic"],
  ])("%j -> %s", (e, key) => expect(mapGeometryError(e)).toBe(key));
  it("only shows the database wording for rejected geometry", () => {
    expect(geometryDetail({ code: "23514", message: "invalid polygon: x" })).toBe("invalid polygon: x");
    expect(geometryDetail({ code: "42501", message: "administrator only" })).toBeUndefined();
  });
});

describe("read model parsing", () => {
  const common = { id: "a", venue_id: "v", lifecycle_status: "draft", verification_status: "unverified", verified_at: null, created_at: "t", updated_at: "t", review_blockers: ["x"], approval_blockers: [], links: [{ id: "l", kind: "verification_source", url: "https://a.org", label: null, note: null, created_at: "t" }] };
  it("parses a boundary and a track and drops rows it cannot read", () => {
    const b = toBoundary({ ...common, geometry: JSON.parse(poly), area_m2: 5, notes: null });
    expect(b?.review_blockers).toEqual(["x"]); expect(b?.links).toHaveLength(1);
    expect(toBoundary({ ...common, geometry: { type: "Point", coordinates: [0, 0] } })).toBeNull();
    expect(toBoundary(null)).toBeNull();
    const t = toTrack({ ...common, slug: "s", name: "N", description: null, discipline: "karting", layout_kind: "closed_circuit", direction: "clockwise", layout: JSON.parse(line(ccw)), start_finish_line: null, finish_line: null, layout_length_m: 1800 });
    expect(t?.discipline).toBe("karting"); expect(t?.start_finish_line).toBeNull();
    expect(toTrack({ ...common, layout_kind: "bogus", direction: "clockwise", layout: JSON.parse(line(ccw)) })).toBeNull();
  });
});

import { MIN_CIRCUIT_VERTICES, closeCircuit, keepClosed, pixelDistance } from "./geometry";
describe("closed-circuit drawing", () => {
  const draft: Position[] = [[0, 0], [0.005, 0], [0.005, 0.003], [0, 0.003]];
  it("closing appends the START coordinate as the final coordinate", () => {
    const l = closeCircuit(draft)!;
    expect(l.coordinates).toHaveLength(5);
    expect(l.coordinates[4]).toEqual(l.coordinates[0]);
    expect(isClosed(l.coordinates)).toBe(true);
    expect(draft).toHaveLength(4); // input is not mutated
  });
  it("a closed result passes the same checks as pasted GeoJSON (>=4 points, length, direction)", () => {
    const l = closeCircuit(draft)!;
    const p = parseGeoJsonText(JSON.stringify(l));
    expect(p.ok && asLine(p.data, 4).ok).toBe(true);
    expect(layoutHint(l.coordinates)).toBeNull();
    expect(impliedDirection(l.coordinates)).toBe("counterclockwise");
  });
  it("refuses to close with fewer than 3 vertices", () => {
    expect(MIN_CIRCUIT_VERTICES).toBe(3);
    expect(closeCircuit([])).toBeNull(); expect(closeCircuit([[0, 0], [1, 1]])).toBeNull();
    expect(closeCircuit(draft.slice(0, 3))?.coordinates).toHaveLength(4);
  });
  it("measures pixel distance for the click-START test", () => {
    expect(pixelDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
  it("keeps a closed circuit closed when START or FINISH is dragged, and never touches open lines", () => {
    const closed = closeCircuit(draft)!.coordinates;
    const startMoved = closed.map((c, i) => (i === 0 ? ([0.0001, 0.0001] as Position) : c));
    expect(keepClosed(closed, startMoved)[4]).toEqual([0.0001, 0.0001]);
    const finishMoved = closed.map((c, i) => (i === 4 ? ([0.0002, 0.0002] as Position) : c));
    expect(keepClosed(closed, finishMoved)[0]).toEqual([0.0002, 0.0002]);
    const middle = closed.map((c, i) => (i === 2 ? ([0.006, 0.004] as Position) : c));
    expect(keepClosed(closed, middle)).toBe(middle);
    const open: Position[] = [[0, 0], [0.004, 0], [0.004, 0.003], [0.008, 0.003]];
    const moved: Position[] = [[0.001, 0], ...open.slice(1)];
    expect(keepClosed(open, moved)).toBe(moved);
    expect(keepClosed(null, moved)).toBe(moved);
  });
});
