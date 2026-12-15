import { describe, expect, it } from "vitest";
import { STATUSES, type SessionStatus } from "@/features/sessions/lifecycle";
import { COUNTDOWN_STATUSES, countdownApplies, DIRECTIONS_STATUSES, directionsVisible, hasEnded } from "./access";
import { countdownState } from "./countdown";

const START = "2026-12-20T01:00:00Z";
const END = "2026-12-20T04:00:00Z";
const t = (iso: string) => Date.parse(iso);
const BEFORE = t(START) - 3600_000, DURING = t(START) + 60_000;

describe("directionsVisible: status gate (organizer and participant)", () => {
  it.each(STATUSES.map((s) => [s]))("%s", (s: SessionStatus) => {
    const expected = s === "open" || s === "full" || s === "in_progress";
    expect(directionsVisible(s, END, DURING)).toBe(expected);
    expect(directionsVisible(s, END, BEFORE)).toBe(expected);
  });
  it("exposes exactly open, full and in_progress", () => expect([...DIRECTIONS_STATUSES].sort()).toEqual(["full", "in_progress", "open"]));
});

describe("directionsVisible: ends_at", () => {
  it("is visible one millisecond before ends_at and hidden at ends_at", () => {
    expect(directionsVisible("in_progress", END, t(END) - 1)).toBe(true);
    expect(directionsVisible("in_progress", END, t(END))).toBe(false);
    expect(directionsVisible("in_progress", END, t(END) + 86400_000)).toBe(false);
  });
  it("hides every live status after ends_at, even though the database may still serve the data", () => {
    for (const s of DIRECTIONS_STATUSES) expect(directionsVisible(s, END, t(END) + 1)).toBe(false);
  });
});

describe("invalid schedule hides the countdown only", () => {
  it("start after end, end still in the future: no countdown, directions stay", () => {
    const badStart = "2026-12-20T05:00:00Z";
    expect(countdownState(badStart, END, DURING)).toEqual({ kind: "hidden" });
    expect(directionsVisible("open", END, DURING)).toBe(true);
  });
  it("an unreadable ends_at cannot expire anything: no countdown, directions stay (status gate still applies)", () => {
    expect(countdownState(START, "garbage", DURING)).toEqual({ kind: "hidden" });
    expect(hasEnded("garbage", DURING)).toBe(false);
    expect(directionsVisible("open", "garbage", DURING)).toBe(true);
    expect(directionsVisible("completed", "garbage", DURING)).toBe(false);
  });
  it("a readable ends_at in the past still hides directions even when the start is bogus", () => {
    expect(countdownState("garbage", END, t(END) + 1)).toEqual({ kind: "hidden" });
    expect(directionsVisible("open", END, t(END) + 1)).toBe(false);
  });
});

describe("countdownApplies", () => {
  it("is for statuses before the session runs", () => {
    expect([...COUNTDOWN_STATUSES].sort()).toEqual(["full", "open", "published"]);
    for (const s of STATUSES) expect(countdownApplies(s)).toBe(s === "published" || s === "open" || s === "full");
  });
});

describe("hasEnded", () => {
  it("refuses a clock that is not a number", () => expect(hasEnded(END, Number.NaN)).toBe(false));
});
