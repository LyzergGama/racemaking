import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const revalidatePath = vi.fn();
let user: { id: string } | null = { id: "u1" };
let role: string | null = "admin";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: role ? { role } : null }) }) }) }),
    rpc,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

import { createSessionVenue } from "./authorization-actions";
const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of ([] as string[]).concat(v)) f.append(k, x); return f; };
const good = () => ({ id: V, operator: "Operator Sentul", evidence: "evidence://izin", categories: ["track_session", "track_day"], lat: "", lng: "", province: "", contact: "", note: "" });
beforeEach(() => { rpc.mockReset(); revalidatePath.mockReset(); rpc.mockResolvedValue({ data: "av-1", error: null }); user = { id: "u1" }; role = "admin"; });

describe("createSessionVenue: authorization", () => {
  it("a non-admin gets forbidden and the database is never called", async () => {
    for (const r of ["user", "moderator", null]) { role = r; expect(await createSessionVenue({}, fd(good()))).toEqual({ error: "admin.venues.err.forbidden" }); }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("an anonymous user is sent to login", async () => {
    user = null;
    await expect(createSessionVenue({}, fd(good()))).rejects.toThrow("redirect:/login");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("createSessionVenue: behaviour", () => {
  it("sends exactly the validated arguments to admin_create_session_venue and nothing else", async () => {
    expect(await createSessionVenue({}, fd({ ...good(), operator: "  Operator   Sentul ", province: "Jawa Barat", lat: "-6,5", lng: "106.9", contact: "ops@example.org", note: "perbaikan" }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("admin_create_session_venue", {
      p_venue_id: V, p_operator_name: "Operator Sentul", p_evidence_reference: "evidence://izin", p_permitted_event_types: ["track_session", "track_day"],
      p_province: "Jawa Barat", p_operator_contact: "ops@example.org", p_lat: -6.5, p_lng: 106.9, p_note: "perbaikan" });
  });
  it("blank optional fields are sent as null (the function then uses the catalogue province and a point on the boundary)", async () => {
    await createSessionVenue({}, fd(good()));
    expect(rpc).toHaveBeenCalledWith("admin_create_session_venue", expect.objectContaining({ p_province: null, p_operator_contact: null, p_lat: null, p_lng: null, p_note: null }));
  });
  it("never writes catalogue or session tables: the only database call is the one RPC", async () => {
    await createSessionVenue({}, fd(good()));
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["admin_create_session_venue"]);
  });
  it("refreshes the admin page AND the COMPETE form, so the new option appears without a restart", async () => {
    await createSessionVenue({}, fd(good()));
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/venues/${V}`);
    expect(revalidatePath).toHaveBeenCalledWith("/create");
  });
  it("invalid input never reaches the database", async () => {
    expect(await createSessionVenue({}, fd({ ...good(), operator: "" }))).toMatchObject({ field: "operator" });
    expect(await createSessionVenue({}, fd({ ...good(), categories: [] }))).toMatchObject({ error: "admin.venues.authorization.err.categoryNone" });
    expect(await createSessionVenue({}, fd({ ...good(), categories: ["track_session", "meet_up"] }))).toMatchObject({ error: "admin.venues.authorization.err.category" });
    expect(await createSessionVenue({}, fd({ ...good(), lat: "5" }))).toMatchObject({ field: "lng" });
    expect(await createSessionVenue({}, fd({ ...good(), id: "nope" }))).toEqual({ error: "admin.venues.err.notFound" });
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("maps database refusals to messages and does not refresh anything", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "23514", message: "the venue boundary must be approved and verified before the venue can be authorized" } });
    expect(await createSessionVenue({}, fd(good()))).toEqual({ error: "admin.venues.authorization.err.boundaryNotReady" });
    rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "this catalogue venue already has a session authorization" } });
    expect(await createSessionVenue({}, fd(good()))).toEqual({ error: "admin.venues.authorization.err.duplicate" });
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "administrator only" } });
    expect(await createSessionVenue({}, fd(good()))).toEqual({ error: "admin.venues.err.forbidden" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
