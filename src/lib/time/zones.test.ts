import { describe, expect, it } from "vitest";
import { formatInZone, isZoneCode, localToUtc, utcToLocalInput } from "./zones";

describe("localToUtc", () => {
  it("reads wall-clock time in each zone, never as UTC", () => {
    expect(localToUtc("2026-12-12", "08:00", "WIB")?.toISOString()).toBe("2026-12-12T01:00:00.000Z"); // UTC+7
    expect(localToUtc("2026-12-12", "08:00", "WITA")?.toISOString()).toBe("2026-12-12T00:00:00.000Z"); // UTC+8
    expect(localToUtc("2026-12-12", "08:00", "WIT")?.toISOString()).toBe("2026-12-11T23:00:00.000Z"); // UTC+9, previous UTC day
  });
  it("crosses the date line correctly around midnight", () => {
    expect(localToUtc("2026-01-01", "00:30", "WIB")?.toISOString()).toBe("2025-12-31T17:30:00.000Z");
    expect(localToUtc("2026-12-31", "23:59", "WIT")?.toISOString()).toBe("2026-12-31T14:59:00.000Z");
  });
  it("is the same instant for equivalent wall times in different zones", () => {
    expect(localToUtc("2026-12-12", "09:00", "WITA")?.getTime()).toBe(localToUtc("2026-12-12", "08:00", "WIB")?.getTime());
  });
  it("rejects impossible or malformed input", () => {
    for (const [d, t] of [["2026-02-30", "10:00"], ["2026-13-01", "10:00"], ["2026-12-12", "24:00"], ["2026-12-12", "9:00"], ["12/12/2026", "10:00"], ["", ""]]) {
      expect(localToUtc(d, t, "WIB")).toBeNull();
    }
  });
  it("accepts a leap day only in a leap year", () => {
    expect(localToUtc("2028-02-29", "10:00", "WIB")).not.toBeNull();
    expect(localToUtc("2027-02-29", "10:00", "WIB")).toBeNull();
  });
});
describe("utcToLocalInput / formatInZone", () => {
  it("round-trips through every zone", () => {
    for (const z of ["WIB", "WITA", "WIT"] as const) {
      const d = localToUtc("2026-07-04", "17:45", z)!;
      expect(utcToLocalInput(d.toISOString(), z)).toEqual({ date: "2026-07-04", time: "17:45" });
    }
  });
  it("renders the same instant on three different wall clocks", () => {
    const iso = "2026-12-12T01:00:00.000Z";
    expect(utcToLocalInput(iso, "WIB").time).toBe("08:00");
    expect(utcToLocalInput(iso, "WITA").time).toBe("09:00");
    expect(utcToLocalInput(iso, "WIT").time).toBe("10:00");
  });
  it("always prints the zone code", () => {
    expect(formatInZone("2026-12-12T01:00:00.000Z", "WIT")).toMatch(/ WIT$/);
    expect(formatInZone("2026-12-12T01:00:00.000Z", "WIB")).toMatch(/08[.:]00 WIB$/);
  });
  it("knows its zone codes", () => { expect(isZoneCode("WIB")).toBe(true); expect(isZoneCode("UTC")).toBe(false); expect(isZoneCode(undefined)).toBe(false); });
});
