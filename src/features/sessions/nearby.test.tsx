// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import type { DiscoveryFetcher } from "@/features/map/discovery/api";
import { nearbyResult, origin, session } from "@/features/map/discovery/fixtures.test-util";
import type { DiscoveryLocationReader } from "@/features/map/discovery/location";
import { resetDiscoveryOriginForTests } from "@/features/map/discovery/originStore";
import type { JoinReadClient } from "@/features/participation/useMyJoinRequests";
import { NearbySessionCard } from "./NearbySessionCard";
import { NearbySessionsTab } from "./NearbySessionsTab";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("@/features/participation/actions", () => ({
  requestToJoin: vi.fn(async () => ({ ok: true })),
  withdrawJoinRequest: vi.fn(async () => ({ ok: true })),
  leaveSession: vi.fn(async () => ({ ok: true })),
  approveJoinRequest: vi.fn(async () => ({ ok: true })),
  rejectJoinRequest: vi.fn(async () => ({ ok: true })),
  removeParticipant: vi.fn(async () => ({ ok: true })),
  openRegistration: vi.fn(async () => ({ ok: true })),
}));

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const mockJoinClient = (): JoinReadClient => ({
  rpc: async () => ({ data: [], error: null }),
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
});

afterEach(() => {
  cleanup();
  resetDiscoveryOriginForTests();
  vi.restoreAllMocks();
});

describe("NearbySessionCard (public-safe)", () => {
  it("renders only public-safe fields, distance, and expands JoinPanel for open joinable sessions", async () => {
    const u = userEvent.setup();
    const s = session({
      id: "00000000-0000-4000-8000-000000000001",
      category: "track_session",
      vehicleKind: "car",
      status: "open",
      capacity: 18,
      venueId: "00000000-0000-4000-8000-000000000099",
      venueName: "Sirkuit Sentul",
      distanceM: 32_400,
      acceptsRequests: true,
    });
    wrap(<ul><NearbySessionCard session={s} getJoinClient={mockJoinClient} /></ul>);
    expect(screen.getByText("COMPETE")).toBeTruthy();
    expect(screen.getByText("Sesi trek")).toBeTruthy();
    expect(screen.getByText("32 km")).toBeTruthy();
    expect(screen.getByText("Sirkuit Sentul")).toBeTruthy();
    expect(screen.getByText("VENUE TERVERIFIKASI")).toBeTruthy();
    // Never displays raw coordinates or organizer-only wording
    expect(document.body.textContent).not.toMatch(/106\.825|-6\.225/);

    await u.click(screen.getByRole("button", { name: "Lihat detail & gabung" }));
    expect(await screen.findByRole("button", { name: "Minta gabung" })).toBeTruthy();
  });

  it("renders frozen open session visibly as non-joinable and never renders a Request button when expanded", async () => {
    const u = userEvent.setup();
    const frozen = session({
      id: "00000000-0000-4000-8000-000000000002",
      status: "open",
      acceptsRequests: false,
      distanceM: 1200,
    });
    wrap(<ul><NearbySessionCard session={frozen} getJoinClient={mockJoinClient} /></ul>);
    expect(screen.getByText("CHECK-IN DIBUKA")).toBeTruthy();
    expect(screen.getByText("1,2 km")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Lihat detail & gabung" }));
    expect(await screen.findByText(/Check-in sudah dibuka\. Sesi tidak lagi menerima permintaan gabung baru\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Minta gabung" })).toBeNull();
  });
});

describe("NearbySessionsTab", () => {
  it("fails closed with zero RPC calls when GPS is denied, and recovers on retry", async () => {
    const u = userEvent.setup();
    let allow = false;
    const reader = vi.fn<DiscoveryLocationReader>(async () =>
      allow ? { ok: true, origin: origin(-6.2, 106.82, 2000) } : { ok: false, reason: "denied" },
    );
    const fetcher = vi.fn<DiscoveryFetcher>(async () => nearbyResult([session({ distanceM: 3500 })]));

    wrap(<NearbySessionsTab enabled discoveryOptions={{ reader, fetcher }} getJoinClient={mockJoinClient} />);
    expect(await screen.findByText("Lokasi diperlukan")).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();

    allow = true;
    await u.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(await screen.findByText("3,5 km")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("applies identical filters, sorting, truncation notice, and Refresh Location to sessions_nearby", async () => {
    const u = userEvent.setup();
    let seq = 0;
    const reader = vi.fn<DiscoveryLocationReader>(async () => ({ ok: true, origin: origin(-6.2, 106.82, ++seq * 1000) }));
    const fetcher = vi.fn<DiscoveryFetcher>(async (_req, _f, sort) =>
      nearbyResult([session({ distanceM: 5000, status: "open", acceptsRequests: false })], { truncated: true, sort }),
    );

    wrap(<NearbySessionsTab enabled discoveryOptions={{ reader, fetcher }} getJoinClient={mockJoinClient} />);
    expect(await screen.findByText("5,0 km")).toBeTruthy();
    expect(screen.getByText("RADIUS 100 KM")).toBeTruthy();
    expect(screen.getByText(/Menampilkan 500 sesi pertama dalam radius 100 km/)).toBeTruthy();
    expect(screen.getByText("CHECK-IN DIBUKA")).toBeTruthy();

    await u.click(screen.getByRole("button", { name: "Waktu mulai" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher.mock.calls[1][2]).toBe("starts_at");

    await u.click(screen.getByRole("button", { name: /Filter/ }));
    await u.selectOptions(screen.getByLabelText("Jenis sesi"), "convoy");
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(fetcher.mock.calls[2][1].category).toBe("convoy");

    await u.click(screen.getByRole("button", { name: "Perbarui lokasi" }));
    await waitFor(() => expect(reader).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  });
});
