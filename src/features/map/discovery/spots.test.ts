import { expect, test } from "vitest";
import { groupIntoSpots } from "./spots";
import { session } from "./fixtures.test-util";

test("merges sessions sharing a public location and sorts by distance by default", () => {
  const farEarly = session({ id: "00000000-0000-0000-0000-000000000001", lon: 106.9, lat: -6.5, distanceM: 35_000, startsAt: "2026-12-10T01:00:00Z" });
  const nearLate = session({ id: "00000000-0000-0000-0000-000000000002", lon: 106.825, lat: -6.225, distanceM: 2_800, startsAt: "2026-12-10T05:00:00Z" });
  const nearEarly = session({ id: "00000000-0000-0000-0000-000000000003", lon: 106.825, lat: -6.225, distanceM: 2_800, startsAt: "2026-12-10T02:00:00Z" });

  const byDist = groupIntoSpots([farEarly, nearLate, nearEarly], "distance");
  expect(byDist).toHaveLength(2);
  expect(byDist[0].sessions.map((s) => s.id)).toEqual([nearEarly.id, nearLate.id]);
  expect(byDist[1].sessions.map((s) => s.id)).toEqual([farEarly.id]);

  const byTime = groupIntoSpots([farEarly, nearLate, nearEarly], "starts_at");
  expect(byTime[0].sessions.map((s) => s.id)).toEqual([farEarly.id]);
  expect(byTime[1].sessions.map((s) => s.id)).toEqual([nearEarly.id, nearLate.id]);
});
