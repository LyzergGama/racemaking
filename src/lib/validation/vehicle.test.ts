import { expect, test } from "vitest";
import { vehicleSchema } from "./vehicle";
const base = { kind: "car", make: "Toyota", model: "GR86", year: "2022", displacement_cc: "", engine_config: "", aspiration: "", transmission: "", drivetrain: "", hp: "", torque_nm: "", weight_kg: "", spec_source: "owner_reported" };
test("accepts a minimal car and nulls empty optionals", () => {
  const r = vehicleSchema.safeParse(base);
  expect(r.success && r.data.hp).toBeNull();
});
test("rejects drivetrain that does not fit the kind", () => {
  expect(vehicleSchema.safeParse({ ...base, drivetrain: "chain" }).success).toBe(false);
  expect(vehicleSchema.safeParse({ ...base, kind: "motorcycle", drivetrain: "chain", weight_kg: "190" }).success).toBe(true);
  expect(vehicleSchema.safeParse({ ...base, kind: "motorcycle", drivetrain: "fwd" }).success).toBe(false);
});
test("owners cannot claim independent verification", () => {
  expect(vehicleSchema.safeParse({ ...base, spec_source: "independently_verified" }).success).toBe(false);
});
test("weight ranges differ by kind", () => {
  expect(vehicleSchema.safeParse({ ...base, weight_kg: "150" }).success).toBe(false);
  expect(vehicleSchema.safeParse({ ...base, kind: "motorcycle", weight_kg: "150" }).success).toBe(true);
});
