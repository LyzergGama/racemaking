import { describe, expect, it } from "vitest";
import { mapVenueError } from "./errors";
describe("mapVenueError", () => {
  it.each([
    [{ code: "42501", message: "administrator only" }, "admin.venues.err.forbidden"],
    [{ code: "P0002", message: "venue not found" }, "admin.venues.err.notFound"],
    [{ code: "23505", message: 'duplicate key value violates unique constraint "venues_name_live_key"' }, "admin.venues.err.duplicate"],
    [{ code: "23505", message: 'duplicate key value violates unique constraint "venue_links_unique"' }, "admin.venues.err.linkDuplicate"],
    [{ code: "23514", message: "archived venues cannot be changed" }, "admin.venues.err.archived"],
    [{ code: "23514", message: "illegal venue status change draft -> approved" }, "admin.venues.err.transition"],
    [{ code: "23514", message: "a reason is required" }, "admin.venues.err.reason"],
    [{ code: "23514", message: "an approved venue must be verified" }, "admin.venues.err.needVerified"],
    [{ code: "23514", message: "verification needs at least one verification source" }, "admin.venues.err.needSource"],
    [{ code: "23514", message: "name is required" }, "admin.venues.err.name"],
    [{ code: "23514", message: 'new row violates check constraint "venues_reference_pair"' }, "admin.venues.err.rejected"],
    [{ code: "22P02", message: 'invalid input value for enum motorsport_discipline: "x"' }, "admin.venues.err.rejected"],
    [{ code: "XX000", message: "boom" }, "auth.generic"],
    [null, "auth.generic"],
  ])("%j -> %s", (err, key) => { expect(mapVenueError(err)).toBe(key); });
});
