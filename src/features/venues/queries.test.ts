import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
import { filterVenues, toListItem, type VenueListItem } from "./queries";

const v = (o: Partial<VenueListItem> & { name: string }): VenueListItem => ({
  id: o.name, slug: o.name.toLowerCase(), alternative_names: [], venue_type: null, province: null, city: null, disciplines: [], lifecycle_status: "draft", verification_status: "unverified", updated_at: "2026-12-06T00:00:00Z", ...o,
});
const rows = [
  v({ name: "Mandalika", province: "Nusa Tenggara Barat", city: "Lombok Tengah", disciplines: ["road_racing"], lifecycle_status: "approved", verification_status: "verified" }),
  v({ name: "Sentul Karting", alternative_names: ["Sentul Kart"], province: "Jawa Barat", disciplines: ["karting"] }),
  v({ name: "Sentul Drag", province: "Jawa Barat", disciplines: ["drag_racing"], lifecycle_status: "under_review", verification_status: "partially_verified" }),
  v({ name: "Cibatu" }),
];
describe("filterVenues", () => {
  it("returns everything when no filter is set", () => { expect(filterVenues(rows, {})).toHaveLength(4); });
  it("search matches name, alternative names, city and province, ignoring case and accents", () => {
    expect(filterVenues(rows, { q: "SENTUL" }).map((r) => r.name)).toEqual(["Sentul Karting", "Sentul Drag"]);
    expect(filterVenues(rows, { q: "kart" }).map((r) => r.name)).toEqual(["Sentul Karting"]);
    expect(filterVenues(rows, { q: "lombok" }).map((r) => r.name)).toEqual(["Mandalika"]);
    expect(filterVenues(rows, { q: "jáwa" }).map((r) => r.name)).toEqual(["Sentul Karting", "Sentul Drag"]);
  });
  it("filters combine with AND", () => {
    expect(filterVenues(rows, { province: "Jawa Barat", lifecycle: "under_review" }).map((r) => r.name)).toEqual(["Sentul Drag"]);
    expect(filterVenues(rows, { verification: "verified", discipline: "karting" })).toEqual([]);
    expect(filterVenues(rows, { discipline: "drag_racing" }).map((r) => r.name)).toEqual(["Sentul Drag"]);
  });
  it("keeps the unknown (null) venues findable by name and by lifecycle filter", () => {
    expect(filterVenues(rows, { q: "cibatu", lifecycle: "draft" }).map((r) => r.name)).toEqual(["Cibatu"]);
  });
});
describe("toListItem", () => {
  it("drops rows with an unknown status instead of guessing", () => {
    expect(toListItem({ id: "1", slug: "a", name: "A", lifecycle_status: "weird", verification_status: "unverified", updated_at: "x" })).toBeNull();
    expect(toListItem({ id: "1", slug: "a", name: "A", lifecycle_status: "draft", verification_status: "nope", updated_at: "x" })).toBeNull();
  });
  it("keeps unknown fields null and filters bad array members", () => {
    expect(toListItem({ id: "1", slug: "a", name: "A", lifecycle_status: "draft", verification_status: "unverified", updated_at: "x", province: null, disciplines: ["karting", "flying"], alternative_names: ["x", 3] }))
      .toMatchObject({ province: null, city: null, venue_type: null, disciplines: ["karting"], alternative_names: ["x"] });
  });
});
