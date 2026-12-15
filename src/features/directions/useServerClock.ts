"use client";
import { useEffect, useRef, useState } from "react";
import { clockOffsetMs, estimateServerNowMs } from "./countdown";

/**
 * Current server time in ms, ticking once per second.
 *
 * Hydration: the first render returns `serverNowMs` exactly as the server rendered it, so server and client markup match. The browser's own clock is
 * read only inside an effect, never during render.
 * Skew: after mount the offset between the server's time and this browser's clock is measured once; every later value is `clientNow + offset`, so a
 * wrong device clock does not change what the countdown shows. A new `serverNowMs` (after a refresh) re-measures the offset.
 * Background tabs throttle timers, so the value is also refreshed when the tab becomes visible or focused again.
 */
export function useServerClock(serverNowMs: number, tickMs = 1000): number {
  const [now, setNow] = useState(serverNowMs);
  const offset = useRef(0);
  useEffect(() => {
    offset.current = clockOffsetMs(serverNowMs, Date.now());
    const update = () => setNow(estimateServerNowMs(offset.current, Date.now()));
    const first = setTimeout(update, 0);
    const id = setInterval(update, tickMs);
    const onVisible = () => { if (document.visibilityState === "visible") update(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", update);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", update);
    };
  }, [serverNowMs, tickMs]);
  return now;
}
