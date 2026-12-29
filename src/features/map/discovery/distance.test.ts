import { expect, test } from "vitest";
import { formatDiscoveryDistance } from "./distance";

test("formats sub-kilometre distances conservatively as < 1 km", () => {
  expect(formatDiscoveryDistance(0)).toBe("< 1 km");
  expect(formatDiscoveryDistance(450)).toBe("< 1 km");
  expect(formatDiscoveryDistance(999)).toBe("< 1 km");
  expect(formatDiscoveryDistance(-5)).toBe("< 1 km");
  expect(formatDiscoveryDistance(NaN)).toBe("< 1 km");
});

test("formats distances under 10 km with one decimal in id-ID locale", () => {
  expect(formatDiscoveryDistance(1000)).toBe("1,0 km");
  expect(formatDiscoveryDistance(4230)).toBe("4,2 km");
  expect(formatDiscoveryDistance(9940)).toBe("9,9 km");
});

test("formats distances 10..100 km as whole kilometres and never exceeds 100 km", () => {
  expect(formatDiscoveryDistance(9950)).toBe("10 km");
  expect(formatDiscoveryDistance(15400)).toBe("15 km");
  expect(formatDiscoveryDistance(100000)).toBe("100 km");
  expect(formatDiscoveryDistance(125000)).toBe("100 km");
});
