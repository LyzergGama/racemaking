import { describe, expect, it } from "vitest";
import { clockOffsetMs, countdownState, estimateServerNowMs, formatClock, parseInstant, parseSchedule, splitRemaining } from "./countdown";

const START = "2026-12-20T01:00:00Z";
const END = "2026-12-20T04:00:00Z";
const t = (iso: string) => Date.parse(iso);

describe("parseInstant", () => {
  it("reads database timestamps, with or without an offset", () => {
    expect(parseInstant("2026-12-20T01:00:00Z")).toBe(t(START));
    expect(parseInstant("2026-12-20T08:00:00+07:00")).toBe(t(START));
    expect(parseInstant("2026-12-20T01:00:00.123456+00:00")).toBe(t("2026-12-20T01:00:00.123Z"));
  });
  it.each([["1"], [""], ["soon"], ["2026-13-45T00:00:00Z"], [null], [undefined], [12345], [{}]])("rejects %s", (v) => expect(parseInstant(v)).toBeNull());
});

describe("parseSchedule", () => {
  it("is valid only when both instants parse and start < end", () => {
    expect(parseSchedule(START, END)).toEqual({ startsMs: t(START), endsMs: t(END) });
    expect(parseSchedule(END, START)).toBeNull();
    expect(parseSchedule(START, START)).toBeNull();
    expect(parseSchedule("nope", END)).toBeNull();
    expect(parseSchedule(START, null)).toBeNull();
  });
});

describe("countdownState", () => {
  it("counts down to the scheduled start", () => {
    expect(countdownState(START, END, t(START) - 90_000)).toEqual({ kind: "upcoming", remainingSeconds: 90 });
  });
  it("rounds up so it never shows zero before the start", () => {
    expect(countdownState(START, END, t(START) - 1)).toEqual({ kind: "upcoming", remainingSeconds: 1 });
    expect(countdownState(START, END, t(START) - 1001)).toEqual({ kind: "upcoming", remainingSeconds: 2 });
  });
  it("flips to started exactly at the start and to ended exactly at the end", () => {
    expect(countdownState(START, END, t(START))).toEqual({ kind: "started" });
    expect(countdownState(START, END, t(END) - 1)).toEqual({ kind: "started" });
    expect(countdownState(START, END, t(END))).toEqual({ kind: "ended" });
  });
  it("is hidden for an invalid schedule, whatever the time", () => {
    for (const now of [t(START) - 1000, t(START), t(END) + 1000]) {
      expect(countdownState(END, START, now)).toEqual({ kind: "hidden" });
      expect(countdownState("bad", END, now)).toEqual({ kind: "hidden" });
      expect(countdownState(START, START, now)).toEqual({ kind: "hidden" });
    }
  });
  it("is hidden for a clock that is not a number", () => {
    expect(countdownState(START, END, Number.NaN)).toEqual({ kind: "hidden" });
  });
});

describe("splitRemaining and formatClock", () => {
  it("splits seconds into days, hours, minutes and seconds", () => {
    expect(splitRemaining(86400 + 3600 + 60 + 1)).toEqual({ days: 1, hours: 1, minutes: 1, seconds: 1 });
    expect(splitRemaining(59)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 59 });
  });
  it("never goes negative", () => expect(splitRemaining(-5)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 }));
  it("pads the clock part", () => expect(formatClock({ days: 9, hours: 3, minutes: 4, seconds: 5 })).toBe("03:04:05"));
});

describe("clock skew", () => {
  const serverNow = t("2026-12-20T00:00:00Z"); // one hour before the start
  it.each([["two hours behind", -2 * 3600_000], ["two hours ahead", 2 * 3600_000], ["exact", 0]])("a client clock that is %s does not move the countdown", (_n, skew) => {
    const clientAtLoad = serverNow + skew;
    const offset = clockOffsetMs(serverNow, clientAtLoad);
    // 30 s later on the client's own (wrong) clock:
    const estimated = estimateServerNowMs(offset, clientAtLoad + 30_000);
    expect(estimated).toBe(serverNow + 30_000);
    expect(countdownState(START, END, estimated)).toEqual({ kind: "upcoming", remainingSeconds: 3600 - 30 });
  });
  it("trusting the raw client clock would have been wrong (the reason for the offset)", () => {
    const clientBehind = serverNow - 2 * 3600_000;
    expect(countdownState(START, END, clientBehind)).toEqual({ kind: "upcoming", remainingSeconds: 3 * 3600 });
  });
});
