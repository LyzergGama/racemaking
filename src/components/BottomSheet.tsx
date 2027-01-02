"use client";

import { useCallback, useEffect, useRef } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { triggerHaptic } from "@/lib/haptics";
import type { SheetSnap } from "./AppShellState";

export const SNAP_ORDER: readonly SheetSnap[] = ["peek", "half", "full"] as const;

export const SNAP_HEIGHT_PCT: Record<SheetSnap, number> = {
  peek: 30,
  half: 56,
  full: 86,
};

const MIN_PCT = SNAP_HEIGHT_PCT.peek;
const MAX_PCT = SNAP_HEIGHT_PCT.full;
const FAST_FLICK_PX_PER_MS = 0.35;
const VERY_FAST_FLICK_PX_PER_MS = 0.9;

/** Apply damped rubber-band resistance when dragging past the min/max sheet detents. */
export function applyRubberBand(rawPct: number, minPct = MIN_PCT, maxPct = MAX_PCT): number {
  if (rawPct < minPct) {
    return minPct - (minPct - rawPct) * 0.28;
  }
  if (rawPct > maxPct) {
    return maxPct + (rawPct - maxPct) * 0.22;
  }
  return rawPct;
}

/**
 * Determine the target snap detent after a pointer drag ends.
 * Negative velocity = dragging upward (expanding); positive velocity = dragging downward (collapsing).
 */
export function resolveNextSnap(
  currentPct: number,
  velocityPxPerMs: number,
  startSnap: SheetSnap,
): SheetSnap {
  const startIndex = SNAP_ORDER.indexOf(startSnap);

  if (velocityPxPerMs <= -VERY_FAST_FLICK_PX_PER_MS) {
    return "full";
  }
  if (velocityPxPerMs >= VERY_FAST_FLICK_PX_PER_MS) {
    return "peek";
  }
  if (velocityPxPerMs <= -FAST_FLICK_PX_PER_MS) {
    return SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, startIndex + 1)];
  }
  if (velocityPxPerMs >= FAST_FLICK_PX_PER_MS) {
    return SNAP_ORDER[Math.max(0, startIndex - 1)];
  }

  let best: SheetSnap = "peek";
  let bestDist = Infinity;
  for (const snap of SNAP_ORDER) {
    const dist = Math.abs(currentPct - SNAP_HEIGHT_PCT[snap]);
    if (dist < bestDist) {
      bestDist = dist;
      best = snap;
    }
  }
  return best;
}

/** Cycle snap detent on single tap of the drag handle. */
export function cycleSnap(current: SheetSnap): SheetSnap {
  if (current === "peek") return "half";
  if (current === "half") return "full";
  return "peek";
}

export function stepSnap(current: SheetSnap, delta: 1 | -1): SheetSnap {
  const idx = SNAP_ORDER.indexOf(current);
  const next = Math.max(0, Math.min(SNAP_ORDER.length - 1, idx + delta));
  return SNAP_ORDER[next];
}

type BottomSheetProps = {
  ariaLabel: string;
  snap: SheetSnap;
  onSnapChange: (next: SheetSnap) => void;
  header: React.ReactNode;
  children: React.ReactNode;
  bodyAriaBusy?: boolean;
  className?: string;
};

/**
 * Mobile draggable bottom sheet (peek / half / full detents with velocity + rubber-band physics)
 * that seamlessly becomes a docked right-hand side panel on md+ desktop screens.
 */
export function BottomSheet({
  ariaLabel,
  snap,
  onSnapChange,
  header,
  children,
  bodyAriaBusy,
  className,
}: BottomSheetProps) {
  const t = useTranslations("sheet");
  const sectionRef = useRef<HTMLElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startPct: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    containerHeight: number;
    currentPct: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const setSheetHeightVar = useCallback((pct: number) => {
    const el = sectionRef.current;
    if (!el) return;
    el.style.setProperty("--rm-sheet-h", `${pct.toFixed(2)}%`);
  }, []);

  useEffect(() => {
    setSheetHeightVar(SNAP_HEIGHT_PCT[snap]);
  }, [snap, setSheetHeightVar]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // Ignore drags initiated directly on interactive buttons inside header (except the handle itself).
    const target = e.target as HTMLElement | null;
    if (target?.closest("button:not([data-sheet-handle]), a, input, select")) return;

    const section = sectionRef.current;
    const parentHeight = section?.parentElement?.clientHeight || window.innerHeight || 720;
    const currentPct = SNAP_HEIGHT_PCT[snap];

    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startPct: currentPct,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocity: 0,
      containerHeight: Math.max(320, parentHeight),
      currentPct,
      moved: false,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) >= 6) {
      drag.moved = true;
      sectionRef.current?.setAttribute("data-dragging", "true");
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // jsdom / unsupported pointer capture
      }
    }
    if (!drag.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVelocity = (e.clientY - drag.lastY) / dt;
    drag.velocity = drag.velocity * 0.4 + instantVelocity * 0.6;
    drag.lastY = e.clientY;
    drag.lastTime = now;

    const deltaPct = (-dy / drag.containerHeight) * 100;
    const clampedPct = applyRubberBand(drag.startPct + deltaPct);
    drag.currentPct = clampedPct;
    setSheetHeightVar(clampedPct);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    sectionRef.current?.removeAttribute("data-dragging");

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (!drag.moved) return;
    suppressClickRef.current = true;
    setTimeout(() => {
      suppressClickRef.current = false;
    }, 60);

    if (cancelled) {
      setSheetHeightVar(SNAP_HEIGHT_PCT[snap]);
      return;
    }

    const next = resolveNextSnap(drag.currentPct, drag.velocity, snap);
    setSheetHeightVar(SNAP_HEIGHT_PCT[next]);
    if (next !== snap) {
      onSnapChange(next);
    }
  };

  const handleToggleSnap = () => {
    if (suppressClickRef.current) return;
    triggerHaptic("tap");
    onSnapChange(cycleSnap(snap));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      onSnapChange(stepSnap(snap, 1));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      onSnapChange(stepSnap(snap, -1));
    } else if (e.key === "Escape" && snap !== "peek") {
      e.preventDefault();
      onSnapChange("peek");
    }
  };

  const expanded = snap !== "peek";

  return (
    <section
      ref={sectionRef}
      aria-label={ariaLabel}
      data-sheet-snap={snap}
      style={{ "--rm-sheet-h": `${SNAP_HEIGHT_PCT[snap]}%` } as React.CSSProperties}
      className={cn(
        "absolute inset-x-0 bottom-0 z-10 flex h-[var(--rm-sheet-h)] min-h-[11.5rem] max-h-[88%] flex-col border-t-2 border-line bg-graphite/98 shadow-[0_-12px_36px_rgba(0,0,0,0.72)] backdrop-blur-md transition-[height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[dragging=true]:transition-none md:inset-y-0 md:left-auto md:h-auto md:max-h-none md:min-h-0 md:w-80 md:border-l md:border-t-0 md:border-l-line md:bg-graphite md:shadow-none md:transition-none",
        expanded && "border-t-signal",
        className,
      )}
    >
      {/* Mobile drag zone & accessible snap handle */}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        className="shrink-0 touch-none select-none border-b border-line/70 bg-obsidian/45 md:touch-auto"
      >
        <div className="flex items-center justify-center pt-2 pb-1 md:hidden">
          <button
            type="button"
            data-sheet-handle
            aria-label={expanded ? t("collapse") : t("expand")}
            aria-expanded={expanded}
            onClick={handleToggleSnap}
            onKeyDown={handleKeyDown}
            className="group relative flex min-h-7 w-32 cursor-grab items-center justify-center active:cursor-grabbing"
          >
            <span className="flex flex-col items-center gap-0.5" aria-hidden>
              <span className={cn("h-0.5 w-11 transition-colors", expanded ? "bg-signal" : "bg-ash/80 group-hover:bg-signal")} />
              <span className="h-0.5 w-7 bg-line transition-colors group-hover:bg-signal/60" />
            </span>
            <span className="sr-only">{t("dragHandle")}</span>
            {snap === "full" ? (
              <ChevronDown size={12} className="absolute right-2 text-ash transition-colors group-hover:text-signal" aria-hidden />
            ) : (
              <ChevronUp size={12} className="absolute right-2 text-ash transition-colors group-hover:text-signal" aria-hidden />
            )}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 pt-1 pb-2 md:pt-3">{header}</div>
      </div>

      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4 pt-1"
        aria-busy={bodyAriaBusy}
      >
        {children}
      </div>
    </section>
  );
}

/**
 * Lightweight swipe-down-to-dismiss pointer gesture hook for floating mobile drawers
 * (e.g., navigation turn-by-turn steps list).
 */
export function useSwipeDownDismiss(
  surfaceRef: React.RefObject<HTMLElement | null>,
  onDismiss: () => void,
  thresholdPx = 64,
) {
  const startRef = useRef<{ pointerId: number; startY: number; startTime: number; moved: boolean } | null>(null);

  return {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, select")) return;
      startRef.current = { pointerId: e.pointerId, startY: e.clientY, startTime: performance.now(), moved: false };
    },
    onPointerMove(e: React.PointerEvent) {
      const s = startRef.current;
      if (!s || s.pointerId !== e.pointerId) return;
      const dy = Math.max(0, e.clientY - s.startY);
      if (!s.moved && dy >= 6) {
        s.moved = true;
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      if (!s.moved) return;
      if (surfaceRef.current) {
        surfaceRef.current.style.transform = dy > 0 ? `translate3d(0, ${dy}px, 0)` : "";
      }
    },
    onPointerUp(e: React.PointerEvent) {
      const s = startRef.current;
      if (!s || s.pointerId !== e.pointerId) return;
      startRef.current = null;
      try {
        const el = e.currentTarget as HTMLElement;
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const dy = Math.max(0, e.clientY - s.startY);
      const dt = Math.max(1, performance.now() - s.startTime);
      if (surfaceRef.current) surfaceRef.current.style.transform = "";
      if (s.moved && (dy >= thresholdPx || dy / dt >= 0.45)) {
        onDismiss();
      }
    },
    onPointerCancel(e: React.PointerEvent) {
      const s = startRef.current;
      if (!s || s.pointerId !== e.pointerId) return;
      startRef.current = null;
      try {
        const el = e.currentTarget as HTMLElement;
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (surfaceRef.current) surfaceRef.current.style.transform = "";
    },
  };
}
