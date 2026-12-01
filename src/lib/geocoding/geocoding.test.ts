import { expect, test } from "vitest";
import { GoogleGeocodingProvider } from "./google";
import { PhotonProvider } from "./photon";
import { GeocodeError, RequestBudget } from "./types";
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
test("photon maps features, sends bbox and a user agent", async () => {
  let seen = "", ua = "";
  const p = new PhotonProvider({ minIntervalMs: 0, userAgent: "test-agent", fetchImpl: ((u: string, init?: RequestInit) => { seen = u; ua = (init?.headers as Record<string, string>)["User-Agent"]; return json({ features: [{ geometry: { coordinates: [106.82, -6.17] }, properties: { name: "Monas", city: "Jakarta", country: "Indonesia" } }] }); }) as typeof fetch });
  const r = await p.search("Monas");
  expect(r[0]).toMatchObject({ lat: -6.17, lon: 106.82, source: "photon", label: "Monas, Jakarta, Indonesia" });
  expect(seen).toContain("bbox=94.5%2C-11.5%2C141.5%2C6.5");
  expect(ua).toBe("test-agent");
});
test("photon throttles consecutive requests", async () => {
  const p = new PhotonProvider({ minIntervalMs: 60, fetchImpl: (() => json({ features: [] })) as typeof fetch });
  const t0 = Date.now(); await p.search("a"); await p.search("b");
  expect(Date.now() - t0).toBeGreaterThanOrEqual(55);
});
test("google maps results, keeps place id, and never leaks the key in errors", async () => {
  const ok = new GoogleGeocodingProvider({ apiKey: "SECRET", budget: new RequestBudget(5), fetchImpl: (() => json({ status: "OK", results: [{ formatted_address: "Monas", place_id: "abc", geometry: { location: { lat: -6.17, lng: 106.82 } } }] })) as typeof fetch });
  expect((await ok.search("Monas"))[0]).toMatchObject({ placeId: "abc", source: "google" });
  const bad = new GoogleGeocodingProvider({ apiKey: "SECRET", budget: new RequestBudget(5), fetchImpl: (() => json({ status: "REQUEST_DENIED" })) as typeof fetch });
  await expect(bad.search("x")).rejects.toSatisfy((e: unknown) => e instanceof GeocodeError && !e.message.includes("SECRET"));
});
test("google request budget is a hard cap", async () => {
  const g = new GoogleGeocodingProvider({ apiKey: "k", budget: new RequestBudget(2), fetchImpl: (() => json({ status: "ZERO_RESULTS" })) as typeof fetch });
  await g.search("a"); await g.search("b");
  await expect(g.search("c")).rejects.toThrow(/budget/);
});
