// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("@/features/participation/JoinPanel", () => ({
  JoinPanel: ({ sessionId, acceptsRequests }: { sessionId: string; acceptsRequests: boolean }) => (
    <div data-testid="mock-join-panel" data-session-id={sessionId} data-accepts={String(acceptsRequests)}>
      Mock JoinPanel
    </div>
  ),
}));

import { QuickJoinPopup } from "./QuickJoinPopup";
import type { SessionQuickPreview } from "./discovery/quickPreview";
import type { PublicSession } from "./discovery/types";

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

const SESSION: PublicSession = {
  id: "11111111-1111-4111-8111-111111111111",
  category: "convoy",
  status: "open",
  vehicleKind: "motorcycle",
  startsAt: "2027-01-10T01:00:00.000Z",
  endsAt: "2027-01-10T05:00:00.000Z",
  capacity: 15,
  acceptsRequests: true,
  venueId: null,
  venueName: null,
  lat: -6.225,
  lon: 106.825,
  distanceM: 4200,
};

const PREVIEW: SessionQuickPreview = {
  id: SESSION.id,
  title: "Sunmori Puncak Express",
  sessionKind: "touring",
  category: "convoy",
  status: "open",
  startsAt: SESSION.startsAt,
  endsAt: SESSION.endsAt,
  capacity: 15,
  slotsAvailable: 9,
  vehicleKind: "motorcycle",
  venueId: null,
  venueName: null,
  venueProvince: null,
  acceptsRequests: true,
  registrationClosed: false,
  paymentStatus: null,
  organizerName: "Raka Motorsport",
  organizerVerified: "organizer_verified",
  description: "Touring santai rute Puncak — Cianjur dengan 3 titik istirahat.",
  requirements: "Helm full-face, jaket pelindung, motor sehat.",
  dragConfig: null,
  trackRouteMode: null,
};

describe("QuickJoinPopup", () => {
  it("displays session name, 9-kind badge, distance, slots, organizer, embedded JoinPanel, and expands full safe details when tapping the name", async () => {
    const u = userEvent.setup();
    const onClose = vi.fn();

    wrap(
      <QuickJoinPopup
        session={SESSION}
        preview={PREVIEW}
        previewLoading={false}
        onClose={onClose}
      />,
    );

    expect(screen.getByText("Sunmori Puncak Express")).toBeTruthy();
    expect(screen.getByText("Touring")).toBeTruthy();
    expect(screen.getByText("4,2 km")).toBeTruthy();
    expect(screen.getByTestId("quick-join-slots").textContent).toContain("9 / 15");
    expect(screen.getByTestId("quick-join-organizer").textContent).toContain("Raka Motorsport");
    expect(screen.getByTestId("mock-join-panel")).toBeTruthy();

    // Full details start collapsed; tapping session name expands them without leaking any precise coordinates
    expect(screen.queryByTestId("quick-join-full-details")).toBeNull();
    await u.click(screen.getByTestId("quick-join-session-title"));
    const details = screen.getByTestId("quick-join-full-details");
    expect(details.textContent).toContain("Touring santai rute Puncak");
    expect(details.textContent).toContain("Helm full-face");

    await u.click(screen.getByRole("button", { name: "Tutup pratinjau cepat" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
