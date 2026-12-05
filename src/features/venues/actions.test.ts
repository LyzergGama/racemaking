import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
let user: { id: string } | null = { id: "u1" };
let role: string | null = "admin";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: role ? { role } : null }) }) }) }),
    rpc,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

import { addLink, createVenue, removeLink, setLifecycle, setVerification, updateVenue } from "./actions";
const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", L = "7a2d4d63-1b52-4d4f-8e63-2d2d2d2d2d2d";
const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of ([] as string[]).concat(v)) f.append(k, x); return f; };
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: V, error: null }); user = { id: "u1" }; role = "admin"; });

describe("authorization", () => {
  it.each([
    ["createVenue", () => createVenue({}, fd({ name: "X" }))],
    ["updateVenue", () => updateVenue({}, fd({ id: V, name: "X" }))],
    ["setLifecycle", () => setLifecycle({}, fd({ id: V, to: "approved" }))],
    ["setVerification", () => setVerification({}, fd({ id: V, level: "verified" }))],
    ["addLink", () => addLink({}, fd({ id: V, kind: "official", url: "https://a.org" }))],
    ["removeLink", () => removeLink({}, fd({ id: V, linkId: L }))],
  ])("%s: a non-admin gets forbidden and the database is never called", async (_n, run) => {
    role = "user";
    expect(await run()).toEqual({ error: "admin.venues.err.forbidden" });
    role = "moderator";
    expect(await run()).toEqual({ error: "admin.venues.err.forbidden" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("an anonymous user is sent to login", async () => {
    user = null;
    await expect(createVenue({}, fd({ name: "X" }))).rejects.toThrow("redirect:/login");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("createVenue / updateVenue", () => {
  it("sends the validated document and redirects to the new venue", async () => {
    await expect(createVenue({}, fd({ name: " Zabaq ", disciplines: ["karting", "drifting"], lat: "", lng: "" }))).rejects.toThrow(`redirect:/admin/venues/${V}`);
    expect(rpc).toHaveBeenCalledWith("admin_create_venue", { p_data: expect.objectContaining({ name: "Zabaq", disciplines: ["karting", "drifting"], reference_lat: null, reference_lng: null, country: null }) });
  });
  it("does not call the database for invalid input", async () => {
    expect(await createVenue({}, fd({ name: "" }))).toEqual({ error: "admin.venues.err.name", field: "name" });
    expect(await createVenue({}, fd({ name: "A", lat: "5" }))).toMatchObject({ field: "lng" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("reports a duplicate name on the name field", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "venues_name_live_key"' } });
    expect(await createVenue({}, fd({ name: "Mandalika" }))).toEqual({ error: "admin.venues.err.duplicate", field: "name" });
  });
  it("update rejects a malformed id before calling the database", async () => {
    expect(await updateVenue({}, fd({ id: "nope", name: "X" }))).toEqual({ error: "admin.venues.err.notFound" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("setLifecycle", () => {
  it("passes id, target and reason to the RPC", async () => {
    rpc.mockResolvedValue({ data: "suspended", error: null });
    expect(await setLifecycle({}, fd({ id: V, to: "suspended", note: " complaint " }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("admin_set_venue_lifecycle", { p_id: V, p_to: "suspended", p_note: "complaint" });
  });
  it("rejects an unknown target locally", async () => {
    expect(await setLifecycle({}, fd({ id: V, to: "launched" }))).toEqual({ error: "admin.venues.err.transition" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    [{ code: "23514", message: "a reason is required" }, "admin.venues.err.reason", "note"],
    [{ code: "23514", message: "illegal venue status change draft -> approved" }, "admin.venues.err.transition", undefined],
    [{ code: "23514", message: "an approved venue must be verified" }, "admin.venues.err.needVerified", undefined],
    [{ code: "P0002", message: "venue not found" }, "admin.venues.err.notFound", undefined],
  ])("maps %j", async (error, key, field) => {
    rpc.mockResolvedValue({ data: null, error });
    expect(await setLifecycle({}, fd({ id: V, to: "approved" }))).toEqual({ error: key, field });
  });
});

describe("verification and links", () => {
  it("setVerification validates the level", async () => {
    expect(await setVerification({}, fd({ id: V, level: "kinda" }))).toEqual({ error: "admin.venues.err.rejected" });
    expect(await setVerification({}, fd({ id: V, level: "partially_verified", note: "x" }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("admin_set_venue_verification", { p_id: V, p_level: "partially_verified", p_note: "x" });
  });
  it("addLink rejects javascript: URLs locally and maps a duplicate", async () => {
    expect(await addLink({}, fd({ id: V, kind: "official", url: "javascript:alert(1)" }))).toMatchObject({ field: "url" });
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: 'violates unique constraint "venue_links_unique"' } });
    expect(await addLink({}, fd({ id: V, kind: "verification_source", url: "https://a.org" }))).toEqual({ error: "admin.venues.err.linkDuplicate", field: "url" });
  });
  it("removeLink calls the RPC with the link id", async () => {
    expect(await removeLink({}, fd({ id: V, linkId: L }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("admin_remove_venue_link", { p_link_id: L });
  });
});
