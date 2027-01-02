// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("./actions", () => ({
  requestToJoin: vi.fn(async () => ({ ok: true })), withdrawJoinRequest: vi.fn(async () => ({ ok: true })), leaveSession: vi.fn(async () => ({ ok: true })),
  approveJoinRequest: vi.fn(async () => ({ ok: true })), rejectJoinRequest: vi.fn(async () => ({ ok: true })), removeParticipant: vi.fn(async () => ({ ok: true })), openRegistration: vi.fn(async () => ({ ok: true })),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import * as actions from "./actions";
import { JoinPanel, JoinPanelView } from "./JoinPanel";
import { MyRequestsList } from "./MyRequestsList";
import type { MyJoinRequest } from "./model";
import type { RiderLoad, JoinReadClient } from "./useMyJoinRequests";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const rid = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.clearAllMocks(); });
afterEach(cleanup);

const view = (status: "published" | "open" | "full" | "in_progress", load: RiderLoad, capacity = 12) => wrap(<JoinPanelView sessionId={S} sessionStatus={status} capacity={capacity} load={load} />);
const ready = (state: Extract<RiderLoad, { status: "ready" }>["state"], isOrganizer = false): RiderLoad => ({ status: "ready", state, isOrganizer });

describe("rider panel", () => {
  it("open session, no request yet: capacity and a Request to Join button", () => {
    view("open", ready({ kind: "none" }));
    expect(screen.getByText("12 peserta")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Minta gabung" })).toBeTruthy();
    expect(screen.getByText(/Titik temu presisi dan rute hanya terlihat oleh peserta/)).toBeTruthy();
  });
  it("submitting the request posts the session id", async () => {
    const u = userEvent.setup();
    view("open", ready({ kind: "none" }));
    await u.click(screen.getByRole("button", { name: "Minta gabung" }));
    await waitFor(() => expect(actions.requestToJoin).toHaveBeenCalled());
    const fd = vi.mocked(actions.requestToJoin).mock.calls[0][1];
    expect(fd.get("sessionId")).toBe(S);
  });
  it("full session: says so and offers no request button", () => {
    view("full", ready({ kind: "none" }));
    expect(screen.getByText(/Sesi penuh/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it("published (registration not open): no request button", () => {
    view("published", ready({ kind: "none" }));
    expect(screen.getByText(/Pendaftaran belum dibuka/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it("frozen open session (check-in opened): shows frozen notice, offers no request button, preserves member/pending controls", () => {
    wrap(<JoinPanelView sessionId={S} sessionStatus="open" acceptsRequests={false} capacity={12} load={ready({ kind: "none" })} />);
    expect(screen.getByText(/Check-in sudah dibuka/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
    cleanup();
    wrap(<JoinPanelView sessionId={S} sessionStatus="open" acceptsRequests={false} capacity={12} load={ready({ kind: "member", requestId: rid(1) })} />);
    expect(screen.getByRole("link", { name: "Lihat detail peserta" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it("pending: shows MENUNGGU, a withdraw control that posts the request id, no request button, no private link", async () => {
    const u = userEvent.setup();
    view("open", ready({ kind: "pending", requestId: rid(1) }));
    expect(screen.getByText("MENUNGGU")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Lihat detail peserta/ })).toBeNull();
    await u.click(screen.getByRole("button", { name: "Tarik permintaan" }));
    const dlg = await screen.findByRole("dialog");
    await u.click(within(dlg).getByRole("button", { name: "Ya, tarik permintaan" }));
    await waitFor(() => expect(actions.withdrawJoinRequest).toHaveBeenCalled());
    const fd = vi.mocked(actions.withdrawJoinRequest).mock.calls[0][1];
    expect(fd.get("requestId")).toBe(rid(1)); expect(fd.get("sessionId")).toBe(S);
  });
  it("approved: DISETUJUI, a link to the private page and a leave control", () => {
    view("open", ready({ kind: "member", requestId: rid(1) }));
    expect(screen.getByText("DISETUJUI")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Lihat detail peserta" }).getAttribute("href")).toBe(`/sessions/joined/${S}`);
    expect(screen.getByRole("button", { name: "Keluar dari sesi" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it.each([["rejected", "DITOLAK"], ["removed", "DIKELUARKAN"]] as const)("%s is final: label shown, no request button", (kind, label) => {
    view("open", ready({ kind }));
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it.each([["withdrawn", "DITARIK"], ["left", "KELUAR"]] as const)("%s can ask again while the session is open", (kind, label) => {
    view("open", ready({ kind }));
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Minta gabung" })).toBeTruthy();
  });
  it("organizer of the session sees no join control", () => {
    view("open", ready({ kind: "none" }, true));
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
    expect(screen.getByRole("link", { name: /Kelola permintaan/ }).getAttribute("href")).toBe(`/sessions/${S}`);
  });
  it("signed out, loading and error states give no join control", () => {
    view("open", { status: "signed_out" });
    expect(screen.getByRole("link", { name: "Masuk untuk meminta gabung." }).getAttribute("href")).toBe("/login");
    cleanup(); view("open", { status: "loading" });
    expect(screen.getByText(/Memuat status/)).toBeTruthy();
    cleanup(); view("open", { status: "error" });
    expect(screen.getByText(/tidak bisa dimuat/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
});

describe("connected rider panel (browser reads only)", () => {
  const row = (over: Record<string, unknown> = {}) => ({ request_id: rid(1), session_id: S, request_status: "pending", requested_at: "2026-12-12T01:00:00Z", resolved_at: null, session_category: "meet_up", session_status: "open", starts_at: "2026-12-20T01:00:00Z", ends_at: "2026-12-20T04:00:00Z", participant_status: null, ...over });
  const client = (rows: unknown, ownId: string | null = null, error: { code?: string } | null = null): JoinReadClient => ({
    rpc: async () => ({ data: rows, error }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ownId ? { id: ownId } : null, error: null }) }) }) }),
  });
  it("derives the state from the caller's own rows", async () => {
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => client([row()])} />);
    expect(await screen.findByText("MENUNGGU")).toBeTruthy();
  });
  it("recognises the organizer's own session", async () => {
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => client([], S)} />);
    expect(await screen.findByText(/Ini sesimu sendiri/)).toBeTruthy();
  });
  it("a signed-out caller (denied RPC) is sent to sign in", async () => {
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => client(null, null, { code: "42501" })} />);
    expect(await screen.findByRole("link", { name: /Masuk untuk meminta gabung/ })).toBeTruthy();
  });
  it("a malformed payload or a throwing client fails closed: no request button", async () => {
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => client([{ nope: 1 }])} />);
    expect(await screen.findByText(/tidak bisa dimuat/)).toBeTruthy();
    cleanup();
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => { throw new Error("env"); }} />);
    expect(await screen.findByText(/tidak bisa dimuat/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
  it("reloads after a successful request", async () => {
    const u = userEvent.setup();
    let rows: unknown[] = [];
    const c = client([]);
    c.rpc = async () => ({ data: rows, error: null });
    wrap(<JoinPanel sessionId={S} sessionStatus="open" capacity={5} getClient={() => c} />);
    rows = [row()];
    await u.click(await screen.findByRole("button", { name: "Minta gabung" }));
    expect(await screen.findByText("MENUNGGU")).toBeTruthy();
  });
});

describe("my requests list", () => {
  const r = (over: Partial<MyJoinRequest>): MyJoinRequest => ({ requestId: rid(1), sessionId: S, status: "pending", requestedAt: "2026-12-12T01:00:00Z", resolvedAt: null, sessionCategory: "meet_up", sessionStatus: "open", startsAt: "2026-12-20T01:00:00Z", endsAt: "2026-12-20T04:00:00Z", participantStatus: null, ...over });
  it("shows each state; only an active participant gets the private link; only pending can be withdrawn", () => {
    wrap(<MyRequestsList requests={[
      r({ requestId: rid(1) }), r({ requestId: rid(2), sessionId: "6b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", status: "approved", participantStatus: "active" }),
      r({ requestId: rid(3), sessionId: "7b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", status: "rejected" }), r({ requestId: rid(4), sessionId: "8b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", status: "withdrawn" }),
    ]} />);
    for (const label of ["MENUNGGU", "DISETUJUI", "DITOLAK", "DITARIK"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Lihat detail peserta" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Tarik permintaan" })).toHaveLength(1);
  });
  it("never renders a title or a coordinate", () => {
    wrap(<MyRequestsList requests={[r({})]} />);
    expect(document.body.textContent).not.toMatch(/-?\d+\.\d{4,}/);
  });
});

describe("Garage vehicle selection on join", () => {
  const V1 = "11111111-1111-4111-8111-111111111111";
  const V2 = "22222222-2222-4222-8222-222222222222";
  const vehicles = [
    { id: V1, kind: "motorcycle" as const, make: "Honda", model: "CBR250RR", year: 2023, photoPath: null, isDefault: false },
    { id: V2, kind: "motorcycle" as const, make: "Yamaha", model: "R6", year: 2021, photoPath: "u/r6.jpg", isDefault: true },
  ];

  it("preselects the default Garage vehicle and allows switching to another registered vehicle before requesting", async () => {
    const u = userEvent.setup();
    wrap(
      <JoinPanelView
        sessionId={S}
        sessionStatus="open"
        capacity={10}
        load={{ status: "ready", state: { kind: "none" }, isOrganizer: false, vehicles }}
      />,
    );
    const select = screen.getByLabelText(/Kendaraan dari Garasi/i) as HTMLSelectElement;
    expect(select.value).toBe(V2);

    await u.selectOptions(select, V1);
    await u.click(screen.getByRole("button", { name: "Minta gabung" }));
    await waitFor(() => expect(actions.requestToJoin).toHaveBeenCalled());
    const fd = vi.mocked(actions.requestToJoin).mock.calls[0][1];
    expect(fd.get("sessionId")).toBe(S);
    expect(fd.get("vehicleId")).toBe(V1);
  });

  it("blocks join and displays Garage registration CTA when user has an empty Garage", () => {
    wrap(
      <JoinPanelView
        sessionId={S}
        sessionStatus="open"
        capacity={10}
        load={{ status: "ready", state: { kind: "none" }, isOrganizer: false, vehicles: [] }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/Garasi/i);
    expect(screen.getByRole("link", { name: /Daftarkan kendaraan di Garasi/i }).getAttribute("href")).toBe("/profile/garage/new");
  });

  it("blocks join when user only has motorcycles but the session requires cars", () => {
    wrap(
      <JoinPanelView
        sessionId={S}
        sessionStatus="open"
        capacity={10}
        requiredVehicleKind="car"
        load={{ status: "ready", state: { kind: "none" }, isOrganizer: false, vehicles }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/Mobil/i);
  });
});

