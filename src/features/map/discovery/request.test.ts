import { expect, test } from "vitest";
import { rpcArgs, toDiscoveryRequest } from "./request";
import { vp, WORLD_Z1 } from "./fixtures.test-util";
import { NO_FILTERS } from "./types";

test("a world-wide low-zoom viewport is clamped to the envelope the RPC accepts", () => {
  const r = toDiscoveryRequest(WORLD_Z1);
  expect(r).not.toBeNull();
  expect(r!.bbox).toEqual({ west: 94.5, south: -11.5, east: 141.5, north: 6.5 });
  expect(r!.zoom).toBe(1);
});
test("longitudes beyond +-180 never reach the RPC", () => {
  const r = toDiscoveryRequest(vp(-400, -10, 400, 10, 2));
  expect(r!.bbox.west >= -180 && r!.bbox.east <= 180).toBe(true);
});
test("zoom is floored to the integer the RPC takes and limited to 0..20", () => {
  expect(toDiscoveryRequest(vp(106.7, -6.3, 106.95, -6.1, 12.9))!.zoom).toBe(12);
  expect(toDiscoveryRequest(vp(106.7, -6.3, 106.95, -6.1, 99))!.zoom).toBe(20);
  expect(toDiscoveryRequest(vp(106.7, -6.3, 106.95, -6.1, -3))!.zoom).toBe(0);
});
test("the snapped box always covers the viewport, so panning inside it reuses the key", () => {
  const a = toDiscoveryRequest(vp(106.71, -6.29, 106.94, -6.11, 12))!;
  const b = toDiscoveryRequest(vp(106.711, -6.289, 106.939, -6.111, 12))!;
  expect(a.key).toBe(b.key);
  expect(a.bbox.west <= 106.71 && a.bbox.east >= 106.94 && a.bbox.south <= -6.29 && a.bbox.north >= -6.11).toBe(true);
});
test("viewports with no usable area inside the envelope give no request", () => {
  expect(toDiscoveryRequest(vp(-0.2, 51.4, 0.1, 51.7, 12))).toBeNull();
  expect(toDiscoveryRequest(vp(106, -6, NaN, -5, 12))).toBeNull();
  expect(toDiscoveryRequest(vp(106, -6, 107, -5, Infinity))).toBeNull();
});
test("rpc arguments omit unset filters and pass only the documented parameter names", () => {
  const req = toDiscoveryRequest(vp(106.7, -6.3, 106.95, -6.1, 12))!;
  expect(Object.keys(rpcArgs(req, NO_FILTERS)).sort()).toEqual(["p_east", "p_north", "p_south", "p_west", "p_zoom"]);
  const all = rpcArgs(req, { category: "convoy", vehicleKind: "motorcycle", within: "30d" });
  expect(all.p_category).toBe("convoy");
  expect(all.p_vehicle_kind).toBe("motorcycle");
  expect(all.p_within).toBe("30d");
});
