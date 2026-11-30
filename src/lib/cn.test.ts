import { expect, test } from "vitest";
import { cn } from "./cn";
test("cn merges", () => { expect(cn("p-2", "p-4")).toBe("p-4"); });
