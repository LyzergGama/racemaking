import { describe, expect, it } from "vitest";
import { STATUSES, canCancel, canDelete, canPublish, editScope, filterOf, groupOf, isTerminal } from "./lifecycle";

describe("lifecycle permissions (mirror of the M1 trigger and grants)", () => {
  it("draft: publish, full edit, cancel, delete", () => {
    expect([canPublish("draft"), editScope("draft"), canCancel("draft"), canDelete("draft")]).toEqual([true, "full", true, true]);
  });
  it("published and other non-terminal states: wording only, cancel, never publish or delete", () => {
    for (const s of ["published", "open", "full", "in_progress"] as const) {
      expect([canPublish(s), editScope(s), canCancel(s), canDelete(s)]).toEqual([false, "wording", true, false]);
    }
  });
  it("completed, cancelled and expired are fully read-only", () => {
    for (const s of ["completed", "cancelled", "expired"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect([canPublish(s), editScope(s), canCancel(s), canDelete(s)]).toEqual([false, "none", false, false]);
    }
  });
  it("every status belongs to exactly one dashboard filter", () => {
    for (const s of STATUSES) expect(["draft", "live", "running", "past"]).toContain(filterOf(s));
  });
  it("derives RIDE / COMPETE like session_group()", () => {
    expect(["meet_up", "convoy", "community_event"].map((c) => groupOf(c as never))).toEqual(["ride", "ride", "ride"]);
    expect(["track_session", "drag_event", "track_day"].map((c) => groupOf(c as never))).toEqual(["compete", "compete", "compete"]);
  });
});
