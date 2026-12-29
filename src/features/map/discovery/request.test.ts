import { expect, test } from "vitest";
import { requestKey, rpcArgs, toNearbyRequest } from "./request";
import { JAKARTA_ORIGIN, origin } from "./fixtures.test-util";
import { NO_FILTERS } from "./types";

test("toNearbyRequest accepts valid WGS84 coordinates and rejects null, NaN, Infinity, or out-of-range values", () => {
  expect(toNearbyRequest(JAKARTA_ORIGIN)).toEqual({
    lat: -6.2,
    lng: 106.82,
    acquiredAt: JAKARTA_ORIGIN.acquiredAt,
    key: `${JAKARTA_ORIGIN.acquiredAt}:-6.200000,106.820000`,
  });
  expect(toNearbyRequest(null)).toBeNull();
  expect(toNearbyRequest(origin(NaN, 106.82))).toBeNull();
  expect(toNearbyRequest(origin(-6.2, Infinity))).toBeNull();
  expect(toNearbyRequest(origin(91, 106.82))).toBeNull();
  expect(toNearbyRequest(origin(-6.2, -181))).toBeNull();
});

test("distinct acquiredAt produces distinct request keys even for identical coordinates (Refresh Location)", () => {
  const a = toNearbyRequest(origin(-6.2, 106.82, 1000))!;
  const b = toNearbyRequest(origin(-6.2, 106.82, 2000))!;
  expect(requestKey(a, NO_FILTERS, "distance")).not.toBe(requestKey(b, NO_FILTERS, "distance"));
});

test("rpcArgs passes only documented sessions_nearby parameters and NEVER sends a client radius", () => {
  const req = toNearbyRequest(JAKARTA_ORIGIN)!;
  const base = rpcArgs(req, NO_FILTERS, "distance");
  expect(Object.keys(base).sort()).toEqual(["p_lat", "p_lng", "p_sort"]);
  expect(base).toEqual({ p_lat: -6.2, p_lng: 106.82, p_sort: "distance" });
  expect("p_radius" in base || "p_radius_m" in base || "radius_m" in base).toBe(false);

  const filtered = rpcArgs(req, { category: "convoy", vehicleKind: "motorcycle", within: "30d" }, "starts_at");
  expect(filtered).toEqual({
    p_lat: -6.2,
    p_lng: 106.82,
    p_category: "convoy",
    p_vehicle_kind: "motorcycle",
    p_within: "30d",
    p_sort: "starts_at",
  });
});
