import { describe, expect, it } from "vitest";
import {
  createLaterReminder,
  DEPARTURE_WINDOW_BEFORE_START_MS,
  isWithinDepartureWindow,
  MAX_REMINDER_PROMPTS,
  pickNextActiveReminder,
  reconcileReminders,
  REMINDER_COOLDOWN_MS,
  shouldShowDepartureReminder,
  snoozeReminder,
  stopReminder,
} from "./reminders";

const NOW = Date.parse("2027-01-10T08:00:00.000Z");

function makeEntry(overrides?: Partial<Parameters<typeof createLaterReminder>[0]>) {
  return createLaterReminder(
    {
      sessionId: "00000001-0000-4000-8000-000000000001",
      title: "Morning Sunmori Lembang",
      sessionKind: "group_ride",
      category: "convoy",
      startsAt: new Date(NOW + 45 * 60_000).toISOString(), // 45 min from NOW
      endsAt: new Date(NOW + 4 * 3600_000).toISOString(),
      googleMapsUrl: "https://www.google.com/maps/dir/?api=1&destination=-6.8,107.6&travelmode=driving",
      ...overrides,
    },
    NOW,
  );
}

describe("Smart Departure Reminders", () => {
  it("stays quiet more than 2 hours before start and activates inside the 2-hour window", () => {
    const farStarts = new Date(NOW + DEPARTURE_WINDOW_BEFORE_START_MS + 10 * 60_000).toISOString();
    const farEnds = new Date(NOW + 6 * 3600_000).toISOString();
    const entry = makeEntry({ startsAt: farStarts, endsAt: farEnds });

    expect(isWithinDepartureWindow(farStarts, farEnds, NOW)).toBe(false);
    expect(shouldShowDepartureReminder(entry, NOW, "/map", null)).toBe(false);

    // Move clock into 2-hour window
    const withinWindow = NOW + 15 * 60_000;
    expect(shouldShowDepartureReminder(entry, withinWindow, "/map", null)).toBe(true);
  });

  it("respects the 20-minute cooldown after snooze and caps total prompts to prevent spam", () => {
    let entry = makeEntry();
    expect(shouldShowDepartureReminder(entry, NOW, "/sessions", null)).toBe(true);

    // Snooze #1
    entry = snoozeReminder(entry, NOW);
    expect(entry.promptCount).toBe(1);
    expect(shouldShowDepartureReminder(entry, NOW + REMINDER_COOLDOWN_MS - 1, "/sessions", null)).toBe(false);
    expect(shouldShowDepartureReminder(entry, NOW + REMINDER_COOLDOWN_MS, "/sessions", null)).toBe(true);

    // Snooze #2 -> #3 hits MAX_REMINDER_PROMPTS and permanently stops
    let t = NOW + REMINDER_COOLDOWN_MS;
    for (let i = 1; i < MAX_REMINDER_PROMPTS; i++) {
      entry = snoozeReminder(entry, t);
      t += REMINDER_COOLDOWN_MS;
    }
    expect(entry.stoppedReason).toBe("max_prompts");
    expect(shouldShowDepartureReminder(entry, t + 1000, "/sessions", null)).toBe(false);
  });

  it("hides immediately while on /navigate?session=<id> and stops permanently on navigation, dismissal, leave, or end", () => {
    const entry = makeEntry();
    expect(shouldShowDepartureReminder(entry, NOW, "/navigate", entry.sessionId)).toBe(false);
    expect(shouldShowDepartureReminder(entry, NOW, "/navigate", "other-session")).toBe(true);

    expect(shouldShowDepartureReminder(stopReminder(entry, "navigated"), NOW, "/map", null)).toBe(false);
    expect(shouldShowDepartureReminder(stopReminder(entry, "google_maps"), NOW, "/map", null)).toBe(false);
    expect(shouldShowDepartureReminder(stopReminder(entry, "dismissed"), NOW, "/map", null)).toBe(false);
    expect(shouldShowDepartureReminder(stopReminder(entry, "left"), NOW, "/map", null)).toBe(false);
  });

  it("reconcileReminders automatically stops reminders when user leaves/is removed or session ends", () => {
    const active = makeEntry({ sessionId: "s-active" });
    const left = makeEntry({ sessionId: "s-left" });
    const ended = makeEntry({
      sessionId: "s-ended",
      startsAt: new Date(NOW - 3 * 3600_000).toISOString(),
      endsAt: new Date(NOW - 1000).toISOString(),
    });

    const reconciled = reconcileReminders(
      [active, left, ended],
      NOW,
      new Set(["s-active", "s-ended"]),
    );

    expect(reconciled.find((r) => r.sessionId === "s-active")?.stoppedReason).toBeNull();
    expect(reconciled.find((r) => r.sessionId === "s-left")?.stoppedReason).toBe("left");
    expect(reconciled.find((r) => r.sessionId === "s-ended")?.stoppedReason).toBe("ended");

    const next = pickNextActiveReminder(reconciled, NOW, "/map", null);
    expect(next?.sessionId).toBe("s-active");
  });
});
