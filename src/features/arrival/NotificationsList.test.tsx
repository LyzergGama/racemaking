// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));
vi.mock("./actions", () => ({ markNotificationsRead: vi.fn() }));
vi.mock("@/features/participation/actions", () => ({
  approveJoinRequest: vi.fn(async () => ({ ok: true })),
  rejectJoinRequest: vi.fn(async () => ({ ok: true })),
}));

import * as participationActions from "@/features/participation/actions";
import { NotificationsList } from "./NotificationsList";
import type { SessionNotification } from "./model";

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

const S_ID = "11111111-1111-4111-8111-111111111111";
const R_ID = "22222222-2222-4222-8222-222222222222";

function makeJoinNotif(overrides: Partial<SessionNotification> = {}): SessionNotification {
  return {
    notification_id: "33333333-3333-4333-8333-333333333333",
    session_id: S_ID,
    kind: "join_request_received",
    new_deadline: null,
    created_at: "2027-01-02T03:00:00.000Z",
    read_at: null,
    session_category: "meet_up",
    session_kind: "meet_up",
    session_status: "open",
    starts_at: "2027-01-03T01:00:00.000Z",
    ends_at: "2027-01-03T05:00:00.000Z",
    accepts_requests: true,
    request_status: "pending",
    session_title: "Kopi Pagi Senayan",
    metadata: {
      request_id: R_ID,
      requester_name: "Budi Rider",
      requester_username: "budi_r1",
      vehicle_label: "Yamaha R1M (2024)",
      vehicle_kind: "motorcycle",
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("NotificationsList (Phase 9 Organizer & Rider Actions)", () => {
  it("shows requester name, Garage vehicle, and approves directly from notification without duplicate clicks", async () => {
    const u = userEvent.setup();
    wrap(<NotificationsList items={[makeJoinNotif()]} />);

    expect(screen.getByText(/Budi Rider meminta bergabung ke Kopi Pagi Senayan/)).toBeTruthy();
    expect(screen.getByTestId("notification-vehicle-badge").textContent).toContain("Yamaha R1M (2024)");
    expect(screen.getByText("@budi_r1")).toBeTruthy();

    await u.click(screen.getByTestId("notification-accept-btn"));

    await waitFor(() => expect(participationActions.approveJoinRequest).toHaveBeenCalledTimes(1));
    const fd = vi.mocked(participationActions.approveJoinRequest).mock.calls[0][1];
    expect(fd.get("requestId")).toBe(R_ID);
    expect(fd.get("sessionId")).toBe(S_ID);

    // Switches immediately to resolved state so duplicate action buttons disappear
    expect(await screen.findByTestId("notification-request-resolved")).toBeTruthy();
    expect(screen.queryByTestId("notification-accept-btn")).toBeNull();
  });

  it("handles server capacity-full error cleanly and surfaces localized alert", async () => {
    const u = userEvent.setup();
    vi.mocked(participationActions.approveJoinRequest).mockResolvedValueOnce({
      error: "participation.err.full",
    });

    wrap(<NotificationsList items={[makeJoinNotif()]} />);
    await u.click(screen.getByTestId("notification-accept-btn"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Sesi sudah penuh");
  });

  it("renders stale/already-resolved join requests safely without active Accept/Decline buttons", () => {
    wrap(
      <NotificationsList
        items={[
          makeJoinNotif({ request_status: "withdrawn" }),
        ]}
      />,
    );

    expect(screen.queryByTestId("notification-accept-btn")).toBeNull();
    expect(screen.queryByTestId("notification-decline-btn")).toBeNull();
    expect(screen.getByTestId("notification-request-resolved").textContent).toContain("DITARIK PEMOHON");
  });

  it("shows RaceMAKING Navigation and Detail links for join_request_approved notifications", () => {
    wrap(
      <NotificationsList
        items={[
          makeJoinNotif({
            kind: "join_request_approved",
            request_status: "approved",
          }),
        ]}
      />,
    );

    const navLink = screen.getByRole("link", { name: /Navigasi RaceMAKING/ }) as HTMLAnchorElement;
    expect(navLink.getAttribute("href")).toBe(`/navigate?session=${S_ID}`);
  });
});
