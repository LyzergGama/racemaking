import { test, expect, type Page } from "@playwright/test";

async function authenticateAs(page: Page, token: "organizer-token" | "outsider-token") {
  const user =
    token === "organizer-token"
      ? {
          id: "22222222-bbbb-4222-8222-222222222222",
          aud: "authenticated",
          role: "authenticated",
          email: "organizer@e2e.test",
        }
      : {
          id: "33333333-cccc-4333-8333-333333333333",
          aud: "authenticated",
          role: "authenticated",
          email: "outsider@e2e.test",
        };
  const sessionPayload = JSON.stringify({
    access_token: token,
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4_000_000_000,
    user,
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

async function stubGeolocation(
  page: Page,
  mode: "granted" | "denied",
  coords: { latitude: number; longitude: number } = { latitude: -6.3022, longitude: 106.6651 },
) {
  await page.addInitScript(
    ({ m, c }) => {
      const counters = { getCurrentPosition: 0, watchPosition: 0 };
      (window as unknown as { __geoCounters?: typeof counters }).__geoCounters = counters;

      const pos = {
        timestamp: Date.now(),
        coords: {
          latitude: c.latitude,
          longitude: c.longitude,
          accuracy: 9,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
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
          getCurrentPosition(ok: PositionCallback, err?: PositionErrorCallback) {
            counters.getCurrentPosition += 1;
            setTimeout(() => {
              if (m === "denied") {
                err?.({
                  code: 1,
                  PERMISSION_DENIED: 1,
                  POSITION_UNAVAILABLE: 2,
                  TIMEOUT: 3,
                  message: "Permission denied",
                } as GeolocationPositionError);
              } else {
                ok(pos as unknown as GeolocationPosition);
              }
            }, 15);
          },
          watchPosition() {
            counters.watchPosition += 1;
            return 1;
          },
          clearWatch() {},
        },
      });
    },
    { m: mode, c: coords },
  );
}

test.describe("M10 Dual MapTiler POI Search & Part 2 Add New Route (Manual + A-to-B) — Mobile E2E", () => {
  test('finds specific POI "Shell BSD 4" above broader area "BSD City" on /map via dual MapTiler search', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubGeolocation(page, "granted");

    await page.goto("/map");
    await expect(page.getByText("RADIUS 100 KM")).toBeVisible({ timeout: 20_000 });

    const searchBox = page.getByTestId("map-place-search");
    const input = searchBox.getByRole("combobox");
    await input.fill("Shell BSD 4");

    const options = searchBox.getByRole("option");
    await expect(options.first()).toBeVisible({ timeout: 10_000 });
    // Exact POI from types=poi MUST rank #1 ahead of geographic "BSD City"
    await expect(options.first()).toContainText("Shell BSD 4");
    await expect(options.first()).toContainText("Tempat");
    await expect(options.nth(1)).toContainText("BSD City");
  });

  test("preserves Manual route creation, builds & saves an A-to-B route (with GPS denial recovery & RLS isolation) on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateAs(page, "organizer-token");
    await stubGeolocation(page, "denied");

    await page.goto("/routes/new");
    // 1. Default Method A (Manual) renders intact
    await expect(page.getByTestId("manual-route-editor")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("route-method-manual")).toHaveAttribute("aria-selected", "true");

    // 2. Switch cleanly to Method B (A ke B) without full page reload
    await page.getByTestId("route-method-atob").click();
    await expect(page.getByTestId("atob-route-builder")).toBeVisible();
    await expect(page.getByTestId("route-method-atob")).toHaveAttribute("aria-selected", "true");

    // Zero GPS calls before clicking Current Location
    const initialGeo = await page.evaluate(
      () => (window as unknown as { __geoCounters?: { getCurrentPosition: number; watchPosition: number } }).__geoCounters,
    );
    expect(initialGeo?.getCurrentPosition).toBe(0);
    expect(initialGeo?.watchPosition).toBe(0);

    // 3. Test GPS denial on Current Location -> honest error, zero fake origin
    await page.getByTestId("atob-origin-current-btn").click();
    await expect(page.getByTestId("atob-gps-error")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId("atob-gps-error")).toContainText("Izin lokasi ditolak");
    await expect(page.getByTestId("atob-gps-locked")).toHaveCount(0);

    // 4. Switch back to Search Origin and pick "Shell BSD 4" (POI!) + "Sentul" destination
    await page.getByTestId("atob-origin-search-mode-btn").click();
    const originSearch = page.getByTestId("atob-origin-search");
    await originSearch.getByRole("combobox").fill("Shell BSD 4");
    const shellOpt = originSearch.getByRole("option", { name: /Shell BSD 4/i });
    await expect(shellOpt).toBeVisible({ timeout: 10_000 });
    await shellOpt.click();

    const destSearch = page.getByTestId("atob-dest-search");
    await destSearch.getByRole("combobox").fill("Sentul");
    const sentulOpt = destSearch.getByRole("option", { name: /Sirkuit Internasional Sentul/i });
    await expect(sentulOpt).toBeVisible({ timeout: 10_000 });
    await sentulOpt.click();

    // 5. Generated route summary displays distance & ETA + enables Save
    const summary = page.getByTestId("atob-route-summary");
    await expect(summary).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("atob-distance")).toContainText("38,4 km");
    await expect(page.getByTestId("atob-duration")).toContainText("57 mnt");

    // 6. Save route -> redirects to /routes/<uuid> (NEVER auto-starts /navigate!)
    const saveBtn = page.getByRole("button", { name: /Simpan rute/i });
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();

    await expect(page).toHaveURL(/\/routes\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const savedRouteUrl = page.url();
    expect(savedRouteUrl).not.toContain("/navigate");
    await expect(page.getByRole("heading", { name: /Shell BSD 4 → Sirkuit Internasional Sentul/i })).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 15_000 });

    // 7. Appears in owner's /routes list
    await page.goto("/routes");
    await expect(page.getByText("Shell BSD 4 → Sirkuit Internasional Sentul")).toBeVisible({ timeout: 10_000 });

    // 8. RLS isolation: another user CANNOT view the saved route (gets Not Found boundary with zero route data)
    await page.context().clearCookies();
    await authenticateAs(page, "outsider-token");
    await page.goto(savedRouteUrl);
    await expect(page.getByRole("heading", { name: /Halaman tidak ditemukan/i })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Shell BSD 4 → Sirkuit Internasional Sentul")).toHaveCount(0);
  });

  test("captures one-shot Current Location snapshot origin (zero watchPosition) and generates A-to-B route on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateAs(page, "organizer-token");
    await stubGeolocation(page, "granted", { latitude: -6.3022, longitude: 106.6651 });

    await page.goto("/routes/new");
    await expect(page.getByTestId("route-method-atob")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("route-method-atob").click();

    await page.getByTestId("atob-origin-current-btn").click();
    await expect(page.getByTestId("atob-gps-locked")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId("atob-gps-locked")).toContainText("-6.30220, 106.66510");

    // Verify strictly one-shot getCurrentPosition and ZERO watchPosition calls
    const geoCounts = await page.evaluate(
      () => (window as unknown as { __geoCounters?: { getCurrentPosition: number; watchPosition: number } }).__geoCounters,
    );
    expect(geoCounts?.getCurrentPosition).toBe(1);
    expect(geoCounts?.watchPosition).toBe(0);

    // Pick destination and verify route generation succeeds
    const destSearch = page.getByTestId("atob-dest-search");
    await destSearch.getByRole("combobox").fill("Sentul");
    await destSearch.getByRole("option", { name: /Sirkuit Internasional Sentul/i }).click();

    await expect(page.getByTestId("atob-route-summary")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("atob-distance")).toContainText("38,4 km");
  });
});
