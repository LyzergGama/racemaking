import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function authenticateOrganizer(page: Page) {
  const sessionPayload = JSON.stringify({
    access_token: "organizer-token",
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4_000_000_000,
    user: {
      id: "22222222-bbbb-4222-8222-222222222222",
      aud: "authenticated",
      role: "authenticated",
      email: "organizer@e2e.test",
    },
  });
  const encoded = `base64-${Buffer.from(sessionPayload).toString("base64url")}`;
  await page.context().addCookies([
    {
      name: "sb-127-auth-token",
      value: encoded,
      url: "http://localhost:3102",
    },
  ]);
}

async function stubGeolocation(page: Page) {
  await page.addInitScript(() => {
    const pos = {
      timestamp: Date.now(),
      coords: {
        latitude: -6.535,
        longitude: 106.85,
        accuracy: 8,
        altitude: null,
        altitudeAccuracy: null,
        heading: 90,
        speed: 0,
        toJSON() {
          return this;
        },
      },
      toJSON() {
        return this;
      },
    };
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(ok: PositionCallback) {
          setTimeout(() => ok(pos as unknown as GeolocationPosition), 10);
        },
        watchPosition(ok: PositionCallback) {
          setTimeout(() => ok(pos as unknown as GeolocationPosition), 10);
          return 1;
        },
        clearWatch() {},
      },
    });
  });
}

test.describe("M10 Global Place Search — MapTiler primary, Photon fallback, MAP & CREATE integration", () => {
  test("searches Indonesian & international places on /map, moves camera + renders marker/card, preserves selection, navigates cleanly without URL coords", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await authenticateOrganizer(page);
    await stubGeolocation(page);

    await page.goto("/map");
    await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("RADIUS 100 KM")).toBeVisible();

    const searchBox = page.getByTestId("map-place-search");
    const input = searchBox.getByRole("combobox");

    // 1. Indonesian search (MapTiler primary) — verifies Indonesian admin normalization ("DKI Jakarta") & attribution
    await input.fill("Monas");
    const monasOption = searchBox.getByRole("option", { name: /Monumen Nasional/i });
    await expect(monasOption).toBeVisible({ timeout: 10_000 });
    await expect(monasOption).toContainText("DKI Jakarta");
    await expect(searchBox.getByText(/© MapTiler © OpenStreetMap contributors/)).toBeVisible();

    // WCAG 2A/2AA axe check with autocomplete results listbox open
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations).toEqual([]);

    // 2. International search ("Tokyo") — selecting frames map, mounts selected-place marker + card
    await input.fill("Tokyo");
    const tokyoOption = searchBox.getByRole("option", { name: /Tokyo/i });
    await expect(tokyoOption).toBeVisible({ timeout: 10_000 });
    await tokyoOption.click();

    const card = page.getByTestId("selected-place-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Tokyo");
    await expect(card).toContainText("35.67620, 139.65030");
    await expect(card).toContainText("Batas penemuan sesi tetap 100 km");
    await expect(page.getByTestId("selected-place-marker")).toBeAttached();

    // 3. Preserves selected place across switching tabs (/map -> /sessions -> /map)
    await page.getByRole("link", { name: "SESI" }).first().click();
    await expect(page).toHaveURL(/\/sessions$/);
    await page.getByRole("link", { name: "PETA" }).first().click();
    await expect(page).toHaveURL(/\/map$/);
    await expect(page.getByTestId("selected-place-card")).toContainText("Tokyo");

    // 4. "Navigasi ke sini" opens /navigate in preview mode with ZERO coordinates in the URL!
    await page.getByTestId("selected-place-card").getByRole("button", { name: /Navigasi ke sini/i }).click();
    await expect(page).toHaveURL(/\/navigate$/);
    expect(page.url()).not.toContain("35.676");
    expect(page.url()).not.toContain("139.650");
    await expect(page.getByRole("heading", { name: /Tokyo/i })).toBeVisible({ timeout: 15_000 });

    // Return to /map and clear selected place cleanly
    await page.getByRole("link", { name: "PETA" }).first().click();
    await expect(page.getByTestId("selected-place-card")).toBeVisible();
    await page.getByTestId("selected-place-card").getByRole("button", { name: /Hapus pilihan tempat/i }).click();
    await expect(page.getByTestId("selected-place-card")).toHaveCount(0);
    await expect(page.getByTestId("selected-place-marker")).toHaveCount(0);
  });

  test("falls back automatically to Photon when MapTiler fails and shows honest retry error when both fail", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubGeolocation(page);

    await page.goto("/map");
    await expect(page.getByText("RADIUS 100 KM")).toBeVisible({ timeout: 20_000 });

    const searchBox = page.getByTestId("map-place-search");
    const input = searchBox.getByRole("combobox");

    // 1. Trigger MapTiler 503 -> automatic Photon fallback returning normalized "Bandung, Jawa Barat, Indonesia"
    await input.fill("FallbackTest");
    const bandungOpt = searchBox.getByRole("option", { name: /Bandung/i });
    await expect(bandungOpt).toBeVisible({ timeout: 10_000 });
    await expect(bandungOpt).toContainText("Jawa Barat");
    await expect(searchBox.getByText(/Photon · © OpenStreetMap contributors/)).toBeVisible();
    await expect(searchBox.getByText(/CADANGAN/i)).toBeVisible();

    // 2. Trigger both MapTiler 503 + Photon 503 -> honest error state with Retry button (zero invented results)
    await input.fill("OutageTest");
    const alert = searchBox.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 10_000 });
    await expect(alert).toContainText("Pencarian tempat sementara tidak dapat dijangkau");
    await expect(searchBox.getByRole("button", { name: /Coba lagi/i })).toBeVisible();
    await expect(searchBox.getByRole("option")).toHaveCount(0);
  });

  test("reuses global place search on /create to set RIDE meeting point coordinates", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await authenticateOrganizer(page);

    await page.goto("/create");
    const createSearch = page.getByTestId("create-place-search");
    await expect(createSearch).toBeVisible({ timeout: 20_000 });

    await createSearch.getByRole("combobox").fill("Sentul");
    const opt = createSearch.getByRole("option", { name: /Sirkuit Internasional Sentul/i });
    await expect(opt).toBeVisible({ timeout: 10_000 });
    await opt.click();

    await expect(page.locator('input[name="lat"]')).toHaveValue("-6.53");
    await expect(page.locator('input[name="lng"]')).toHaveValue("106.855");
    await expect(page.getByText(/Pin titik temu dipindahkan ke Sirkuit Internasional Sentul/i)).toBeVisible();
  });
});
