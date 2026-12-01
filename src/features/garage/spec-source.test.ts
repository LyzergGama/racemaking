import { expect, test } from "vitest";
import { specSourceKey } from "./spec-source";
test("labels map to the right keys and never over-claim", () => {
  expect(specSourceKey("manufacturer")).toBe("garage.source.manufacturer");
  expect(specSourceKey("owner_reported")).toBe("garage.source.owner_reported");
  expect(specSourceKey("independently_verified")).toBe("garage.source.independently_verified");
  expect(specSourceKey("verified")).toBe("garage.source.owner_reported");
  expect(specSourceKey(null)).toBe("garage.source.owner_reported");
});
