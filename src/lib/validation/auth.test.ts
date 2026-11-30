import { expect, test } from "vitest";
import { profileSchema, registerSchema } from "./auth";
test("register normalizes username and enforces password length", () => {
  const ok = registerSchema.safeParse({ email: "a@b.co", password: "12345678", username: " Alice_01 " });
  expect(ok.success && ok.data.username).toBe("alice_01");
  expect(registerSchema.safeParse({ email: "a@b.co", password: "short", username: "alice" }).success).toBe(false);
});
test("profile accepts empty optional fields as null and rejects bad region", () => {
  const ok = profileSchema.safeParse({ username: "alice", alias: "", region: "" });
  expect(ok.success && ok.data.alias).toBeNull();
  expect(profileSchema.safeParse({ username: "alice", alias: "", region: "XX-1" }).success).toBe(false);
});
