// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import { DiscoveryPanel } from "./DiscoveryPanel";
import { nearbyResult, origin, session } from "./discovery/fixtures.test-util";
import { groupIntoSpots } from "./discovery/spots";
import type { OriginState } from "./discovery/originStore";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const READY_ORIGIN: OriginState = { status: "ready", origin: origin(), reason: null };

afterEach(cleanup);

describe("DiscoveryPanel", () => {
  it("shows fail-closed location-required state with retry when GPS is denied", async () => {
    const onRetryLocation = vi.fn();
    const u = userEvent.setup();
    wrap(
      <DiscoveryPanel
        originState={{ status: "error", origin: null, reason: "denied" }}
        state={{ status: "idle", result: null, retrying: false, error: null }}
        active
        sort="distance"
        onSortChange={vi.fn()}
        spots={[]}
        selectedSpotKey={null}
        selectedSessionId={null}
        onSelect={vi.fn()}
        onBack={vi.fn()}
        onRetryDiscovery={vi.fn()}
        onRetryLocation={onRetryLocation}
      />,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Lokasi diperlukan")).toBeTruthy();
    expect(screen.getByText(/Izin lokasi ditolak/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(onRetryLocation).toHaveBeenCalledTimes(1);
  });

  it("displays distance, frozen badge, truncation notice, and switches sort order", async () => {
    const onSortChange = vi.fn();
    const u = userEvent.setup();
    const openS = session({ id: "00000000-0000-0000-0000-000000000001", distanceM: 4200, status: "open", acceptsRequests: true });
    const frozenS = session({ id: "00000000-0000-0000-0000-000000000002", category: "convoy", distanceM: 18500, status: "open", acceptsRequests: false });
    const result = nearbyResult([openS, frozenS], { truncated: true });
    wrap(
      <DiscoveryPanel
        originState={READY_ORIGIN}
        state={{ status: "ready", result, retrying: false, error: null }}
        active
        sort="distance"
        onSortChange={onSortChange}
        spots={groupIntoSpots(result.sessions, "distance")}
        selectedSpotKey={null}
        selectedSessionId={null}
        onSelect={vi.fn()}
        onBack={vi.fn()}
        onRetryDiscovery={vi.fn()}
        onRetryLocation={vi.fn()}
      />,
    );
    expect(screen.getByText("4,2 km")).toBeTruthy();
    expect(screen.getByText("19 km")).toBeTruthy();
    expect(screen.getByText("CHECK-IN DIBUKA")).toBeTruthy();
    expect(screen.getByText(/Menampilkan 500 sesi pertama dalam radius 100 km/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Waktu mulai" }));
    expect(onSortChange).toHaveBeenCalledWith("starts_at");
  });
});
