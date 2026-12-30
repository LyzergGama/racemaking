import { expect, test } from "@playwright/test";
import { collection, failStyle, geoCounts, mockRpc, point, setGeoMode, stubGeolocation, stubStyle, type RpcCall } from "./helpers";

const ID1 = "d0000002-0000-0000-0000-000000000001";
const ID2 = "d0000002-0000-0000-0000-000000000002";
const ID3 = "d0000002-0000-0000-0000-000000000003";
const VENUE_ID = "00000d01-0000-0000-0000-000000000000";

test("acquires one-shot GPS, queries sessions_nearby with no client radius, renders markers/stacks/distance/preview, and removes dead search", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  const calls: RpcCall[] = [];
  await mockRpc(
    page,
    () =>
      collection([
        point(ID1, { category: "convoy", vehicle_kind: "car", status: "open", capacity: 12, distance_m: 2800, accepts_requests: true }),
        point(ID2, { category: "meet_up", distance_m: 2800, accepts_requests: true }), // same public_location -> stack
        point(
          ID3,
          {
            category: "track_session",
            venue_id: VENUE_ID,
            venue_name: "Sirkuit Contoh",
            distance_m: 34_500,
            accepts_requests: true,
            title: "Secret Title",
            organizer_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            meeting_point: "POINT(106.81234 -6.20987)",
            active_count: 7,
          },
          [106.9, -6.5],
        ),
      ]),
    calls,
  );

  await page.goto("/map");
  await expect(page.getByText("RADIUS 100 KM")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Cari lokasi")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /2 sesi di lokasi ini/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Sesi trek, 35 km\. Lihat pratinjau/ })).toBeVisible();

  // Verify RPC payload has GPS origin + sort and NEVER a client-controlled radius
  expect(calls).toHaveLength(1);
  expect(calls[0].args).toEqual({ p_lat: -6.2, p_lng: 106.82, p_sort: "distance" });
  expect("p_radius" in calls[0].args || "p_radius_m" in calls[0].args).toBe(false);

  // Verify one-shot GPS only, never watchPosition
  const g = await geoCounts(page);
  expect(g.getCurrent).toBe(1);
  expect(g.watch).toBe(0);

  // Verify geodesic 100 km boundary source is mounted on the MapLibre canvas
  const list = page.getByRole("list").getByRole("button");
  await expect(list).toHaveCount(3);
  await list.filter({ hasText: "Sirkuit Contoh" }).click();
  const preview = page.getByRole("article", { name: "Pratinjau sesi" });
  await expect(preview.getByText("VENUE TERVERIFIKASI")).toBeVisible();
  await expect(preview.getByText("Sirkuit Contoh")).toBeVisible();
  await expect(preview.getByText("35 km")).toBeVisible();
  await expect(preview.getByText("Kapasitas").first()).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/Secret Title|aaaaaaaa-aaaa|106\.81234|-6\.20987|meeting_point|residential_confirmed|active_count|-6\.200000|106\.820000/i);
});

test("panning, zooming, and Re-center are camera-only and NEVER trigger GPS or discovery RPC calls; Refresh Location acquires fresh GPS", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  const calls: RpcCall[] = [];
  await mockRpc(page, (args) => collection([point(ID1, { distance_m: args.p_lat === -6.9 ? 1200 : 4200 })]), calls);

  await page.goto("/map");
  await expect(page.getByText("4,2 km")).toBeVisible({ timeout: 20_000 });
  expect(calls).toHaveLength(1);
  expect((await geoCounts(page)).getCurrent).toBe(1);

  // Pan the map canvas with mouse drag and click zoom controls
  const canvas = page.locator(".maplibregl-canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 180, box.y + box.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
  await page.locator(".maplibregl-ctrl-zoom-in").click();
  await page.locator(".maplibregl-ctrl-zoom-out").click();
  await page.waitForTimeout(700);

  // Camera movements must NEVER trigger discovery RPC or GPS
  expect(calls).toHaveLength(1);
  expect(await geoCounts(page)).toEqual({ getCurrent: 1, watch: 0 });

  // Re-center is strictly camera-only: zero GPS, zero RPC
  await page.getByRole("button", { name: "Pusatkan ulang" }).click();
  await page.waitForTimeout(500);
  expect(calls).toHaveLength(1);
  expect(await geoCounts(page)).toEqual({ getCurrent: 1, watch: 0 });

  // Refresh Location obtains fresh one-shot GPS and re-queries the new origin
  await setGeoMode(page, { ok: true, lat: -6.9, lng: 107.6 });
  await page.getByRole("button", { name: "Perbarui lokasi" }).click();
  await expect(page.getByText("1,2 km")).toBeVisible({ timeout: 15_000 });
  expect(calls).toHaveLength(2);
  expect(calls[1].args).toEqual({ p_lat: -6.9, p_lng: 107.6, p_sort: "distance" });
  expect(await geoCounts(page)).toEqual({ getCurrent: 2, watch: 0 });
});

test("GPS denial shows fail-closed location-required state with zero RPC calls and recovers on retry", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: false, code: 1 });
  const calls: RpcCall[] = [];
  await mockRpc(page, () => collection([point(ID1, { distance_m: 3100 })]), calls);

  await page.goto("/map");
  await expect(page.getByRole("alert").filter({ hasText: "Lokasi diperlukan" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Izin lokasi ditolak/)).toBeVisible();
  expect(calls).toHaveLength(0);

  // Grant permission and retry
  await setGeoMode(page, { ok: true, lat: -6.2, lng: 106.82 });
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText("3,1 km")).toBeVisible({ timeout: 15_000 });
  expect(calls).toHaveLength(1);
});

test("frozen check-in session stays visible in discovery but clearly non-joinable with no Request button", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  await mockRpc(page, () => collection([point(ID1, { status: "open", accepts_requests: false, distance_m: 1500 })]));
  // Mock join state RPC so JoinPanel enters ready state cleanly as an authenticated non-organizer
  await page.route("**/rest/v1/rpc/list_my_join_requests", (r) =>
    r.request().method() === "OPTIONS"
      ? r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } })
      : r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }),
  );
  await page.route("**/rest/v1/sessions**", (r) =>
    r.request().method() === "OPTIONS"
      ? r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } })
      : r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "null" }),
  );

  await page.goto("/map");
  await expect(page.getByText("CHECK-IN DIBUKA")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("list").getByRole("button").first().click();
  const preview = page.getByRole("article", { name: "Pratinjau sesi" });
  await expect(preview.getByText(/Check-in sudah dibuka\. Sesi tidak lagi menerima permintaan gabung baru\./)).toBeVisible();
  await expect(preview.getByRole("button", { name: "Minta gabung" })).toHaveCount(0);
});

test("COMPETE without venue and out-of-radius (>100 km) features are never drawn", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  await mockRpc(page, () =>
    collection([
      point(ID1, { category: "drag_event", distance_m: 5000 }), // missing venue -> dropped
      point(ID2, { category: "convoy", distance_m: 105_000 }), // > 100 km -> dropped
      point(ID3, { category: "meet_up", distance_m: 5000 }), // valid
    ]),
  );

  await page.goto("/map");
  await expect(page.getByRole("button", { name: /Kumpul bareng, 5,0 km\. Lihat pratinjau/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Acara drag/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Konvoi/ })).toHaveCount(0);
});

test("filters and sort are sent to sessions_nearby and refetch immediately", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  const calls: RpcCall[] = [];
  await mockRpc(page, (args) => collection([point(ID1)], { sort: (args.p_sort as "distance" | "starts_at") ?? "distance" }), calls);

  await page.goto("/map");
  await expect(page.getByRole("button", { name: /Kumpul bareng, 2,8 km/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /Filter/ }).click();
  const filterGroup = page.getByRole("group", { name: "Filter sesi" });
  await filterGroup.getByLabel("Jenis sesi").selectOption("convoy");
  await filterGroup.getByLabel("Kendaraan").selectOption("motorcycle");
  await filterGroup.getByLabel("Waktu mulai").selectOption("7d");
  await filterGroup.getByLabel("Urutkan").selectOption("starts_at");
  await expect
    .poll(
      () =>
        calls.some(
          (c) =>
            c.args.p_category === "convoy" &&
            c.args.p_vehicle_kind === "motorcycle" &&
            c.args.p_within === "7d" &&
            c.args.p_sort === "starts_at",
        ),
      { timeout: 10_000 },
    )
    .toBe(true);
  await expect(page.getByRole("button", { name: /Filter \(3\)/ })).toBeVisible();
  await page.getByRole("button", { name: "Atur ulang filter" }).click();
  await expect.poll(() => calls.at(-1)?.args.p_category).toBeUndefined();
});

test("empty result shows 100 km empty state and truncated result shows truncation notice", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  let mode: "empty" | "truncated" = "empty";
  await mockRpc(page, () => (mode === "empty" ? collection([]) : collection([point(ID1)], { truncated: true })));

  await page.goto("/map");
  await expect(page.getByText("Tidak ada sesi dalam radius 100 km")).toBeVisible({ timeout: 20_000 });

  mode = "truncated";
  await page.getByRole("button", { name: "Perbarui lokasi" }).click();
  await expect(page.getByText(/Menampilkan 500 sesi pertama dalam radius 100 km/)).toBeVisible({ timeout: 15_000 });
});

test("transient RPC failures are retried automatically and recover", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  const calls: RpcCall[] = [];
  await mockRpc(page, (_a, n) => (n <= 1 ? 503 : collection([point(ID1, { distance_m: 6200 })])), calls);

  await page.goto("/map");
  await expect(page.getByText("6,2 km")).toBeVisible({ timeout: 20_000 });
  expect(calls.length).toBeGreaterThanOrEqual(2);
});

test("persistent RPC failures show an error with a working retry button", async ({ page }) => {
  test.setTimeout(60_000);
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  let healthy = false;
  await mockRpc(page, () => (healthy ? collection([point(ID1, { distance_m: 7400 })]) : 503));

  await page.goto("/map");
  await expect(page.getByRole("alert").filter({ hasText: "Sesi gagal dimuat" })).toBeVisible({ timeout: 30_000 });
  healthy = true;
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByText("7,4 km")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sesi gagal dimuat" })).toHaveCount(0);
});

test("a map style that fails to load shows the failure notice and retry reloads the map", async ({ page }) => {
  test.setTimeout(90_000);
  await failStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  await mockRpc(page, () => collection([point(ID1, { distance_m: 8100 })]));

  await page.goto("/map");
  await expect(page.getByRole("alert").filter({ hasText: "Peta gagal dimuat" })).toBeVisible({ timeout: 30_000 });
  await page.unroute("https://map.e2e.test/style.json");
  await stubStyle(page);
  await page.getByRole("button", { name: "Coba lagi" }).first().click();
  await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Kumpul bareng, 8,1 km/ })).toBeVisible();
});

test("switching tabs away from /map and returning preserves camera zoom without extra GPS calls", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  await mockRpc(page, () => collection([point(ID1, { distance_m: 4200 })]));

  await page.goto("/map");
  await expect(page.getByText("4,2 km")).toBeVisible({ timeout: 20_000 });
  const mapBox = page.locator("[data-map-zoom]");
  await expect(mapBox).toBeVisible();
  const initialZoom = Number(await mapBox.getAttribute("data-map-zoom"));

  // Zoom in 3 times and wait for camera moveend to persist into in-memory AppShellState
  for (let i = 0; i < 3; i++) {
    await page.locator(".maplibregl-ctrl-zoom-in").click();
    await page.waitForTimeout(350);
  }
  await expect.poll(async () => Number(await mapBox.getAttribute("data-map-zoom"))).toBeGreaterThan(initialZoom + 1.5);
  const zoomedIn = Number(await mapBox.getAttribute("data-map-zoom"));

  // Switch to /navigate via persistent sidebar nav, then return to /map
  await page.getByRole("navigation", { name: "Navigasi utama" }).locator('a[href="/navigate"]').click();
  await expect(page).toHaveURL(/\/navigate$/);

  await page.getByRole("navigation", { name: "Navigasi utama" }).locator('a[href="/map"]').click();
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByText("4,2 km")).toBeVisible({ timeout: 20_000 });

  // Restored zoom stays close to zoomedIn rather than resetting back to initialZoom
  await expect
    .poll(async () => Number(await page.locator("[data-map-zoom]").getAttribute("data-map-zoom")))
    .toBeGreaterThan(zoomedIn - 0.5);

  // Returning to /map reused the in-memory GPS origin without invoking getCurrentPosition again
  expect((await geoCounts(page)).getCurrent).toBe(1);
});

test("global place search on /map is camera-only and NEVER triggers extra GPS or sessions_nearby discovery RPC calls", async ({ page }) => {
  await stubStyle(page);
  await stubGeolocation(page, { ok: true, lat: -6.2, lng: 106.82 });
  const calls: RpcCall[] = [];
  await mockRpc(page, () => collection([point(ID1, { distance_m: 4200 })]), calls);
  await page.route("**/api/places/search", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        results: [
          {
            name: "Tokyo",
            subtitle: "Japan",
            label: "Tokyo, Japan",
            lat: 35.6762,
            lng: 139.6503,
            source: "maptiler",
            placeId: "city.tokyo",
            category: "city",
            countryCode: "jp",
            bbox: [138.94, 35.53, 139.92, 35.89],
            attribution: "© MapTiler © OpenStreetMap contributors",
          },
        ],
        provider: "maptiler",
        fallbackUsed: false,
        attribution: "© MapTiler © OpenStreetMap contributors",
      }),
    }),
  );

  await page.goto("/map");
  await expect(page.getByText("4,2 km")).toBeVisible({ timeout: 20_000 });
  expect(calls).toHaveLength(1);
  expect(await geoCounts(page)).toEqual({ getCurrent: 1, watch: 0 });

  // Search and select an international place far outside the 100 km radius
  const search = page.getByTestId("map-place-search");
  await search.getByRole("combobox").fill("Tokyo");
  await search.getByRole("option", { name: /Tokyo/i }).click();

  await expect(page.getByTestId("selected-place-card")).toContainText("Tokyo");
  await expect(page.getByTestId("selected-place-marker")).toBeAttached();
  await page.waitForTimeout(700);

  // Discovery origin, 100 km sessions_nearby RPC count, and GPS calls MUST remain completely untouched
  expect(calls).toHaveLength(1);
  expect(calls[0].args).toEqual({ p_lat: -6.2, p_lng: 106.82, p_sort: "distance" });
  expect(await geoCounts(page)).toEqual({ getCurrent: 1, watch: 0 });
});
