/**
 * Pure countdown and clock maths (Phase 6 M3). Nothing here reads a clock: every function takes `nowMs`, so the caller decides which clock to trust
 * (the server's, via clockOffsetMs). The client wall clock is never compared with a schedule directly.
 */

const ISO_SHAPE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

/** Epoch ms for an ISO timestamp, or null. Date.parse alone accepts things like "1", so the shape is checked first. */
export function parseInstant(iso: unknown): number | null {
  if (typeof iso !== "string" || !ISO_SHAPE.test(iso)) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export type Schedule = { startsMs: number; endsMs: number };

/** A schedule is valid only when both instants parse and the start is strictly before the end. Anything else is "invalid": the countdown is hidden, nothing else changes. */
export function parseSchedule(startsAt: unknown, endsAt: unknown): Schedule | null {
  const startsMs = parseInstant(startsAt);
  const endsMs = parseInstant(endsAt);
  if (startsMs === null || endsMs === null || startsMs >= endsMs) return null;
  return { startsMs, endsMs };
}

export type CountdownState =
  | { kind: "hidden" } // invalid schedule
  | { kind: "upcoming"; remainingSeconds: number }
  | { kind: "started" } // the scheduled start has passed and the scheduled end has not; the app never starts a session by itself
  | { kind: "ended" };

export function countdownState(startsAt: unknown, endsAt: unknown, nowMs: number): CountdownState {
  const schedule = parseSchedule(startsAt, endsAt);
  if (!schedule || !Number.isFinite(nowMs)) return { kind: "hidden" };
  if (nowMs >= schedule.endsMs) return { kind: "ended" };
  if (nowMs >= schedule.startsMs) return { kind: "started" };
  // Rounded up, so the display reaches 0 exactly at the start and never shows 0 early.
  return { kind: "upcoming", remainingSeconds: Math.ceil((schedule.startsMs - nowMs) / 1000) };
}

export type Remaining = { days: number; hours: number; minutes: number; seconds: number };
export function splitRemaining(totalSeconds: number): Remaining {
  const s = Math.max(0, Math.floor(totalSeconds));
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}
const two = (n: number) => String(n).padStart(2, "0");
/** "03:04:05"; the day count is shown separately by the caller. */
export const formatClock = (r: Remaining) => `${two(r.hours)}:${two(r.minutes)}:${two(r.seconds)}`;

/**
 * Clock skew. The server sends its own time with the page. `offset = serverNow - clientNow` is measured once, when the page arrives, and the server
 * time is estimated as `clientNow + offset` afterwards. A client clock that is hours fast or slow therefore does not move the countdown.
 * Known limit: the offset also contains the delay between the server rendering the page and the browser running it.
 */
export const clockOffsetMs = (serverNowMs: number, clientNowMs: number) => serverNowMs - clientNowMs;
export const estimateServerNowMs = (offsetMs: number, clientNowMs: number) => clientNowMs + offsetMs;
