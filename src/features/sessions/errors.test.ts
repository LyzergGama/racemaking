import { describe, expect, it } from "vitest";
import { mapDbError } from "./errors";
describe("mapDbError", () => {
  it.each([
    [{ code: "23514", message: "active session limit reached" }, "sessions.err.limit"],
    [{ code: "23514", message: "session must start in the future" }, "sessions.err.startPast"],
    [{ code: "23514", message: "cannot publish a session that already started" }, "sessions.err.startedAlready"],
    [{ code: "23514", message: "venue is no longer approved for this session" }, "sessions.err.venue"],
    [{ code: "23514", message: "this category requires an approved, verified venue" }, "sessions.err.venue"],
    [{ code: "23514", message: "only the wording can change after a session leaves draft" }, "sessions.err.wordingOnly"],
    [{ code: "23514", message: "illegal status change draft -> open" }, "sessions.err.transition"],
    [{ code: "23514", message: "this change is system-only" }, "sessions.err.transition"],
    [{ code: "23514", message: "meeting point must be within 2 km of the venue" }, "sessions.err.pointVenue"],
    [{ code: "P0002", message: "session not found" }, "sessions.err.notFound"],
    [{ code: "42501", message: "permission denied" }, "sessions.err.forbidden"],
    [{ code: "23514", message: "new row violates check constraint" }, "sessions.err.rejected"],
    [{ code: "XX000", message: "boom" }, "auth.generic"],
    [null, "auth.generic"],
  ])("%j -> %s", (err, key) => { expect(mapDbError(err)).toBe(key); });
});
