import { describe, expect, it } from "vitest";
import { STATUSES, canCancel, canComplete, canDelete, canPublish, editScope, filterOf, groupOf, isTerminal } from "./lifecycle";

describe("lifecycle permissions (mirror of the M1 trigger and grants)", () => {
  it("draft: publish, full edit, cancel, delete, never complete", () => {
    expect([canPublish("draft"), canComplete("draft"), editScope("draft"), canCancel("draft"), canDelete("draft")]).toEqual([true, false, "full", true, true]);
  });
  it("published, open, full: wording only, cancel, never publish, complete or delete", () => {
    for (const s of ["published", "open", "full"] as const) {
      expect([canPublish(s), canComplete(s), editScope(s), canCancel(s), canDelete(s)]).toEqual([false, false, "wording", true, false]);
    }
  });
  it("in_progress: wording only, complete and cancel, never publish or delete", () => {
    expect([canPublish("in_progress"), canComplete("in_progress"), editScope("in_progress"), canCancel("in_progress"), canDelete("in_progress")]).toEqual([false, true, "wording", true, false]);
  });
  it("completed, cancelled and expired are fully read-only", () => {
    for (const s of ["completed", "cancelled", "expired"] as const) {
      expect(isTerminal(s)).toBe(true);
      expect([canPublish(s), canComplete(s), editScope(s), canCancel(s), canDelete(s)]).toEqual([false, false, "none", false, false]);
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
