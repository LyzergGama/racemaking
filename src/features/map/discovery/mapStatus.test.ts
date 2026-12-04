import { expect, test } from "vitest";
import { classifyMapError } from "./mapStatus";

const STYLE = "https://tiles.example/style.json?key=K";
test("a failed style document before load is fatal", () => {
  expect(classifyMapError({ error: { url: "https://tiles.example/style.json?key=K", status: 500 } }, STYLE, false)).toBe("failed");
  expect(classifyMapError({ error: { url: "https://tiles.example/style.json", status: 404 } }, STYLE, false)).toBe("failed");
});
test("a tile, sprite or source error before load is not fatal on its own", () => {
  expect(classifyMapError({ error: { url: "https://tiles.example/sprite.png" } }, STYLE, false)).toBe("degraded");
  expect(classifyMapError({ error: { url: "https://tiles.example/style.json" }, sourceId: "composite" }, STYLE, false)).toBe("degraded");
  expect(classifyMapError({ error: null }, STYLE, false)).toBe("degraded");
});
test("once the map has loaded every error is only degraded", () => {
  expect(classifyMapError({ error: { url: "https://tiles.example/style.json" } }, STYLE, true)).toBe("degraded");
  expect(classifyMapError({ error: { url: "https://tiles.example/12/1/1.pbf", status: 404 }, sourceId: "v" }, STYLE, true)).toBe("degraded");
});
