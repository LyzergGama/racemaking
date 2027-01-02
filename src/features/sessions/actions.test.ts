import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny recording fake of the Supabase client: it answers reads from `db` and logs every write.
type Call = { op: string; table?: string; args?: unknown };
const calls: Call[] = [];
let user: { id: string } | null = { id: "u1" };
let row: Record<string, unknown> | null = null;
let result: { data?: unknown; error?: { code?: string; message?: string } | null } = { data: [{ id: "s1" }], error: null };
let rpcError: { code?: string; message?: string } | null = null;

function chain(table: string, op: string, args?: unknown) {
  const filters: [string, unknown][] = [];
  const c: Record<string, unknown> = {
    eq: (k: string, v: unknown) => { filters.push([k, v]); return c; },
    select: () => { calls.push({ op: `${op}.select`, table, args: { filters } }); return c; },
    maybeSingle: async () => ({ data: row, error: null }),
    single: async () => ({ data: (result.data as { id: string }[] | undefined)?.[0] ?? null, error: result.error ?? null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: result.data, error: result.error ?? null }).then(res),
  };
  calls.push({ op, table, args });
  return c;
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => ({
      select: () => chain(table, "select"),
      insert: (v: unknown) => chain(table, "insert", v),
      update: (v: unknown) => chain(table, "update", v),
      delete: () => chain(table, "delete"),
    }),
    rpc: async (fn: string, a: unknown) => { calls.push({ op: "rpc", table: fn, args: a }); return { data: null, error: rpcError }; },
  }),
}));
class Redirect extends Error { constructor(public to: string) { super(to); } }
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Redirect(to); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { cancelSession, completeSession, createSession, createSessionDraft, deleteDraft, publishSession, updateSession } from "./actions";

const ID = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const TRACK = "7a1c3c52-0a41-4c3e-9d52-2c2c2c2c2c2c";
const ROUTE_ID = "8b1c3c52-0a41-4c3e-9d52-3c3c3c3c3c3c";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const future = () => { const d = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10); return { startDate: d, startTime: "08:00", endDate: d, endTime: "11:00", tz: "WIB" }; };
const ride = () => ({ category: "meet_up", title: "Ride", description: "", requirements: "", capacity: "20", vehicleKind: "", areaLabel: "Bandung", destinationLabel: "", lat: "-6.9", lng: "107.6", residential: "on", ...future() });
const writes = () => calls.filter((c) => ["insert", "update", "delete", "rpc"].includes(c.op));
const empty = {};

beforeEach(() => { calls.length = 0; user = { id: "u1" }; row = null; result = { data: [{ id: "s1" }], error: null }; rpcError = null; });

describe("createSessionDraft", () => {
  it("inserts a draft only and redirects to the organizer's detail page, never publishing", async () => {
    await expect(createSessionDraft(empty, fd(ride()))).rejects.toMatchObject({ to: "/sessions/s1" });
    const ins = calls.find((c) => c.op === "insert")!;
    expect(ins.table).toBe("sessions");
    expect(ins.args).toMatchObject({ category: "meet_up", venue_id: null, residential_confirmed: true, meeting_point: "SRID=4326;POINT(107.6 -6.9)" });
    expect(ins.args).not.toHaveProperty("status");
    expect(ins.args).not.toHaveProperty("public_location");
    expect(calls.some((c) => c.op === "rpc")).toBe(false); // no transition_session call: publishing is a separate action
  });
  it("COMPETE sends the venue, its track configuration and no point", async () => {
    await expect(createSessionDraft(empty, fd({ ...ride(), category: "track_session", venueId: ID, trackId: TRACK }))).rejects.toMatchObject({ to: "/sessions/s1" });
    expect(calls.find((c) => c.op === "insert")!.args).toMatchObject({ venue_id: ID, track_configuration_id: TRACK, meeting_point: null });
  });
  it("COMPETE without a track configuration writes nothing", async () => {
    expect(await createSessionDraft(empty, fd({ ...ride(), category: "drag_event", venueId: ID }))).toEqual({ error: "sessions.err.trackRequired", field: "trackId" });
    expect(writes()).toHaveLength(0);
  });
  it("maps a track-configuration rejection from the database to its own message key", async () => {
    result = { data: null, error: { code: "23514", message: "the track configuration is not approved and verified" } };
    expect(await createSessionDraft(empty, fd({ ...ride(), category: "track_session", venueId: ID, trackId: TRACK }))).toEqual({ error: "sessions.err.track" });
  });
  it("returns a field error and writes nothing when validation fails", async () => {
    const r = await createSessionDraft(empty, fd({ ...ride(), title: "" }));
    expect(r).toEqual({ error: "sessions.err.title", field: "title" });
    expect(writes()).toHaveLength(0);
  });
  it("maps a database rejection to a message key", async () => {
    result = { data: null, error: { code: "23514", message: "venue is not an approved closed course for this category" } };
    expect(await createSessionDraft(empty, fd({ ...ride(), category: "drag_event", venueId: ID, trackId: TRACK }))).toEqual({ error: "sessions.err.venue" });
  });
  it("redirects an anonymous caller to login before touching the database", async () => {
    user = null;
    await expect(createSessionDraft(empty, fd(ride()))).rejects.toMatchObject({ to: "/login" });
    expect(writes()).toHaveLength(0);
  });
});

describe("createSession (Phase 9 Publish-by-Default)", () => {
  it("publishes and opens registration by default and redirects straight to the Organizer Dashboard", async () => {
    await expect(createSession(empty, fd({ ...ride(), intent: "publish" }))).rejects.toMatchObject({ to: "/sessions/s1" });
    const rpcs = calls.filter((c) => c.op === "rpc");
    expect(rpcs).toEqual([
      { op: "rpc", table: "transition_session", args: { p_id: "s1", p_to: "published" } },
      { op: "rpc", table: "set_session_registration_open", args: { p_session_id: "s1", p_open: true } },
    ]);
    // Never auto-approves any join requests
    expect(rpcs.some((r) => r.table === "approve_join_request")).toBe(false);
  });

  it("saves as draft only when intent=draft is explicitly selected", async () => {
    await expect(createSession(empty, fd({ ...ride(), intent: "draft" }))).rejects.toMatchObject({ to: "/sessions/s1" });
    expect(calls.some((c) => c.op === "rpc")).toBe(false);
  });

  it("blocks publishing Group Ride without a route and links route when provided", async () => {
    expect(await createSession(empty, fd({ ...ride(), sessionKind: "group_ride", category: "convoy", intent: "publish" }))).toEqual({
      error: "sessions.err.routeRequiredToPublish",
      field: "initialRouteId",
    });
    expect(writes()).toHaveLength(0);

    await expect(
      createSession(empty, fd({ ...ride(), sessionKind: "group_ride", category: "convoy", intent: "publish", initialRouteId: ROUTE_ID })),
    ).rejects.toMatchObject({ to: "/sessions/s1" });
    expect(calls.filter((c) => c.op === "rpc").map((c) => c.table)).toEqual([
      "link_route_to_session",
      "transition_session",
      "set_session_registration_open",
    ]);
  });
});

describe("updateSession", () => {
  it("draft: sends the full editable set, scoped to the owner", async () => {
    row = { status: "draft", category: "meet_up" };
    await expect(updateSession(empty, fd({ ...ride(), id: ID }))).rejects.toMatchObject({ to: `/sessions/${ID}` });
    const up = calls.find((c) => c.op === "update")!;
    expect(Object.keys(up.args as object).sort()).toContain("capacity");
    expect(up.args).not.toHaveProperty("category");
    expect(up.args).not.toHaveProperty("meeting_point");
    expect(up.args).not.toHaveProperty("status");
  });
  it("published: sends wording only, even if the form carries other fields", async () => {
    row = { status: "published", category: "meet_up" };
    await expect(updateSession(empty, fd({ ...ride(), id: ID, title: "Renamed", capacity: "99" }))).rejects.toMatchObject({ to: `/sessions/${ID}` });
    expect(Object.keys(calls.find((c) => c.op === "update")!.args as object).sort()).toEqual(["description", "requirements", "title"]);
  });
  it.each(["completed", "cancelled", "expired"])("%s: refuses before any write", async (status) => {
    row = { status, category: "meet_up" };
    expect(await updateSession(empty, fd({ ...ride(), id: ID }))).toEqual({ error: "sessions.err.readOnly" });
    expect(writes()).toHaveLength(0);
  });
  it("reports not-found for another organizer's session or a bad id", async () => {
    row = null;
    expect(await updateSession(empty, fd({ ...ride(), id: ID }))).toEqual({ error: "sessions.err.notFound" });
    expect(await updateSession(empty, fd({ ...ride(), id: "nope" }))).toEqual({ error: "sessions.err.notFound" });
    expect(writes()).toHaveLength(0);
  });
});

describe("publishSession / cancelSession", () => {
  it("publish calls transition_session to 'published' (never 'open') for a draft", async () => {
    row = { status: "draft" };
    expect(await publishSession(empty, fd({ id: ID }))).toEqual({ ok: true });
    expect(calls.find((c) => c.op === "rpc")).toMatchObject({ table: "transition_session", args: { p_id: ID, p_to: "published" } });
  });
  it("publish is refused client-side for non-drafts", async () => {
    row = { status: "published" };
    expect(await publishSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.transition" });
    expect(writes()).toHaveLength(0);
  });
  it("surfaces a database refusal at publish time (e.g. venue suspended)", async () => {
    row = { status: "draft" }; rpcError = { code: "23514", message: "venue is no longer approved for this session" };
    expect(await publishSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.venue" });
  });
  it("cancel calls transition_session to 'cancelled' for non-terminal sessions only", async () => {
    row = { status: "published" };
    expect(await cancelSession(empty, fd({ id: ID }))).toEqual({ ok: true });
    expect(calls.find((c) => c.op === "rpc")).toMatchObject({ args: { p_id: ID, p_to: "cancelled" } });
    calls.length = 0; row = { status: "completed" };
    expect(await cancelSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.transition" });
    expect(writes()).toHaveLength(0);
  });
  it("treats a missing or foreign session as not found", async () => {
    row = null;
    expect(await cancelSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.notFound" });
  });
  it("complete calls transition_session to 'completed' only for in_progress sessions", async () => {
    row = { status: "in_progress" };
    expect(await completeSession(empty, fd({ id: ID }))).toEqual({ ok: true });
    expect(calls.find((c) => c.op === "rpc")).toMatchObject({ table: "transition_session", args: { p_id: ID, p_to: "completed" } });
    for (const s of ["draft", "published", "open", "full", "completed", "cancelled", "expired"]) {
      calls.length = 0; row = { status: s };
      expect(await completeSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.transition" });
      expect(writes()).toHaveLength(0);
    }
    calls.length = 0; row = null;
    expect(await completeSession(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.notFound" });
  });
});

describe("deleteDraft", () => {
  it("deletes filtered to the owner AND status = draft, then returns to the dashboard", async () => {
    await expect(deleteDraft(empty, fd({ id: ID }))).rejects.toMatchObject({ to: "/sessions" });
    const sel = calls.find((c) => c.op === "delete.select")!;
    expect(sel.args).toEqual({ filters: [["id", ID], ["organizer_id", "u1"], ["status", "draft"]] });
  });
  it("reports 'not a draft' when no row matched", async () => {
    result = { data: [], error: null };
    expect(await deleteDraft(empty, fd({ id: ID }))).toEqual({ error: "sessions.err.notDraft" });
  });
});
