// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import messages from "../../../messages/id.json";
import { STATUSES, type SessionStatus } from "@/features/sessions/lifecycle";

vi.mock("@/features/routes/RouteView", () => ({ RouteView: () => <div data-testid="route-map" /> }));

import { ExpiryGate } from "./ExpiryGate";
import { SessionLogistics, type LogisticsDestination, type LogisticsRoute } from "./SessionLogistics";
import { useServerClock } from "./useServerClock";

const START = "2026-12-20T01:00:00Z";
const END = "2026-12-20T04:00:00Z";
const t = (iso: string) => Date.parse(iso);
const provider = { styleUrl: "https://tiles.example/style.json" };
const meeting: LogisticsDestination = { lat: -6.5, lng: 106.85, source: "meeting_point" };
const venue: LogisticsDestination = { lat: -6.6, lng: 106.9, source: "venue" };
const route: LogisticsRoute = { title: "Puncak loop", distanceM: 42_000, coordinates: [[106.8, -6.5], [106.9, -6.6]] };

const SESSION_ID = "11111111-1111-4111-8111-111111111111";

type P = Parameters<typeof SessionLogistics>[0];
const base: P = { sessionId: SESSION_ID, status: "open", startsAt: START, endsAt: END, serverNow: t(START) - 3600_000, destination: meeting, hasRoute: true, route, provider };
const el = (over: Partial<P> = {}) => <NextIntlClientProvider locale="id" messages={messages}><SessionLogistics {...base} {...over} /></NextIntlClientProvider>;
const show = (over: Partial<P> = {}) => render(el(over));
const link = () => screen.queryByRole("link", { name: /Buka arah di Google Maps/ });
const navLink = () => screen.queryByRole("link", { name: /NAVIGATE WITH RACEMAKING/ });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

let geolocation: Mock<() => object>;
beforeEach(() => {
  vi.useFakeTimers();
  // The client's own clock is deliberately wrong (two hours behind the server) in every test.
  vi.setSystemTime(base.serverNow - 2 * 3600_000);
  geolocation = vi.fn(() => ({ getCurrentPosition: vi.fn(), watchPosition: vi.fn() }));
  Object.defineProperty(navigator, "geolocation", { configurable: true, get: () => geolocation() });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "geolocation");
});

describe("countdown", () => {
  it("shows the time left from the SERVER clock, not the wrong device clock, and keeps ticking", () => {
    show();
    expect(screen.getByRole("timer").textContent).toBe("01:00:00");
    advance(1); // the first post-mount sync must not jump to the device clock (which would read 3:00:00)
    expect(screen.getByRole("timer").textContent).toBe("01:00:00");
    advance(30_000);
    expect(screen.getByRole("timer").textContent).toBe("00:59:30");
  });
  it("shows days when the start is more than a day away", () => {
    show({ serverNow: t(START) - (86400 + 3600) * 1000 });
    expect(screen.getByRole("timer").textContent).toBe("1 hari 01:00:00");
  });
  it("at the scheduled start says so, and does not start the session or change anything else", () => {
    show({ serverNow: t(START) - 2000 });
    advance(3000);
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.getByText(/Waktu mulai terjadwal sudah tiba/)).toBeTruthy();
    expect(link()).toBeTruthy(); // directions are unaffected
    expect(navLink()).toBeTruthy();
  });
  it("an invalid schedule hides the countdown only: directions and route stay", () => {
    show({ startsAt: "2026-12-20T09:00:00Z", endsAt: END, serverNow: t(END) - 3600_000 });
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.queryByText("Mulai dalam")).toBeNull();
    expect(link()).toBeTruthy();
    expect(navLink()).toBeTruthy();
    expect(screen.getByTestId("route-map")).toBeTruthy();
  });
  it("an unreadable start also hides the countdown only", () => {
    show({ startsAt: "garbage" });
    expect(screen.queryByRole("timer")).toBeNull();
    expect(link()).toBeTruthy();
    expect(navLink()).toBeTruthy();
  });
  it.each(STATUSES.map((s) => [s]))("%s: countdown only before the session runs", (s: SessionStatus) => {
    show({ status: s });
    expect(!!screen.queryByRole("timer")).toBe(s === "published" || s === "open" || s === "full");
  });
});

describe("directions gate", () => {
  it.each(STATUSES.map((s) => [s]))("%s", (s: SessionStatus) => {
    show({ status: s });
    expect(!!link()).toBe(s === "open" || s === "full" || s === "in_progress");
    expect(!!navLink()).toBe(s === "open" || s === "full" || s === "in_progress");
    expect(!!screen.queryByTestId("route-map")).toBe(s === "open" || s === "full" || s === "in_progress");
  });
  it("published tells the organizer when directions will appear", () => {
    show({ status: "published" });
    expect(screen.getByText(/Arah dan rute privat tersedia saat sesi dibuka/)).toBeTruthy();
  });
  it("renders NAVIGATE WITH RACEMAKING as the primary Signal Orange link with zero coordinates in URL, plus Google Maps fallback", () => {
    show();
    const nav = navLink() as HTMLAnchorElement;
    expect(nav).toBeTruthy();
    const navUrl = new URL(nav.href);
    expect(navUrl.pathname).toBe("/navigate");
    expect(navUrl.searchParams.get("session")).toBe(SESSION_ID);
    expect([...navUrl.searchParams.keys()]).toEqual(["session"]);
    // Never place precise coordinates in the internal /navigate URL
    expect(nav.href).not.toContain("-6.5");
    expect(nav.href).not.toContain("106.85");
    expect(nav.className).toContain("bg-signal");

    const a = link() as HTMLAnchorElement;
    const u = new URL(a.href);
    expect(u.origin + u.pathname).toBe("https://www.google.com/maps/dir/");
    expect(u.searchParams.get("destination")).toBe("-6.5,106.85");
    expect(u.searchParams.has("origin")).toBe(false);
    expect(a.target).toBe("_blank");
    expect(a.rel).toContain("noopener"); expect(a.rel).toContain("noreferrer");
    expect(a.className).not.toContain("bg-signal");
    expect(screen.getByText(/titik temu presisi sesi ini/)).toBeTruthy();
  });
  it("a venue-only session points at the approved venue and offers built-in navigation without coordinates in URL", () => {
    show({ destination: venue });
    const nav = navLink() as HTMLAnchorElement;
    expect(new URL(nav.href).pathname + new URL(nav.href).search).toBe(`/navigate?session=${SESSION_ID}`);
    expect(nav.href).not.toContain("-6.6");
    expect(new URL((link() as HTMLAnchorElement).href).searchParams.get("destination")).toBe("-6.6,106.9");
    expect(screen.getByText(/venue terverifikasi sesi ini/)).toBeTruthy();
  });
  it("no destination: no link, a plain explanation", () => {
    show({ destination: null });
    expect(link()).toBeNull();
    expect(navLink()).toBeNull();
    expect(screen.getByText(/Belum ada titik tujuan/)).toBeTruthy();
  });
  it("a linked route that failed to load is reported, not silently dropped", () => {
    show({ route: null });
    expect(screen.getByRole("alert").textContent).toMatch(/Rute tidak bisa dimuat/);
  });
  it("no route linked: no route section", () => {
    show({ hasRoute: false, route: null });
    expect(screen.queryByText("Rute")).toBeNull();
  });
  it("route without a configured map: shows the title and distance and says the map is unavailable", () => {
    show({ provider: null });
    expect(screen.getByText("Puncak loop")).toBeTruthy();
    expect(screen.getByText("Peta tidak tersedia.")).toBeTruthy();
  });
});

describe("expiry at ends_at", () => {
  it("hides directions, built-in nav button, and route the moment the server-based clock reaches ends_at, with the tab left open", () => {
    show({ status: "in_progress", serverNow: t(END) - 2000 });
    expect(link()).toBeTruthy(); expect(navLink()).toBeTruthy(); expect(screen.getByTestId("route-map")).toBeTruthy();
    advance(2500);
    expect(link()).toBeNull(); expect(navLink()).toBeNull(); expect(screen.queryByTestId("route-map")).toBeNull();
    expect(screen.getByText(/disembunyikan karena jadwal sesi sudah berakhir/)).toBeTruthy();
  });
  it("is hidden from the first render when the server clock is already past ends_at", () => {
    show({ status: "open", serverNow: t(END) + 1000 });
    expect(link()).toBeNull(); expect(navLink()).toBeNull(); expect(screen.queryByTestId("route-map")).toBeNull();
    expect(screen.getByText(/disembunyikan karena jadwal sesi sudah berakhir/)).toBeTruthy();
  });
  it("uses the server clock: a device clock that is far behind does not keep directions alive", () => {
    vi.setSystemTime(t(END) - 5 * 3600_000); // the device thinks it is five hours before the end
    show({ status: "open", serverNow: t(END) - 1000 });
    advance(1500);
    expect(link()).toBeNull();
    expect(navLink()).toBeNull();
  });
  it("a terminal status never shows directions, ended or not", () => {
    show({ status: "completed", serverNow: t(END) + 1000 });
    expect(link()).toBeNull();
    expect(navLink()).toBeNull();
    expect(screen.queryByText(/disembunyikan karena jadwal sesi sudah berakhir/)).toBeNull();
  });
});

describe("no app-side location", () => {
  it("never touches the device geolocation, at any point of the lifecycle", () => {
    show({ status: "in_progress", serverNow: t(END) - 2000 });
    advance(5000);
    expect(geolocation).not.toHaveBeenCalled();
  });
});

describe("hydration", () => {
  it("server markup and the first client render match (no hydration warning)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const html = renderToString(el());
    expect(html).toContain("01:00:00");
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = html;
    await act(async () => { hydrateRoot(container, el()); });
    expect(errors).not.toHaveBeenCalled();
    expect(container.textContent).toContain("01:00:00");
    container.remove();
  });
});

describe("ExpiryGate", () => {
  const gate = (serverNow: number) => render(<ExpiryGate endsAt={END} serverNow={serverNow}><p>titik privat</p></ExpiryGate>);
  it("shows private content until ends_at and removes it from an open tab", () => {
    gate(t(END) - 2000);
    expect(screen.getByText("titik privat")).toBeTruthy();
    advance(2500);
    expect(screen.queryByText("titik privat")).toBeNull();
  });
  it("renders nothing when the server clock is already past ends_at", () => {
    gate(t(END));
    expect(screen.queryByText("titik privat")).toBeNull();
  });
});

describe("useServerClock", () => {
  it("returns the server time first, then follows the server clock regardless of the device clock", () => {
    const { result } = renderHook(() => useServerClock(t(START)));
    expect(result.current).toBe(t(START));
    advance(10_000);
    expect(result.current).toBe(t(START) + 10_000);
  });
  it("re-measures when the page is refreshed with a new server time", () => {
    const { result, rerender } = renderHook(({ s }) => useServerClock(s), { initialProps: { s: t(START) } });
    advance(5000);
    rerender({ s: t(START) + 60_000 });
    advance(1000);
    expect(result.current).toBe(t(START) + 61_000);
  });
  it("catches up immediately when a throttled background tab becomes visible again", () => {
    const { result } = renderHook(() => useServerClock(t(START), 60 * 60 * 1000));
    advance(1);
    vi.setSystemTime(Date.now() + 90_000); // the tab slept 90 s without a timer firing
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(result.current).toBeGreaterThanOrEqual(t(START) + 90_000);
  });
});
