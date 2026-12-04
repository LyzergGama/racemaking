import { expect, test } from "vitest";
import { groupIntoSpots, spotKey } from "./spots";
import { session } from "./fixtures.test-util";

test("sessions in the same grid cell share one spot, so overlapping markers become one stack", () => {
  const a = session({ id: "a0000000-0000-0000-0000-000000000001", startsAt: "2026-12-11T00:00:00Z" });
  const b = session({ id: "a0000000-0000-0000-0000-000000000002", startsAt: "2026-12-10T00:00:00Z" });
  const c = session({ id: "a0000000-0000-0000-0000-000000000003", lon: 106.9, lat: -6.5, venueId: "v", venueName: "Sirkuit" });
  const spots = groupIntoSpots([a, b, c]);
  expect(spots).toHaveLength(2);
  const stack = spots.find((s) => s.sessions.length === 2)!;
  expect(stack.key).toBe(spotKey(106.825, -6.225));
  expect(stack.sessions.map((s) => s.id)).toEqual(["a0000000-0000-0000-0000-000000000002", "a0000000-0000-0000-0000-000000000001"]); // earliest first
});
test("an empty list gives no spots", () => {
  expect(groupIntoSpots([])).toEqual([]);
});
