// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../messages/id.json";
import { AppShellProvider, createAppShellStore, resetAppShellMemoryForTests } from "./AppShellState";
import { Shell } from "./Shell";

let mockedPathname = "/sessions";

vi.mock("next/navigation", () => ({
  usePathname: () => mockedPathname,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    prefetch: _prefetch,
    scroll: _scroll,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
    prefetch?: boolean;
    scroll?: boolean;
  }) => {
    void _prefetch;
    void _scroll;
    return (
      <a
        href={href}
        onClick={(e) => {
          onClick?.(e);
          e.preventDefault();
        }}
        {...rest}
      >
        {children}
      </a>
    );
  },
}));

beforeEach(() => {
  mockedPathname = "/sessions";
  resetAppShellMemoryForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("AppShellStore in-memory state", () => {
  it("preserves scroll positions, map camera, filters, and sheet snap strictly in memory", () => {
    const lsSet = vi.spyOn(Storage.prototype, "setItem");
    const store = createAppShellStore();

    store.setScroll("/sessions", 420);
    store.patchMapMemory({
      camera: { center: [106.85, -6.53], zoom: 11.4 },
      framedOriginAt: 1735000000000,
      sort: "starts_at",
      sheetSnap: "half",
    });
    store.patchNearbyMemory({ sort: "starts_at" });

    expect(store.getScroll("/sessions")).toBe(420);
    expect(store.getScroll("/unknown")).toBe(0);
    expect(store.getMapMemory().camera).toEqual({ center: [106.85, -6.53], zoom: 11.4 });
    expect(store.getMapMemory().sheetSnap).toBe("half");
    expect(store.getNearbyMemory().sort).toBe("starts_at");
    expect(lsSet).not.toHaveBeenCalled();

    lsSet.mockRestore();
  });
});

describe("Shell persistent navigation & scroll preservation", () => {
  it("renders distinct desktop and mobile navigation landmarks with accurate aria-current", () => {
    render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div>Halaman sesi</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );

    const primaryNav = screen.getByRole("navigation", { name: "Navigasi utama" });
    const mobileNav = screen.getByRole("navigation", { name: "Navigasi bawah" });
    expect(primaryNav).toBeTruthy();
    expect(mobileNav).toBeTruthy();

    const activeLinks = screen.getAllByRole("link", { current: "page" });
    expect(activeLinks.length).toBe(2);
    expect(activeLinks.every((a) => a.getAttribute("href") === "/sessions")).toBe(true);
  });

  it("saves and restores main container scroll position across route switches", () => {
    const { rerender } = render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div style={{ height: 2000 }}>Daftar sesi</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );

    const main = screen.getByRole("main");
    main.scrollTop = 340;
    fireEvent.scroll(main);

    // Switch to /chats (fresh scrollTop = 0)
    mockedPathname = "/chats";
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div>Obrolan</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );
    expect(main.scrollTop).toBe(0);

    // Return to /sessions -> restores 340
    mockedPathname = "/sessions";
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div style={{ height: 2000 }}>Daftar sesi</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );
    expect(main.scrollTop).toBe(340);
  });

  it("scrolls back to top when tapping the already-active root tab", () => {
    render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div style={{ height: 2000 }}>Daftar sesi</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );

    const main = screen.getByRole("main");
    const scrollToSpy = vi.fn();
    main.scrollTo = scrollToSpy;
    main.scrollTop = 280;

    const mobileNav = screen.getByTestId("mobile-bottom-nav");
    const sessionsLink = mobileNav.querySelector('a[href="/sessions"]')!;
    fireEvent.click(sessionsLink);

    expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });

  it("shows delayed non-blocking route progress bar when navigation is pending and clears on commit", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div>Sesi</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );

    const mobileNav = screen.getByTestId("mobile-bottom-nav");
    const profileLink = mobileNav.querySelector('a[href="/profile"]')!;
    fireEvent.click(profileLink);

    // Progress bar is delayed 90ms so fast transitions never flash.
    expect(screen.queryByRole("progressbar")).toBeNull();
    // aria-current stays truthful to committed pathname (/sessions).
    expect(profileLink.getAttribute("aria-current")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByRole("progressbar")).toBeTruthy();

    // Commit route change -> progress bar clears immediately.
    mockedPathname = "/profile";
    rerender(
      <NextIntlClientProvider locale="id" messages={messages}>
        <AppShellProvider>
          <Shell>
            <div>Profil</div>
          </Shell>
        </AppShellProvider>
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
