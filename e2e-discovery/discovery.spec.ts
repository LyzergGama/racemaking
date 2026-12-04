import { expect, test } from "@playwright/test";
import { cell, collection, failStyle, mockRpc, point, stubStyle, zoomOf, type RpcCall } from "./helpers";

const ID1 = "d0000002-0000-0000-0000-000000000001";
const ID2 = "d0000002-0000-0000-0000-000000000002";
const VENUE_ID = "00000d01-0000-0000-0000-000000000000";

test("low zoom shows count markers (cells tier) and the area summary", async ({ page }) => {
  await stubStyle(page);
  await mockRpc(page, () => collection("cells", [cell(5), cell(1, [107.578125, -6.328125])]));
  await page.goto("/map");
  await expect(page.getByRole("button", { name: /5 sesi di area ini/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: /1 sesi di area ini/ })).toBeVisible();
  await expect(page.getByText("6 sesi di 2 area")).toBeVisible();
});

test("clicking a cell zooms the map in and requests a closer viewport", async ({ page }) => {
  await stubStyle(page);
  const calls: RpcCall[] = [];
  await mockRpc(page, () => collection("cells", [cell(2)]), calls);
  await page.goto("/map");
  await page.getByRole("button", { name: /2 sesi di area ini/ }).click();
  await expect.poll(() => calls.some((c) => zoomOf(c.args) >= 6), { timeout: 15000 }).toBe(true);
});

test("points tier: one marker per location, overlapping sessions merge into a stack, selecting shows the safe preview", async ({ page }) => {
  await stubStyle(page);
  await mockRpc(page, () =>
    collection("points", [
      point(ID1, { category: "convoy", vehicle_kind: "car", status: "open", capacity: 12 }),
      point(ID2, { category: "meet_up" }), // same stored public location as ID1
      point("00000000-0000-0000-0000-0000000000aa", { category: "track_session", venue_id: VENUE_ID, venue_name: "Sirkuit Contoh" }, [106.9, -6.5]),
    ]),
  );
  await page.goto("/map");
  // The initial viewport is the cells tier zoom; the mock ignores zoom, so the parser still accepts a points response.
  await expect(page.getByRole("button", { name: /2 sesi di lokasi ini/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: /Sesi trek\. Lihat pratinjau/ })).toBeVisible();
  const list = page.getByRole("list").getByRole("button");
  await expect(list).toHaveCount(3);
  await list.filter({ hasText: "Sirkuit Contoh" }).click();
  const preview = page.getByRole("article", { name: "Pratinjau sesi" });
  await expect(preview.getByText("VENUE TERVERIFIKASI")).toBeVisible();
  await expect(preview.getByText("Sirkuit Contoh")).toBeVisible();
  await expect(preview.getByText("Kapasitas")).toBeVisible();
  // nothing private is on the page
  expect(await page.locator("body").innerText()).not.toMatch(/organizer|meeting|residential/i);
});

test("a COMPETE session that arrives without a venue is never drawn", async ({ page }) => {
  await stubStyle(page);
  await mockRpc(page, () => collection("points", [point(ID1, { category: "drag_event" }), point(ID2, { category: "meet_up" })]));
  await page.goto("/map");
  await expect(page.getByRole("button", { name: /Kumpul bareng\. Lihat pratinjau/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: /Acara drag/ })).toHaveCount(0);
});

test("filters are sent to the RPC and refetch immediately", async ({ page }) => {
  await stubStyle(page);
  const calls: RpcCall[] = [];
  await mockRpc(page, () => collection("cells", [cell(3)]), calls);
  await page.goto("/map");
  await expect(page.getByRole("button", { name: /3 sesi di area ini/ })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: /Filter/ }).click();
  await page.getByLabel("Jenis sesi").selectOption("convoy");
  await page.getByLabel("Kendaraan").selectOption("motorcycle");
  await page.getByLabel("Waktu mulai").selectOption("7d");
  await expect.poll(() => calls.some((c) => c.args.p_category === "convoy" && c.args.p_vehicle_kind === "motorcycle" && c.args.p_within === "7d"), { timeout: 10000 }).toBe(true);
  await expect(page.getByRole("button", { name: /Filter \(3\)/ })).toBeVisible();
  await page.getByRole("button", { name: "Atur ulang filter" }).click();
  await expect.poll(() => calls.at(-1)?.args.p_category).toBeUndefined();
});

test("an empty result shows the empty state", async ({ page }) => {
  await stubStyle(page);
  await mockRpc(page, () => collection("cells", []));
  await page.goto("/map");
  await expect(page.getByText("Tidak ada sesi di area ini")).toBeVisible({ timeout: 20000 });
});

test("transient RPC failures are retried automatically and then recover", async ({ page }) => {
  await stubStyle(page);
  const calls: RpcCall[] = [];
  await mockRpc(page, (_a, n) => (n <= 1 ? 503 : collection("cells", [cell(4)])), calls);
  await page.goto("/map");
  await expect(page.getByRole("button", { name: /4 sesi di area ini/ })).toBeVisible({ timeout: 20000 });
  expect(calls.length).toBeGreaterThanOrEqual(2);
});

test("persistent failures show an error with a working retry button", async ({ page }) => {
  test.setTimeout(60_000);
  await stubStyle(page);
  let healthy = false;
  await mockRpc(page, () => (healthy ? collection("cells", [cell(2)]) : 503));
  await page.goto("/map");
  await expect(page.getByRole("alert").filter({ hasText: "Sesi gagal dimuat" })).toBeVisible({ timeout: 30000 });
  healthy = true;
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByRole("button", { name: /2 sesi di area ini/ })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sesi gagal dimuat" })).toHaveCount(0);
});

test("a map style that fails to load shows the failure notice and retry reloads the map", async ({ page }) => {
  test.setTimeout(90_000);
  await failStyle(page);
  await mockRpc(page, () => collection("cells", [cell(2)]));
  await page.goto("/map");
  await expect(page.getByRole("alert").filter({ hasText: "Peta gagal dimuat" })).toBeVisible({ timeout: 30000 });
  await page.unroute("https://map.e2e.test/style.json");
  await stubStyle(page);
  await page.getByRole("button", { name: "Coba lagi" }).first().click();
  await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: /2 sesi di area ini/ })).toBeVisible();
});
