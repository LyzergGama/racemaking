"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Map, Navigation, List, PlusSquare, MessageSquare, User } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAppShellState } from "./AppShellState";

const items = [
  { k: "map", href: "/map", Icon: Map },
  { k: "navigate", href: "/navigate", Icon: Navigation },
  { k: "sessions", href: "/sessions", Icon: List },
  { k: "create", href: "/create", Icon: PlusSquare },
  { k: "chats", href: "/chats", Icon: MessageSquare },
  { k: "profile", href: "/profile", Icon: User },
] as const;

function isRouteActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function isFullBleedRoute(pathname: string): boolean {
  return isRouteActive(pathname, "/map") || isRouteActive(pathname, "/navigate");
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function Shell({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  const path = usePathname();
  const shellStore = useAppShellState();
  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef(path);
  const restoringRef = useRef(false);
  const [pendingState, setPendingState] = useState<{ href: string; fromPath: string; showBar: boolean } | null>(null);
  const barTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pendingHref = pendingState && pendingState.fromPath === path ? pendingState.href : null;
  const showProgressBar = Boolean(pendingState && pendingState.fromPath === path && pendingState.showBar);

  // Clear pending navigation timers whenever the route finishes changing or on unmount.
  useEffect(() => {
    if (barTimerRef.current) {
      clearTimeout(barTimerRef.current);
      barTimerRef.current = null;
    }
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, [path]);

  useEffect(() => {
    return () => {
      if (barTimerRef.current) clearTimeout(barTimerRef.current);
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    };
  }, []);

  // Preserve scroll position per pathname inside the custom <main> scroll container.
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onScroll = () => {
      if (restoringRef.current) return;
      shellStore.setScroll(pathRef.current, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
    };
  }, [shellStore]);

  // Synchronously update pathRef and restore saved scroll offset (including after Suspense/loading.tsx settles).
  useIsomorphicLayoutEffect(() => {
    pathRef.current = path;
    const el = mainRef.current;
    if (!el) return;

    const saved = isFullBleedRoute(path) ? 0 : shellStore.getScroll(path);
    if (saved <= 0) {
      restoringRef.current = false;
      el.scrollTop = 0;
      return;
    }

    restoringRef.current = true;
    const apply = () => {
      if (!mainRef.current || pathRef.current !== path) return false;
      mainRef.current.scrollTop = saved;
      return mainRef.current.scrollTop >= saved - 2;
    };

    const stopRestoring = () => {
      restoringRef.current = false;
      if (ro) ro.disconnect();
      clearTimeout(timeoutId);
      el.removeEventListener("wheel", stopRestoring);
      el.removeEventListener("touchstart", stopRestoring);
      el.removeEventListener("pointerdown", stopRestoring);
    };

    apply();
    let ro: ResizeObserver | null = null;
    const rafId = requestAnimationFrame(() => {
      apply();
    });

    const timeoutId = setTimeout(stopRestoring, 650);
    el.addEventListener("wheel", stopRestoring, { passive: true });
    el.addEventListener("touchstart", stopRestoring, { passive: true });
    el.addEventListener("pointerdown", stopRestoring, { passive: true });

    if (typeof ResizeObserver !== "undefined" && contentRef.current) {
      ro = new ResizeObserver(() => {
        apply();
      });
      ro.observe(contentRef.current);
    }

    return () => {
      cancelAnimationFrame(rafId);
      stopRestoring();
    };
  }, [path, shellStore]);

  const handleNavClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
      // Allow browser default for modified clicks (open in new tab, etc.).
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

      const el = mainRef.current;
      if (el && !restoringRef.current) {
        shellStore.setScroll(path, el.scrollTop);
      }

      // Tapping the currently active root tab scrolls smoothly to top like a native mobile app.
      if (path === href) {
        restoringRef.current = false;
        if (el && el.scrollTop > 0) {
          e.preventDefault();
          el.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
          shellStore.setScroll(path, 0);
        }
        return;
      }

      // Start optimistic active highlight + delayed real progress bar if server fetch takes >90ms.
      if (barTimerRef.current) clearTimeout(barTimerRef.current);
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
      const fromPath = path;
      setPendingState({ href, fromPath, showBar: false });
      barTimerRef.current = setTimeout(() => {
        setPendingState((cur) => (cur && cur.href === href && cur.fromPath === fromPath ? { ...cur, showBar: true } : cur));
      }, 90);
      clearTimerRef.current = setTimeout(() => {
        setPendingState(null);
      }, 8000);
    },
    [path, shellStore],
  );

  const fullBleed = isFullBleedRoute(path);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-obsidian md:flex-row">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-graphite p-4 md:flex">
        <div className="mb-6">
          <div className="font-display text-3xl tracking-wide">
            Race<span className="text-signal">MAKING</span>
          </div>
          <div className="font-mono text-[10px] tracking-widest text-ash">{t("brand.by")}</div>
        </div>
        <nav aria-label={t("nav.primaryLabel")} className="flex flex-col gap-1">
          {items.map(({ k, href, Icon }) => {
            const committedActive = isRouteActive(path, href);
            const visualActive = pendingHref ? pendingHref === href : committedActive;
            return (
              <Link
                key={k}
                href={href}
                prefetch
                scroll={false}
                aria-current={committedActive ? "page" : undefined}
                onClick={(e) => handleNavClick(e, href)}
                className={cn(
                  "rm-press relative flex min-h-11 items-center gap-3 border-l-2 px-3 select-none",
                  visualActive
                    ? "border-signal bg-obsidian/70 text-signal"
                    : "border-transparent text-ash hover:bg-obsidian/40 hover:text-bone",
                )}
              >
                <Icon size={20} aria-hidden />
                <span className="font-mono text-[10px] tracking-widest">{t(`nav.${k}`)}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <main
        ref={mainRef}
        data-shell-main
        className={cn(
          "relative min-h-0 flex-1 overscroll-y-contain",
          fullBleed ? "overflow-y-auto md:overflow-hidden" : "overflow-y-auto",
        )}
      >
        {showProgressBar && (
          <div
            role="progressbar"
            aria-label={t("nav.loadingRoute")}
            aria-busy="true"
            className="pointer-events-none sticky top-0 z-50 h-0.5 w-full overflow-hidden bg-line/60"
          >
            <div className="rm-nav-progress h-full w-full bg-signal" />
          </div>
        )}
        {fullBleed ? (
          children
        ) : (
          <div ref={contentRef} key={path} className="rm-screen-enter pb-6 md:pb-8">
            {children}
          </div>
        )}
      </main>

      <nav
        aria-label={t("nav.mobileLabel")}
        data-testid="mobile-bottom-nav"
        className="pb-safe relative z-40 shrink-0 border-t border-line bg-graphite/95 backdrop-blur-md md:hidden"
      >
        <div className="flex items-stretch">
          {items.map(({ k, href, Icon }) => {
            const committedActive = isRouteActive(path, href);
            const visualActive = pendingHref ? pendingHref === href : committedActive;
            return (
              <Link
                key={k}
                href={href}
                prefetch
                scroll={false}
                aria-current={committedActive ? "page" : undefined}
                onClick={(e) => handleNavClick(e, href)}
                className={cn(
                  "rm-press relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 select-none px-0.5",
                  visualActive ? "text-signal" : "text-ash hover:text-bone",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-x-2 top-0 h-[2px] transition-opacity duration-150",
                    visualActive ? "bg-signal opacity-100" : "bg-transparent opacity-0",
                  )}
                />
                <Icon size={20} strokeWidth={visualActive ? 2.25 : 1.85} aria-hidden />
                <span className="font-mono text-[9px] tracking-wider">{t(`nav.${k}`)}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

