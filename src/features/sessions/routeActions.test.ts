import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
let user: { id: string } | null = { id: "u1" };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

import { linkRoute, unlinkRoute } from "./routeActions";
const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", R = "7a2d4d63-1b52-4d4f-8e63-2d2d2d2d2d2d";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ error: null }); user = { id: "u1" }; });

describe("linkRoute", () => {
  it("calls link_route_to_session with both ids and nothing else", async () => {
    expect(await linkRoute({}, fd({ sessionId: S, routeId: R }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("link_route_to_session", { p_route_id: R, p_session_id: S });
  });
  it("does not call the database for malformed ids", async () => {
    expect(await linkRoute({}, fd({ sessionId: "x", routeId: R }))).toEqual({ error: "sessions.err.notFound" });
    expect(await linkRoute({}, fd({ sessionId: S, routeId: "" }))).toEqual({ error: "sessions.err.notFound" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    [{ code: "23514", message: "this session category cannot have a route" }, "sessions.err.routeNotAllowed"],
    [{ code: "P0002", message: "route not found" }, "sessions.err.notFound"],
    [{ code: "P0002", message: "session not found" }, "sessions.err.notFound"],
    [{ code: "23505", message: "duplicate key" }, "sessions.err.routeTaken"],
    [{ code: "23514", message: "session status does not allow linking a route" }, "sessions.err.routeStatus"],
  ])("maps database error %j to %s", async (error, key) => {
    rpc.mockResolvedValue({ error });
    expect(await linkRoute({}, fd({ sessionId: S, routeId: R }))).toEqual({ error: key });
  });
  it("redirects anonymous users to login without calling the database", async () => {
    user = null;
    await expect(linkRoute({}, fd({ sessionId: S, routeId: R }))).rejects.toThrow("redirect:/login");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("unlinkRoute", () => {
  it("calls unlink_route with the route id", async () => {
    expect(await unlinkRoute({}, fd({ sessionId: S, routeId: R }))).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("unlink_route", { p_route_id: R });
  });
  it("maps a not-owned route to notFound and rejects bad ids", async () => {
    rpc.mockResolvedValue({ error: { code: "P0002", message: "route not found" } });
    expect(await unlinkRoute({}, fd({ sessionId: S, routeId: R }))).toEqual({ error: "sessions.err.notFound" });
    rpc.mockClear();
    expect(await unlinkRoute({}, fd({ sessionId: S, routeId: "nope" }))).toEqual({ error: "sessions.err.notFound" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
