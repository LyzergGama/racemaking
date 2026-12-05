import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DISCIPLINES, LIFECYCLES, LINK_KINDS, TRANSITIONS, VENUE_TYPES, VERIFICATIONS, canApprove, isEditable, nextStatuses, reasonRequired } from "./model";

const sql = readFileSync(resolve(__dirname, "../../../supabase/migrations/20261206000001_venue_catalogue.sql"), "utf8");
const enumOf = (name: string) => {
  const m = sql.match(new RegExp(`create type public\\.${name} as enum \\(([^)]*)\\)`));
  return m ? [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) : [];
};

describe("TypeScript mirrors the migration", () => {
  it.each([["venue_lifecycle", LIFECYCLES], ["venue_verification_level", VERIFICATIONS], ["venue_type", VENUE_TYPES], ["motorsport_discipline", DISCIPLINES], ["venue_link_kind", LINK_KINDS]] as const)("enum %s", (name, ts) => {
    expect(enumOf(name)).toEqual([...ts]);
  });
  it("transition table equals venue_transition_allowed()", () => {
    const body = sql.match(/create function public\.venue_transition_allowed[\s\S]*?\$\$;/)?.[0] ?? "";
    const pairs = [...body.matchAll(/\('([a-z_]+)', '([a-z_]+)'\)/g)].map((m) => `${m[1]}>${m[2]}`).sort();
    const ts = Object.entries(TRANSITIONS).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`)).sort();
    expect(pairs.length).toBeGreaterThan(0);
    expect(ts).toEqual(pairs);
  });
});

describe("lifecycle rules", () => {
  it("archived is terminal and frozen; every other state can still move or be edited", () => {
    expect(nextStatuses("archived")).toEqual([]);
    expect(isEditable("archived")).toBe(false);
    for (const s of LIFECYCLES.filter((x) => x !== "archived")) { expect(isEditable(s)).toBe(true); expect(nextStatuses(s)).toContain("archived"); }
  });
  it("only a venue under review can be approved or rejected; a draft can never be approved directly", () => {
    expect(nextStatuses("under_review")).toEqual(expect.arrayContaining(["approved", "rejected"]));
    for (const s of LIFECYCLES.filter((x) => x !== "under_review")) expect(nextStatuses(s)).not.toContain("approved");
  });
  it("a suspended venue must go back through review, never straight to approved", () => {
    expect(nextStatuses("suspended")).toEqual(["under_review", "archived"]);
  });
  it("reject, suspend and archive need a reason", () => {
    expect(LIFECYCLES.filter(reasonRequired).sort()).toEqual(["archived", "rejected", "suspended"]);
  });
  it("approval needs VERIFIED", () => {
    expect(VERIFICATIONS.filter(canApprove)).toEqual(["verified"]);
  });
});
