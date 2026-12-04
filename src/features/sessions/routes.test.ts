import { describe, expect, it } from "vitest";
import { COMPETE_CATEGORIES, RIDE_CATEGORIES, canEditRoute, publishBlockedByRoute, routePolicy, STATUSES } from "./lifecycle";
import { splitRoutes } from "./routeLink";

describe("route policy per category (mirrors the database rules)", () => {
  it("convoy requires a route, community event is optional, every other category prohibits one", () => {
    expect(routePolicy("convoy")).toBe("required");
    expect(routePolicy("community_event")).toBe("optional");
    for (const c of [...COMPETE_CATEGORIES, "meet_up" as const]) expect(routePolicy(c)).toBe("prohibited");
    expect([...RIDE_CATEGORIES, ...COMPETE_CATEGORIES].filter((c) => routePolicy(c) !== "prohibited").sort()).toEqual(["community_event", "convoy"]);
  });
  it("only a convoy without a route is blocked from publishing", () => {
    expect(publishBlockedByRoute("convoy", false)).toBe(true);
    expect(publishBlockedByRoute("convoy", true)).toBe(false);
    expect(publishBlockedByRoute("community_event", false)).toBe(false);
    expect(publishBlockedByRoute("meet_up", false)).toBe(false);
  });
  it("route editing is offered only for route-capable categories in draft/published/open/full", () => {
    for (const s of STATUSES) {
      const live = ["draft", "published", "open", "full"].includes(s);
      expect(canEditRoute("convoy", s)).toBe(live);
      expect(canEditRoute("community_event", s)).toBe(live);
      expect(canEditRoute("meet_up", s)).toBe(false);
      expect(canEditRoute("track_day", s)).toBe(false);
    }
  });
});

describe("splitRoutes", () => {
  const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
  it("returns this session's route and the free routes, never routes linked elsewhere", () => {
    const r = splitRoutes([
      { id: "r1", title: "Mine", session_id: S }, { id: "r2", title: "Free", session_id: null },
      { id: "r3", title: "Other session", session_id: "someone-else" }, { id: "r4", title: "Free 2", session_id: null },
    ], S);
    expect(r.linked).toEqual({ id: "r1", title: "Mine" });
    expect(r.available.map((x) => x.id)).toEqual(["r2", "r4"]);
  });
  it("has no linked route when none points at the session", () => {
    expect(splitRoutes([{ id: "r2", title: "Free", session_id: null }], S).linked).toBeNull();
    expect(splitRoutes([], S)).toEqual({ linked: null, available: [] });
  });
});
