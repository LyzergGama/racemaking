import { describe, expect, it } from "vitest";
import { parseLinkInput, parseReason, parseReference, parseVenueInput, LIMITS } from "./schema";

const ok = (r: ReturnType<typeof parseVenueInput>) => { if (!r.ok) throw new Error(`expected ok, got ${r.error}`); return r.data; };

describe("parseVenueInput", () => {
  it("accepts a name alone: every other field stays null or empty (nothing is invented)", () => {
    expect(ok(parseVenueInput({ name: "  Mandalika " }))).toEqual({
      name: "Mandalika", alternative_names: [], description: null, venue_type: null, country: null, province: null, city: null, address: null,
      reference_lat: null, reference_lng: null, disciplines: [],
    });
  });
  it("normalises text, country, names and disciplines", () => {
    const d = ok(parseVenueInput({ name: "A   B", altNames: "x\r\n y \n\nx", country: "id", disciplines: "karting,drag_racing,karting", venueType: "circuit", lat: "-6,5", lng: "106.9" }));
    expect(d).toMatchObject({ name: "A B", alternative_names: ["x", "y"], country: "ID", disciplines: ["karting", "drag_racing"], venue_type: "circuit", reference_lat: -6.5, reference_lng: 106.9 });
  });
  it.each([
    [{ name: "" }, "admin.venues.err.name", "name"],
    [{ name: "x".repeat(LIMITS.name + 1) }, "admin.venues.err.name", "name"],
    [{ name: "A", altNames: Array(11).fill("n").map((s, i) => s + i).join("\n") }, "admin.venues.err.altNames", "altNames"],
    [{ name: "A", description: "x".repeat(LIMITS.description + 1) }, "admin.venues.err.description", "description"],
    [{ name: "A", venueType: "spaceport" }, "admin.venues.err.venueType", "venueType"],
    [{ name: "A", country: "IDN" }, "admin.venues.err.country", "country"],
    [{ name: "A", disciplines: "flying" }, "admin.venues.err.discipline", "disciplines"],
    [{ name: "A", lat: "-6.5" }, "admin.venues.err.coordPair", "lng"],
    [{ name: "A", lng: "106" }, "admin.venues.err.coordPair", "lat"],
    [{ name: "A", lat: "95", lng: "106" }, "admin.venues.err.coord", "lat"],
    [{ name: "A", lat: "5", lng: "181" }, "admin.venues.err.coord", "lng"],
    [{ name: "A", lat: "abc", lng: "106" }, "admin.venues.err.coord", "lat"],
  ])("rejects %j", (raw, error, field) => { expect(parseVenueInput(raw)).toEqual({ ok: false, error, field }); });
});

describe("parseReference", () => {
  it("blank pair is null, not zero", () => { expect(parseReference("", "  ")).toEqual({ ok: true, data: null }); });
  it("rounds to 6 decimals", () => { expect(parseReference("-6.12345678", "106.98765432")).toEqual({ ok: true, data: { lat: -6.123457, lng: 106.987654 } }); });
});

describe("parseLinkInput", () => {
  it("accepts http and https", () => {
    expect(parseLinkInput({ kind: "official", url: " https://example.org/a ", label: " Site ", note: "" })).toEqual({ ok: true, data: { kind: "official", url: "https://example.org/a", label: "Site", note: null } });
    expect(parseLinkInput({ kind: "verification_source", url: "http://example.org" }).ok).toBe(true);
  });
  it.each(["javascript:alert(1)", "ftp://x.org", "example.org", "https://a b.org", "", "data:text/html,x"])("rejects url %j", (url) => {
    expect(parseLinkInput({ kind: "official", url })).toEqual({ ok: false, error: "admin.venues.err.url", field: "url" });
  });
  it("rejects an unknown kind", () => { expect(parseLinkInput({ kind: "sponsor", url: "https://a.org" })).toEqual({ ok: false, error: "admin.venues.err.linkKind", field: "kind" }); });
});

describe("parseReason", () => {
  it("blank becomes null and long text fails", () => {
    expect(parseReason("  ")).toEqual({ ok: true, data: null });
    expect(parseReason(" why ")).toEqual({ ok: true, data: "why" });
    expect(parseReason("x".repeat(501)).ok).toBe(false);
  });
});
