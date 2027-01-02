import type { SessionCategory, SessionKind } from "@/features/sessions/lifecycle";

export type ReminderStopReason =
  | "navigated"
  | "google_maps"
  | "dismissed"
  | "ended"
  | "left"
  | "max_prompts";

export type DepartureReminderEntry = {
  sessionId: string;
  title: string;
  sessionKind: SessionKind | null;
  category: SessionCategory;
  startsAt: string;
  endsAt: string;
  googleMapsUrl: string | null;
  acceptedAtMs: number;
  lastPromptedAtMs: number | null;
  promptCount: number;
  snoozedUntilMs: number | null;
  stoppedReason: ReminderStopReason | null;
};

/** Contextual window before session start during which departure prompts are relevant (2 hours). */
export const DEPARTURE_WINDOW_BEFORE_START_MS = 2 * 60 * 60_000;
/** Cooldown after the rider snoozes a departure reminder ("Later") to prevent notification spam (20 minutes). */
export const REMINDER_COOLDOWN_MS = 20 * 60_000;
/** Maximum total reminder prompts shown per session before automatically quieting down. */
export const MAX_REMINDER_PROMPTS = 3;

const STORAGE_KEY = "racemaking:phase9:departure_reminders:v1";

/** True when now is within 2 hours before start OR during the active session (strictly before ends_at). */
export function isWithinDepartureWindow(
  startsAtIso: string,
  endsAtIso: string,
  nowMs: number,
): boolean {
  const startsMs = Date.parse(startsAtIso);
  const endsMs = Date.parse(endsAtIso);
  if (!Number.isFinite(startsMs) || !Number.isFinite(endsMs)) return false;
  if (nowMs >= endsMs) return false;
  return nowMs >= startsMs - DEPARTURE_WINDOW_BEFORE_START_MS;
}

/** Creates a fresh reminder record when a rider selects "Later" on the Accepted screen. */
export function createLaterReminder(
  input: {
    sessionId: string;
    title: string;
    sessionKind: SessionKind | null;
    category: SessionCategory;
    startsAt: string;
    endsAt: string;
    googleMapsUrl: string | null;
  },
  nowMs: number,
): DepartureReminderEntry {
  return {
    ...input,
    acceptedAtMs: nowMs,
    lastPromptedAtMs: null,
    promptCount: 0,
    snoozedUntilMs: null,
    stoppedReason: null,
  };
}

/**
 * Snoozes an active reminder with the anti-spam cooldown.
 * After MAX_REMINDER_PROMPTS snoozes, permanently stops further prompts for that session.
 */
export function snoozeReminder(
  entry: DepartureReminderEntry,
  nowMs: number,
): DepartureReminderEntry {
  const nextCount = entry.promptCount + 1;
  if (nextCount >= MAX_REMINDER_PROMPTS) {
    return {
      ...entry,
      lastPromptedAtMs: nowMs,
      promptCount: nextCount,
      snoozedUntilMs: null,
      stoppedReason: "max_prompts",
    };
  }
  return {
    ...entry,
    lastPromptedAtMs: nowMs,
    promptCount: nextCount,
    snoozedUntilMs: nowMs + REMINDER_COOLDOWN_MS,
  };
}

/** Permanently stops a reminder (navigation started, Google Maps opened, dismissed, left, or ended). */
export function stopReminder(
  entry: DepartureReminderEntry,
  reason: ReminderStopReason,
): DepartureReminderEntry {
  return {
    ...entry,
    snoozedUntilMs: null,
    stoppedReason: reason,
  };
}

/**
 * Determines whether a stored departure reminder should be surfaced right now.
 * Guarantees:
 * - Never prompts if stopped (navigated, dismissed, left, ended, max prompts).
 * - Never prompts while user is already on `/navigate` for this session.
 * - Never prompts after `ends_at`.
 * - Only prompts inside the 2-hour pre-start / live window.
 * - Respects cooldown (`snoozedUntilMs`).
 */
export function shouldShowDepartureReminder(
  entry: DepartureReminderEntry,
  nowMs: number,
  currentPathname?: string | null,
  currentSearchSessionId?: string | null,
): boolean {
  if (entry.stoppedReason !== null) return false;
  if (entry.promptCount >= MAX_REMINDER_PROMPTS) return false;
  if (currentPathname === "/navigate" && currentSearchSessionId === entry.sessionId) {
    return false;
  }
  if (!isWithinDepartureWindow(entry.startsAt, entry.endsAt, nowMs)) {
    return false;
  }
  if (entry.snoozedUntilMs !== null && nowMs < entry.snoozedUntilMs) {
    return false;
  }
  return true;
}

/**
 * Picks the highest-priority eligible reminder (soonest upcoming start time) and
 * marks expired or non-member reminders as stopped.
 */
export function reconcileReminders(
  entries: DepartureReminderEntry[],
  nowMs: number,
  activeMemberSessionIds?: ReadonlySet<string> | null,
): DepartureReminderEntry[] {
  return entries.map((entry) => {
    if (entry.stoppedReason !== null) return entry;
    const endsMs = Date.parse(entry.endsAt);
    if (!Number.isFinite(endsMs) || nowMs >= endsMs) {
      return stopReminder(entry, "ended");
    }
    if (activeMemberSessionIds && !activeMemberSessionIds.has(entry.sessionId)) {
      return stopReminder(entry, "left");
    }
    return entry;
  });
}

export function pickNextActiveReminder(
  entries: DepartureReminderEntry[],
  nowMs: number,
  currentPathname?: string | null,
  currentSearchSessionId?: string | null,
): DepartureReminderEntry | null {
  const eligible = entries.filter((e) =>
    shouldShowDepartureReminder(e, nowMs, currentPathname, currentSearchSessionId),
  );
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return eligible[0];
}

/** Safe client-only reader (never throws in SSR/private mode). */
export function loadStoredReminders(): DepartureReminderEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DepartureReminderEntry =>
        typeof item === "object" &&
        item !== null &&
        typeof item.sessionId === "string" &&
        typeof item.title === "string" &&
        typeof item.startsAt === "string" &&
        typeof item.endsAt === "string",
    );
  } catch {
    return [];
  }
}

/** Safe client-only writer; drops old ended entries (>24h past end) to keep storage clean. */
export function saveStoredReminders(entries: DepartureReminderEntry[], nowMs = Date.now()): void {
  if (typeof window === "undefined") return;
  try {
    const fresh = entries.filter((e) => {
      const endsMs = Date.parse(e.endsAt);
      return Number.isFinite(endsMs) && nowMs < endsMs + 24 * 60 * 60_000;
    });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // ignore storage quota/privacy failures
  }
}
