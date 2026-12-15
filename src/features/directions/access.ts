import type { SessionStatus } from "@/features/sessions/lifecycle";
import { parseInstant } from "./countdown";

/**
 * What the app chooses to SHOW. It never grants access: the private point and route arrive only from the existing RPCs
 * (get_my_session / get_route for the organizer, get_joined_session / get_joined_session_route for an active participant), which decide authorization
 * from the live rows. A person without access receives nothing to show, whatever these functions say.
 */

/** Organizer and participant alike: directions are offered only in these statuses (the participant RPCs already refuse every other status). */
export const DIRECTIONS_STATUSES: readonly SessionStatus[] = ["open", "full", "in_progress"];
/** The countdown points at a start that has not happened yet, so it applies before the session runs. */
export const COUNTDOWN_STATUSES: readonly SessionStatus[] = ["published", "open", "full"];

export const countdownApplies = (status: SessionStatus) => COUNTDOWN_STATUSES.includes(status);

/**
 * True once the scheduled end has been reached. An unreadable `ends_at` cannot be compared, so it is not "ended": a bad schedule hides the countdown only
 * (the database also refuses private data outside open/full/in_progress, and ends_at is a non-null timestamp there).
 */
export function hasEnded(endsAt: unknown, nowMs: number): boolean {
  const ends = parseInstant(endsAt);
  return ends !== null && Number.isFinite(nowMs) && nowMs >= ends;
}

/** Directions and the private route are shown only in a live status and only before ends_at. */
export const directionsVisible = (status: SessionStatus, endsAt: unknown, nowMs: number): boolean =>
  DIRECTIONS_STATUSES.includes(status) && !hasEnded(endsAt, nowMs);
