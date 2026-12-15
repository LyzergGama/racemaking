"use client";
import { hasEnded } from "./access";
import { useServerClock } from "./useServerClock";

/** Renders its (server-rendered) children only until ends_at, judged by the server-based clock, so a tab left open drops private content on time. */
export function ExpiryGate({ endsAt, serverNow, children }: { endsAt: string; serverNow: number; children: React.ReactNode }) {
  const now = useServerClock(serverNow);
  return hasEnded(endsAt, now) ? null : <>{children}</>;
}
