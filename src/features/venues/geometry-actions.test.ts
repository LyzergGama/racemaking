import { beforeEach, describe, expect, it, vi } from "vitest";
const rpc = vi.fn();
let user: { id: string } | null = { id: "u1" };
let role: string | null = "admin";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: role ? { role } : null }) }) }) }), rpc }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
import { addGeoLink, removeGeoLink, saveBoundary, saveTrack, setGeoLifecycle, setGeoVerification } from "./geometry-actions";
const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", B = "7a2d4d63-1b52-4d4f-8e63-2d2d2d2d2d2d";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const poly = JSON.stringify({ type: "Polygon", coordinates: [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]] });
const layout = JSON.stringify({ type: "LineString", coordinates: [[0, 0], [0.005, 0], [0.005, 0.003], [0, 0.003], [0, 0]] });
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: B, error: null }); user = { id: "u1" }; role = "admin"; });

describe("authorization", () => {
  it.each([
    ["saveBoundary", () => saveBoundary({}, fd({ venueId: V, geojson: poly }))],
    ["saveTrack", () => saveTrack({}, fd({ venueId: V, name: "X", layoutKind: "closed_circuit", direction: "counterclockwise", layout }))],
    ["setGeoLifecycle", () => setGeoLifecycle({}, fd({ subject: "track", id: B, venueId: V, to: "approved" }))],
    ["setGeoVerification", () => setGeoVerification({}, fd({ subject: "boundary", id: B, venueId: V, level: "verified" }))],
    ["addGeoLink", () => addGeoLink({}, fd({ subject: "boundary", id: B, venueId: V, kind: "verification_source", url: "https://a.org" }))],
    ["removeGeoLink", () => removeGeoLink({}, fd({ subject: "track", id: B, venueId: V, linkId: B }))],
  ])("%s: non-admins are refused before any database call", async (_n, run) => {
    for (const r of ["user", "moderator"]) { role = r; expect(await run()).toEqual({ error: "admin.venues.err.forbidden" }); }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("anonymous goes to login", async () => { user = null; await expect(saveBoundary({}, fd({ venueId: V, geojson: poly }))).rejects.toThrow("redirect:/login"); });
});

describe("saveBoundary", () => {
  it("creates through the RPC and returns to the venue", async () => {
    await expect(saveBoundary({}, fd({ venueId: V, geojson: poly, notes: "n" }))).rejects.toThrow(`redirect:/admin/venues/${V}`);
    expect(rpc).toHaveBeenCalledWith("admin_create_venue_boundary", { p_venue_id: V, p_geojson: JSON.parse(poly), p_notes: "n" });
  });
  it("updates when a boundary id is posted", async () => {
    await expect(saveBoundary({}, fd({ venueId: V, boundaryId: B, geojson: poly }))).rejects.toThrow("redirect:");
    expect(rpc).toHaveBeenCalledWith("admin_update_venue_boundary", expect.objectContaining({ p_id: B }));
  });
  it("rejects bad geometry without calling the database and never invents any", async () => {
    expect(await saveBoundary({}, fd({ venueId: V, geojson: "" }))).toMatchObject({ field: "geojson" });
    expect(await saveBoundary({}, fd({ venueId: "nope", geojson: poly }))).toEqual({ error: "admin.venues.err.notFound" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("surfaces the database's reason for a rejected polygon", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23514", message: "invalid polygon: Self-intersection" } });
    expect(await saveBoundary({}, fd({ venueId: V, geojson: poly }))).toEqual({ error: "admin.venues.geo.err.invalidPolygon", detail: "invalid polygon: Self-intersection", field: "geojson" });
  });
});

describe("saveTrack", () => {
  const form = { venueId: V, name: "Full", layoutKind: "closed_circuit", direction: "counterclockwise", layout };
  it("creates a configuration under its parent venue and redirects to it", async () => {
    await expect(saveTrack({}, fd(form))).rejects.toThrow(`redirect:/admin/venues/${V}/tracks/${B}`);
    expect(rpc).toHaveBeenCalledWith("admin_create_track_configuration", { p_venue_id: V, p_data: expect.objectContaining({ name: "Full", layout_kind: "closed_circuit", start_finish_line: null }) });
  });
  it("maps a duplicate name", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "track_configurations_name_live_key" } });
    expect(await saveTrack({}, fd(form))).toMatchObject({ error: "admin.venues.geo.err.trackDuplicate", field: "name" });
  });
});

describe("review actions", () => {
  it("routes boundary and track operations to their own RPCs", async () => {
    await setGeoLifecycle({}, fd({ subject: "boundary", id: B, venueId: V, to: "under_review" }));
    expect(rpc).toHaveBeenLastCalledWith("admin_set_boundary_lifecycle", { p_id: B, p_to: "under_review", p_note: null });
    await setGeoLifecycle({}, fd({ subject: "track", id: B, venueId: V, to: "rejected", note: "bad" }));
    expect(rpc).toHaveBeenLastCalledWith("admin_set_track_lifecycle", { p_id: B, p_to: "rejected", p_note: "bad" });
    await setGeoVerification({}, fd({ subject: "track", id: B, venueId: V, level: "verified" }));
    expect(rpc).toHaveBeenLastCalledWith("admin_set_track_verification", { p_id: B, p_level: "verified", p_note: null });
    await addGeoLink({}, fd({ subject: "track", id: B, venueId: V, kind: "verification_source", url: "https://a.org/x" }));
    expect(rpc).toHaveBeenLastCalledWith("admin_add_track_link", { p_track_id: B, p_kind: "verification_source", p_url: "https://a.org/x", p_label: null, p_note: null });
    await removeGeoLink({}, fd({ subject: "boundary", id: B, venueId: V, linkId: B }));
    expect(rpc).toHaveBeenLastCalledWith("admin_remove_boundary_link", { p_link_id: B });
  });
  it("rejects unknown subjects, statuses and non-http evidence before the database", async () => {
    rpc.mockClear();
    expect(await setGeoLifecycle({}, fd({ subject: "venue", id: B, venueId: V, to: "approved" }))).toEqual({ error: "admin.venues.err.notFound" });
    expect(await setGeoLifecycle({}, fd({ subject: "track", id: B, venueId: V, to: "bogus" }))).toEqual({ error: "admin.venues.err.transition" });
    expect(await addGeoLink({}, fd({ subject: "track", id: B, venueId: V, kind: "official", url: "javascript:alert(1)" }))).toMatchObject({ field: "url" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns the database error for a blocked approval", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23514", message: "the layout and its gates must lie inside the approved venue boundary" } });
    expect(await setGeoLifecycle({}, fd({ subject: "track", id: B, venueId: V, to: "approved" }))).toMatchObject({ error: "admin.venues.geo.err.outsideBoundary" });
  });
});
