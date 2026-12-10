import { describe, expect, it } from "vitest";
import { mapDbError } from "./errors";
describe("mapDbError", () => {
  it.each([
    [{ code: "23514", message: "active session limit reached" }, "sessions.err.limit"],
    [{ code: "23514", message: "session must start in the future" }, "sessions.err.startPast"],
    [{ code: "23514", message: "cannot publish a session that already started" }, "sessions.err.startedAlready"],
    [{ code: "23514", message: "venue is no longer approved for this session" }, "sessions.err.venue"],
    [{ code: "23514", message: "this category requires an approved, verified venue" }, "sessions.err.venue"],
    [{ code: "23514", message: "a competitive session needs an approved track configuration" }, "sessions.err.track"],
    [{ code: "23514", message: "the track configuration does not belong to this venue" }, "sessions.err.track"],
    [{ code: "23514", message: "the track layout and its gates must lie inside the approved venue boundary" }, "sessions.err.track"],
    [{ code: "23514", message: "the venue boundary is not approved and verified" }, "sessions.err.track"],
    [{ code: "23514", message: "venue is not linked to the venue catalogue" }, "sessions.err.track"],
    [{ code: "23514", message: "the catalogue venue is not approved and verified" }, "sessions.err.track"],
    [{ code: "23514", message: "only the wording can change after a session leaves draft" }, "sessions.err.wordingOnly"],
    [{ code: "23514", message: "illegal status change draft -> open" }, "sessions.err.transition"],
    [{ code: "23514", message: "this change is system-only" }, "sessions.err.transition"],
    [{ code: "23514", message: "meeting point must be within 2 km of the venue" }, "sessions.err.pointVenue"],
    [{ code: "23514", message: "a convoy needs a route before it can be published" }, "sessions.err.routeRequired"],
    [{ code: "23514", message: "this session category cannot have a route" }, "sessions.err.routeNotAllowed"],
    [{ code: "23514", message: "route is already linked to a session; unlink it first" }, "sessions.err.routeLinked"],
    [{ code: "23514", message: "session status does not allow linking a route" }, "sessions.err.routeStatus"],
    [{ code: "23514", message: "session status does not allow unlinking a route" }, "sessions.err.routeStatus"],
    [{ code: "23505", message: "duplicate key value violates unique constraint \"routes_one_per_session\"" }, "sessions.err.routeTaken"],
    [{ code: "P0002", message: "route not found" }, "sessions.err.notFound"],
    [{ code: "P0002", message: "session not found" }, "sessions.err.notFound"],
    [{ code: "42501", message: "permission denied" }, "sessions.err.forbidden"],
    [{ code: "23514", message: "new row violates check constraint" }, "sessions.err.rejected"],
    [{ code: "XX000", message: "boom" }, "auth.generic"],
    [null, "auth.generic"],
  ])("%j -> %s", (err, key) => { expect(mapDbError(err)).toBe(key); });
});
