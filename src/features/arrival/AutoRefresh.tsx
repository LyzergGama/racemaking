"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-reads the page from the server on focus and periodically, so removals, extensions and arrivals show up. Never touches location. */
export function AutoRefresh({ everyMs = 20_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    const id = setInterval(refresh, everyMs);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(id); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [router, everyMs]);
  return null;
}
