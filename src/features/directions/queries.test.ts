import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));
const rpc = vi.fn();
const createClient = vi.fn(async () => ({ from, rpc }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClient() }));

import { getOrganizerRoute, getVenuePoint, serverNowMs } from "./queries";

const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
/** Hex EWKB for POINT(lng lat) with SRID 4326, the form PostgREST returns for a geography column. */
function ewkb(lng: number, lat: number) {
  const b = new DataView(new ArrayBuffer(25));
  b.setUint8(0, 1); b.setUint32(1, 0x20000001, true); b.setUint32(5, 4326, true); b.setFloat64(9, lng, true); b.setFloat64(17, lat, true);
  return [...new Uint8Array(b.buffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
beforeEach(() => { vi.clearAllMocks(); });

describe("getVenuePoint", () => {
  it("reads only the location column of one approved venue", async () => {
    maybeSingle.mockResolvedValue({ data: { location: ewkb(106.85, -6.5) }, error: null });
    const r = await getVenuePoint(V);
    expect(r).toEqual({ point: { lng: 106.85, lat: -6.5 }, failed: false });
    expect(from).toHaveBeenCalledWith("approved_venues");
    expect(select).toHaveBeenCalledWith("location");
    expect(eq).toHaveBeenCalledWith("id", V);
  });
  it("no row (unknown or not verified, per the existing RLS policy) means no point, not a failure", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getVenuePoint(V)).toEqual({ point: null, failed: false });
  });
  it("a read error is reported as failed", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await getVenuePoint(V)).toEqual({ point: null, failed: true });
  });
  it("an unreadable location yields no point", async () => {
    maybeSingle.mockResolvedValue({ data: { location: "not-a-point" }, error: null });
    expect((await getVenuePoint(V)).point).toBeNull();
  });
  it("does not query for an id that is not a uuid", async () => {
    expect(await getVenuePoint("nope")).toEqual({ point: null, failed: false });
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("getOrganizerRoute", () => {
  const payload = { id: V, title: "Puncak", description: null, distance_m: 12345, waypoints: [], geometry: { type: "LineString", coordinates: [[106.8, -6.5], [106.9, -6.6]] }, created_at: "2026-12-01T00:00:00Z" };
  it("uses the existing get_route RPC and parses the same shape as the participant route", async () => {
    rpc.mockResolvedValue({ data: payload, error: null });
    const r = await getOrganizerRoute(V);
    expect(rpc).toHaveBeenCalledWith("get_route", { p_id: V });
    expect(r.failed).toBe(false);
    expect(r.route).toEqual({ id: V, title: "Puncak", distanceM: 12345, coordinates: [[106.8, -6.5], [106.9, -6.6]] });
  });
  it("null (not the owner's route) is not a failure", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await getOrganizerRoute(V)).toEqual({ route: null, failed: false });
  });
  it("an RPC error or a malformed route fails closed", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    expect(await getOrganizerRoute(V)).toEqual({ route: null, failed: true });
    rpc.mockResolvedValue({ data: { ...payload, geometry: { type: "LineString", coordinates: [[1, 2]] } }, error: null });
    expect(await getOrganizerRoute(V)).toEqual({ route: null, failed: true });
  });
  it("does not call the backend for an id that is not a uuid", async () => {
    expect(await getOrganizerRoute("x")).toEqual({ route: null, failed: false });
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("serverNowMs", () => {
  it("returns the server's current time in milliseconds", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-14T05:00:00Z"));
    expect(serverNowMs()).toBe(Date.parse("2026-12-14T05:00:00Z"));
    vi.useRealTimers();
  });
});
