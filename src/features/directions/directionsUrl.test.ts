import { describe, expect, it } from "vitest";
import { googleDirectionsUrl, racemakingNavigateHref, resolveDestination } from "./directionsUrl";

describe("googleDirectionsUrl", () => {
  it("builds a documented Google Maps directions link with only a destination", () => {
    const url = googleDirectionsUrl({ lat: -6.5, lng: 106.85 });
    expect(url).toBe("https://www.google.com/maps/dir/?api=1&destination=-6.5%2C106.85&travelmode=driving");
    const u = new URL(url!);
    expect(u.origin).toBe("https://www.google.com");
    expect(u.searchParams.get("destination")).toBe("-6.5,106.85");
    expect([...u.searchParams.keys()].sort()).toEqual(["api", "destination", "travelmode"]);
  });
  it("sends no origin, so the app never supplies or reads a start position", () => {
    const u = new URL(googleDirectionsUrl({ lat: -6.5, lng: 106.85 })!);
    expect(u.searchParams.has("origin")).toBe(false);
    expect(u.searchParams.has("waypoints")).toBe(false);
  });
  it("rounds to six decimals", () => {
    expect(new URL(googleDirectionsUrl({ lat: -6.123456789, lng: 106.987654321 })!).searchParams.get("destination")).toBe("-6.123457,106.987654");
  });
  it.each([
    ["NaN latitude", { lat: Number.NaN, lng: 106 }], ["infinite longitude", { lat: -6, lng: Infinity }], ["latitude out of range", { lat: 91, lng: 106 }],
    ["longitude out of range", { lat: -6, lng: -181 }], ["null", null], ["undefined", undefined],
  ])("returns null for %s", (_n, p) => expect(googleDirectionsUrl(p as never)).toBeNull());
});

describe("racemakingNavigateHref", () => {
  it("builds a coordinate-free /navigate?session=<uuid> URL", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const href = racemakingNavigateHref(id);
    expect(href).toBe(`/navigate?session=${id}`);
    const u = new URL(href!, "https://racemaking.example");
    expect([...u.searchParams.keys()]).toEqual(["session"]);
    expect(u.searchParams.has("lat")).toBe(false);
    expect(u.searchParams.has("lng")).toBe(false);
  });
  it.each([["empty", ""], ["non-uuid", "not-a-uuid"], ["coords attempt", "-6.5,106.85"], ["null", null], ["undefined", undefined]])(
    "returns null for invalid session id (%s)",
    (_label, bad) => expect(racemakingNavigateHref(bad)).toBeNull(),
  );
});

describe("resolveDestination", () => {
  const meeting = { lat: -6.5, lng: 106.85 }, venue = { lat: -6.6, lng: 106.9 };
  it("prefers the private meeting point", () => expect(resolveDestination(meeting, venue)).toEqual({ point: meeting, source: "meeting_point" }));
  it("falls back to the approved venue point for a venue-only session", () => expect(resolveDestination(null, venue)).toEqual({ point: venue, source: "venue" }));
  it("falls back when the meeting point is not a real coordinate", () => expect(resolveDestination({ lat: 999, lng: 0 }, venue)).toEqual({ point: venue, source: "venue" }));
  it("is null without any usable point", () => {
    expect(resolveDestination(null, null)).toBeNull();
    expect(resolveDestination(undefined, { lat: Number.NaN, lng: 1 })).toBeNull();
  });
});
