// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapJoinError } from "@/features/participation/errors";
import messages from "../../../messages/id.json";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { checkInGps, extendDeadline, openCheckIn, startSession } from "./actions";
import { mapArrivalError } from "./errors";
import { readPositionOnce } from "./location";
import { parseBoard, parseMyCheckIn, startBlocker, type ArrivalBoardData } from "./model";

const ID = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f; };
const geo = (getCurrentPosition: unknown, watchPosition = vi.fn()) => { Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition, watchPosition } }); return watchPosition; };
beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: null, error: null }); });
afterEach(() => { Reflect.deleteProperty(navigator, "geolocation"); Reflect.deleteProperty(window, "isSecureContext"); });

describe("one-shot location", () => {
  it("reads once with fresh high accuracy and never watches", async () => {
    const get = vi.fn((ok: (p: unknown) => void) => ok({ coords: { latitude: 1, longitude: 2, accuracy: 3 } }));
    const watch = geo(get);
    await expect(readPositionOnce()).resolves.toEqual({ ok: true, lat: 1, lng: 2, accuracy: 3 });
    expect(get).toHaveBeenCalledTimes(1);
    expect((get.mock.calls[0] as unknown[])[2]).toMatchObject({ enableHighAccuracy: true, maximumAge: 0 });
    expect(watch).not.toHaveBeenCalled();
  });
  it.each([[1, "denied"], [2, "unavailable"], [3, "timeout"]])("maps browser error %i to %s", async (code, reason) => {
    geo((_ok: unknown, fail: (e: { code: number }) => void) => fail({ code }));
    await expect(readPositionOnce()).resolves.toEqual({ ok: false, reason });
  });
  it("reports an insecure page and a missing API without asking", async () => {
    await expect(readPositionOnce()).resolves.toEqual({ ok: false, reason: "unsupported" });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
    await expect(readPositionOnce()).resolves.toEqual({ ok: false, reason: "insecure" });
  });
});

describe("server actions", () => {
  it("refuses bad input before reaching the database", async () => {
    expect(await openCheckIn({}, fd({ sessionId: ID, radius: "49" }))).toEqual({ error: "arrival.err.radius" });
    expect(await openCheckIn({}, fd({ sessionId: "x", radius: "100" }))).toEqual({ error: "arrival.err.notFound" });
    expect(await checkInGps(ID, Number.NaN, 1, 1)).toEqual({ error: "arrival.err.reading" });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("calls the RPCs with the expected arguments", async () => {
    await openCheckIn({}, fd({ sessionId: ID, radius: "250" }));
    await extendDeadline({}, fd({ sessionId: ID, expected: "2" }));
    await startSession({}, fd({ sessionId: ID }));
    expect(rpc.mock.calls).toEqual([
      ["open_check_in", { p_session_id: ID, p_radius_m: 250 }],
      ["extend_arrival_deadline", { p_session_id: ID, p_expected_extensions: 2 }],
      ["transition_session", { p_id: ID, p_to: "in_progress" }],
    ]);
  });
  it("keeps the existing venue and state messages when start is refused for a non-arrival reason", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "venue is no longer approved" } });
    expect(await startSession({}, fd({ sessionId: ID }))).toEqual({ error: "sessions.err.venue" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "not every participant has arrived" } });
    expect(await startSession({}, fd({ sessionId: ID }))).toEqual({ error: "arrival.err.absent" });
  });
  it("returns the check-in outcome and hides unknown answers and raw errors", async () => {
    rpc.mockResolvedValueOnce({ data: "outside_radius", error: null });
    expect(await checkInGps(ID, 1, 2, 3)).toEqual({ result: "outside_radius" });
    rpc.mockResolvedValueOnce({ data: "surprise", error: null });
    expect(await checkInGps(ID, 1, 2, 3)).toEqual({ error: "arrival.err.generic" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "secret 106.8" } });
    expect(await checkInGps(ID, 1, 2, 3)).toEqual({ error: "arrival.err.generic" });
  });
});

describe("errors, parsing and the start button", () => {
  const has = (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], messages);
  it.each([
    "check-in opens at most 2 hours before the start time", "the radius must be between 50 and 500 metres", "check-in is already open", "check-in cannot be opened in this status",
    "session has ended", "not every participant has arrived", "the arrival deadline already changed", "no extensions left", "everyone has already arrived",
    "this session has no meeting point; ask the organizer to verify you", "invalid location reading", "check-in is not open", "check-in is closed", "participant is not active",
  ])("translates %s", (message) => {
    const key = mapArrivalError({ code: "23514", message });
    expect(key).not.toBe("arrival.err.generic");
    expect(typeof has(key)).toBe("string");
  });
  it("translates the gates that surface through participation actions", () => {
    expect(mapJoinError({ code: "23514", message: "check-in has opened; the participant list is closed" })).toBe("participation.err.checkInOpen");
    expect(mapJoinError({ code: "23514", message: "an absent participant can be removed only after the arrival deadline" })).toBe("participation.err.beforeDeadline");
  });
  it("fails closed on malformed payloads", () => {
    expect(parseMyCheckIn({ opened: "yes" })).toBeNull();
    expect(parseBoard({ opened: true, participants: [{}] })).toBeNull();
  });
  it("enables start only in the window with nobody absent", () => {
    const board = (verified: boolean) => ({ participants: [{ verified }] }) as unknown as ArrivalBoardData;
    const start = "2026-12-20T10:00:00Z", end = "2026-12-20T14:00:00Z", at = (s: string) => Date.parse(s);
    expect(startBlocker(board(true), start, end, at("2026-12-20T07:59:00Z"))).toBe("tooEarly");
    expect(startBlocker(board(false), start, end, at("2026-12-20T10:00:00Z"))).toBe("absent");
    expect(startBlocker(board(true), start, end, at("2026-12-20T10:00:00Z"))).toBeNull();
    expect(startBlocker(board(true), start, end, at(end))).toBe("ended");
  });
});
