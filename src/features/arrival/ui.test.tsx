// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("./actions", () => ({
  openCheckIn: vi.fn(async () => ({ ok: true })), checkInGps: vi.fn(async () => ({ result: "outside_radius" })), verifyManually: vi.fn(async () => ({ ok: true })),
  extendDeadline: vi.fn(async () => ({ ok: true })), startSession: vi.fn(async () => ({ ok: true })), markNotificationsRead: vi.fn(),
}));
vi.mock("@/features/participation/actions", () => ({ removeParticipant: vi.fn(), leaveSession: vi.fn(), requestToJoin: vi.fn(), withdrawJoinRequest: vi.fn() }));
vi.mock("./location", () => ({ readPositionOnce: vi.fn(async () => ({ ok: true, lat: 1, lng: 2, accuracy: 3 })) }));

import * as actions from "./actions";
import { ArrivalBoard } from "./ArrivalBoard";
import { CheckInPanel } from "./CheckInPanel";
import { readPositionOnce } from "./location";
import type { ArrivalBoardData, MyCheckIn } from "./model";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const NOW = "2026-12-20T09:59:00Z", START = "2026-12-20T10:00:00Z", END = "2026-12-20T14:00:00Z";
const mine = (o: Partial<MyCheckIn> = {}): MyCheckIn => ({ opened: true, deadline: START, radius_m: 100, has_meeting_point: true, verified: false, method: null, server_now: NOW, ...o });
const rider = (verified: boolean, n = 1) => ({ participant_id: `p${n}`, username: `rider${n}`, alias: null, verified, method: verified ? ("gps" as const) : null });
const board = (o: Partial<ArrivalBoardData> = {}): ArrivalBoardData => ({ opened: true, deadline: START, radius_m: 100, extensions_used: 0, has_meeting_point: true, server_now: NOW, participants: [rider(false)], ...o });
const show = (data: ArrivalBoardData) => wrap(<ArrivalBoard sessionId={S} startsAt={START} endsAt={END} data={data} />);
const button = (name: string | RegExp) => screen.queryByRole("button", { name }) as HTMLButtonElement | null;
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("rider check-in", () => {
  it("reads location only after the button is pressed, once", async () => {
    wrap(<CheckInPanel sessionId={S} data={mine()} />);
    expect(readPositionOnce).not.toHaveBeenCalled();
    await userEvent.click(button("Check-in dengan lokasi")!);
    expect(readPositionOnce).toHaveBeenCalledTimes(1);
    expect(actions.checkInGps).toHaveBeenCalledWith(S, 1, 2, 3);
    expect((await screen.findByRole("alert")).textContent).toContain("di luar radius");
  });
  it("points to the organizer when permission is denied and sends nothing", async () => {
    vi.mocked(readPositionOnce).mockResolvedValueOnce({ ok: false, reason: "denied" });
    wrap(<CheckInPanel sessionId={S} data={mine()} />);
    await userEvent.click(button("Check-in dengan lokasi")!);
    expect((await screen.findByRole("alert")).textContent).toContain("Izin lokasi ditolak");
    expect(actions.checkInGps).not.toHaveBeenCalled();
  });
  it.each([["not opened", mine({ opened: false, deadline: null })], ["no meeting point", mine({ has_meeting_point: false })], ["verified", mine({ verified: true, method: "gps" })]])(
    "offers no location button when %s", (_name, data) => {
      wrap(<CheckInPanel sessionId={S} data={data} />);
      expect(button("Check-in dengan lokasi")).toBeNull();
    });
});

describe("arrival board", () => {
  it("blocks start while someone is absent and offers no removal before the deadline", () => {
    show(board());
    expect(button("Mulai sesi")!.disabled).toBe(true);
    expect(button("Verifikasi langsung")).toBeTruthy();
    expect(button("Keluarkan")).toBeNull();
  });
  it("offers removal once the deadline countdown reaches zero, and never starts by itself", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(NOW));
    show(board());
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(button("Keluarkan")).toBeTruthy();
    expect(actions.startSession).not.toHaveBeenCalled();
  });
  it("starts only after an explicit confirmation", async () => {
    show(board({ participants: [rider(true)] }));
    await userEvent.click(button("Mulai sesi")!);
    expect(actions.startSession).not.toHaveBeenCalled();
    await userEvent.click(button("Mulai sekarang")!);
    expect(actions.startSession).toHaveBeenCalledTimes(1);
  });
  it("allows an empty session to start and stops extensions at six", () => {
    show(board({ opened: false, deadline: null, participants: [] }));
    expect(button("Mulai sesi")!.disabled).toBe(false);
    cleanup();
    show(board({ extensions_used: 6 }));
    expect(button("Tambah 5 menit")!.disabled).toBe(true);
  });
});
