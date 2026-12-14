import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { fn: string; args: unknown };
const calls: Call[] = [];
let user: { id: string } | null = { id: "u1" };
let rpcError: { code?: string; message?: string } | null = null;
let sessionRow: { status: string } | null = { status: "published" };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: sessionRow, error: null }) }) }) }),
    rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return { data: null, error: rpcError }; },
  }),
}));
class Redirect extends Error { constructor(public to: string) { super(to); } }
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Redirect(to); } }));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));

import { approveJoinRequest, leaveSession, openRegistration, rejectJoinRequest, removeParticipant, requestToJoin, withdrawJoinRequest } from "./actions";

const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", R = "6b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", P = "7b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
beforeEach(() => { calls.length = 0; user = { id: "u1" }; rpcError = null; sessionRow = { status: "published" }; revalidatePath.mockClear(); });

describe.each([
  ["requestToJoin", requestToJoin, { sessionId: S }, "request_to_join", { p_session_id: S }],
  ["withdrawJoinRequest", withdrawJoinRequest, { requestId: R, sessionId: S }, "withdraw_join_request", { p_request_id: R }],
  ["leaveSession", leaveSession, { sessionId: S }, "leave_session", { p_session_id: S }],
  ["approveJoinRequest", approveJoinRequest, { requestId: R, sessionId: S }, "approve_join_request", { p_request_id: R }],
  ["rejectJoinRequest", rejectJoinRequest, { requestId: R, sessionId: S }, "reject_join_request", { p_request_id: R }],
  ["removeParticipant", removeParticipant, { participantId: P, sessionId: S }, "remove_participant", { p_participant_id: P }],
] as const)("%s", (_n, action, input, rpc, args) => {
  it("calls exactly the M1 RPC with the documented argument name, then refreshes the session pages", async () => {
    expect(await action({}, fd(input))).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: rpc, args }]);
    expect(revalidatePath).toHaveBeenCalledWith(`/sessions/${S}`);
    expect(revalidatePath).toHaveBeenCalledWith(`/sessions/joined/${S}`);
  });
  it("redirects a signed-out caller to /login and calls nothing", async () => {
    user = null;
    await expect(action({}, fd(input))).rejects.toMatchObject({ to: "/login" });
    expect(calls).toHaveLength(0);
  });
  it("rejects a malformed id before any call", async () => {
    const bad = Object.fromEntries(Object.entries(input).map(([k]) => [k, "not-a-uuid"]));
    expect(await action({}, fd(bad))).toEqual({ error: "participation.err.notFound" });
    expect(calls).toHaveLength(0);
  });
  it("maps a database refusal to a translation key and never refreshes", async () => {
    rpcError = { code: "23514", message: "session is full" };
    expect(await action({}, fd(input))).toEqual({ error: "participation.err.full" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("openRegistration", () => {
  it("moves a published session to open through transition_session, never to full", async () => {
    expect(await openRegistration({}, fd({ sessionId: S }))).toEqual({ ok: true });
    expect(calls).toEqual([{ fn: "transition_session", args: { p_id: S, p_to: "open" } }]);
  });
  it.each(["draft", "open", "full", "in_progress", "completed"])("refuses from %s without calling the database", async (status) => {
    sessionRow = { status };
    expect(await openRegistration({}, fd({ sessionId: S }))).toEqual({ error: "sessions.err.transition" });
    expect(calls).toHaveLength(0);
  });
  it("a session the caller does not own looks missing", async () => {
    sessionRow = null;
    expect(await openRegistration({}, fd({ sessionId: S }))).toEqual({ error: "participation.err.notFound" });
  });
  it("surfaces a database refusal as a session error key", async () => {
    rpcError = { code: "23514", message: "illegal status change" };
    expect(await openRegistration({}, fd({ sessionId: S }))).toEqual({ error: "sessions.err.transition" });
  });
});
