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
import { OrganizerPanel } from "./OrganizerPanel";
import type { OrganizerParticipation } from "./model";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const rid = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.clearAllMocks(); });
afterEach(cleanup);

describe("organizer panel", () => {
  const data = (): OrganizerParticipation => ({
    pending: [{ id: rid(1), requesterId: rid(5), createdAt: "2026-12-12T01:00:00Z", applicant: { id: rid(5), username: "rider_a", alias: "Ayu", regionCode: "ID-JB", verificationLevel: "1" } }, { id: rid(2), requesterId: rid(6), createdAt: "2026-12-12T02:00:00Z", applicant: null }],
    active: [{ id: rid(7), userId: rid(8), joinedAt: "2026-12-12T00:00:00Z", profile: { id: rid(8), username: "rider_c", alias: null, regionCode: null, verificationLevel: null } }],
  });
  const panel = (status: Parameters<typeof OrganizerPanel>[0]["status"], capacity = 3, d: OrganizerParticipation | null = data(), failed = false) =>
    wrap(<OrganizerPanel sessionId={S} status={status} capacity={capacity} data={d} failed={failed} />);

  it("shows capacity, taken and available seats", () => {
    panel("open", 3);
    const rows = screen.getAllByText(/^(Kapasitas|Terisi|Kursi tersedia)$/).map((e) => e.parentElement!.textContent);
    expect(rows).toEqual(["Kapasitas3", "Terisi1", "Kursi tersedia2"]);
  });
  it("lists applicant information from the public profile and approve / reject controls", () => {
    panel("open");
    expect(screen.getByText("Ayu")).toBeTruthy(); expect(screen.getByText("@rider_a")).toBeTruthy(); expect(screen.getByText(/Wilayah ID-JB/)).toBeTruthy();
    expect(screen.getByText("Profil tidak tersedia.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Setujui" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Tolak" })).toHaveLength(2);
  });
  it("approving posts the request id and session id", async () => {
    const u = userEvent.setup();
    panel("open");
    await u.click(screen.getAllByRole("button", { name: "Setujui" })[0]);
    await waitFor(() => expect(actions.approveJoinRequest).toHaveBeenCalled());
    const fd = vi.mocked(actions.approveJoinRequest).mock.calls[0][1];
    expect(fd.get("requestId")).toBe(rid(1)); expect(fd.get("sessionId")).toBe(S);
  });
  it("rejecting asks for confirmation first", async () => {
    const u = userEvent.setup();
    panel("open");
    await u.click(screen.getAllByRole("button", { name: "Tolak" })[0]);
    expect(actions.rejectJoinRequest).not.toHaveBeenCalled();
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText(/final/)).toBeTruthy();
    await u.click(within(dlg).getByRole("button", { name: "Ya, tolak" }));
    await waitFor(() => expect(actions.rejectJoinRequest).toHaveBeenCalled());
    expect(vi.mocked(actions.rejectJoinRequest).mock.calls[0][1].get("requestId")).toBe(rid(1));
  });
  it("removing a participant asks for confirmation and posts the participant id", async () => {
    const u = userEvent.setup();
    panel("open");
    await u.click(screen.getByRole("button", { name: "Keluarkan" }));
    const dlg = await screen.findByRole("dialog");
    await u.click(within(dlg).getByRole("button", { name: "Ya, keluarkan" }));
    await waitFor(() => expect(actions.removeParticipant).toHaveBeenCalled());
    expect(vi.mocked(actions.removeParticipant).mock.calls[0][1].get("participantId")).toBe(rid(7));
  });
  it("a full session disables approval and says why; removal is still offered", () => {
    panel("full", 1);
    expect(screen.getByText(/Sesi penuh. Tidak ada kursi tersedia./)).toBeTruthy();
    for (const b of screen.getAllByRole("button", { name: "Setujui" })) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Keluarkan" })).toBeTruthy();
  });
  it("published: offers to open registration, which asks for confirmation", async () => {
    const u = userEvent.setup();
    panel("published", 3, { pending: [], active: [] });
    await u.click(screen.getByRole("button", { name: "Buka pendaftaran" }));
    const dlg = await screen.findByRole("dialog");
    await u.click(within(dlg).getByRole("button", { name: "Ya, buka pendaftaran" }));
    await waitFor(() => expect(actions.openRegistration).toHaveBeenCalled());
    expect(vi.mocked(actions.openRegistration).mock.calls[0][1].get("sessionId")).toBe(S);
  });
  it("open sessions do not offer to open again; started sessions cannot approve but can remove", () => {
    panel("open"); expect(screen.queryByRole("button", { name: "Buka pendaftaran" })).toBeNull();
    cleanup(); panel("in_progress");
    expect(screen.queryByRole("button", { name: "Setujui" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keluarkan" })).toBeTruthy();
  });
  it("ended sessions are history: no controls", () => {
    panel("completed");
    expect(screen.queryByRole("button", { name: "Setujui" })).toBeNull(); expect(screen.queryByRole("button", { name: "Keluarkan" })).toBeNull();
  });
  it("draft has only the capacity and a hint; a load failure is announced and shows no lists", () => {
    panel("draft", 4, null);
    expect(screen.getByText(/Publikasikan dan buka pendaftaran/)).toBeTruthy(); expect(screen.queryByText("Terisi")).toBeNull();
    cleanup(); panel("open", 4, null, true);
    expect(screen.getByRole("alert").textContent).toMatch(/tidak bisa dimuat/); expect(screen.queryByRole("button", { name: "Setujui" })).toBeNull();
  });
});
