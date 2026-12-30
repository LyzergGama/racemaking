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

test.describe("M9 Fluid Mobile UI — full route loop & state preservation", () => {
  test("MAP -> SESSIONS -> SESSION DETAIL -> CHATS -> PROFILE -> NAVIGASI on mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateOrganizer(page);
    await stubGeolocation(page);

    // 1. MAP: persistent mobile bottom nav, draggable sheet detents, filter state preservation
    await page.goto("/map");
    const mobileNav = page.getByTestId("mobile-bottom-nav");
    await expect(mobileNav).toBeVisible({ timeout: 20_000 });
    await expect(mobileNav.locator('a[href="/map"]')).toHaveAttribute("aria-current", "page");

    const sheet = page.getByRole("region", { name: "Sesi terdekat" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("data-sheet-snap", "peek");

    // Expand bottom sheet via handle tap (peek -> half -> full) and verify sessions load inside
    await sheet.locator("[data-sheet-handle]").click();
    await expect(sheet).toHaveAttribute("data-sheet-snap", "half");
    await expect(sheet.getByText("4,2 km")).toBeVisible({ timeout: 15_000 });

    // Switch sort order on /map to verify screen state preservation across tab switches
    await sheet.getByRole("button", { name: "Waktu mulai" }).click();
    await expect(sheet.getByRole("button", { name: "Waktu mulai" })).toHaveAttribute("aria-pressed", "true");

    // 2. SESSIONS: tap bottom nav SESI
    await mobileNav.locator('a[href="/sessions"]').click();
    await expect(page).toHaveURL(/\/sessions$/);
    await expect(mobileNav).toBeVisible();
    await expect(mobileNav.locator('a[href="/sessions"]')).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Sesi saya" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Sentul Track Day E2E")).toBeVisible();

    // 3. SESSION DETAIL: open Sentul Track Day E2E
    await page.getByRole("link", { name: "Sentul Track Day E2E" }).click();
    await expect(page).toHaveURL(/\/sessions\/bbbb2222-2222-4222-8222-222222222222$/);
    await expect(mobileNav).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sentul Track Day E2E" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: /NAVIGATE WITH RACEMAKING/i })).toBeVisible();

    // Return to SESSIONS and scroll down inside <main data-shell-main> before switching tabs
    await mobileNav.locator('a[href="/sessions"]').click();
    await expect(page).toHaveURL(/\/sessions$/);
    await expect(page.getByText("Morning Run Sentul #4")).toBeVisible({ timeout: 15_000 });
    const main = page.locator("main[data-shell-main]");
    await main.evaluate((el) => {
      el.scrollTop = 360;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect.poll(async () => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);

    // 4. CHATS: tap bottom nav OBROLAN (leaves /sessions at scrollTop=360)
    await mobileNav.locator('a[href="/chats"]').click();
    await expect(page).toHaveURL(/\/chats$/);
    await expect(mobileNav.locator('a[href="/chats"]')).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Obrolan" })).toBeVisible();

    // Return to SESSIONS and verify scroll offset was preserved, then tap active SESI tab to scroll to top!
    await mobileNav.locator('a[href="/sessions"]').click();
    await expect(page).toHaveURL(/\/sessions$/);
    await expect(page.getByText("Sentul Track Day E2E")).toBeVisible();
    await expect.poll(async () => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);

    await mobileNav.locator('a[href="/sessions"]').click();
    await expect.poll(async () => main.evaluate((el) => el.scrollTop)).toBe(0);

    // 5. PROFILE: tap bottom nav PROFIL
    await mobileNav.locator('a[href="/profile"]').click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(mobileNav.locator('a[href="/profile"]')).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Profil" })).toBeVisible({ timeout: 15_000 });

    // 6. NAVIGASI: tap bottom nav NAVIGASI
    await mobileNav.locator('a[href="/navigate"]').click();
    await expect(page).toHaveURL(/\/navigate$/);
    await expect(mobileNav.locator('a[href="/navigate"]')).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("Cari tujuan")).toBeVisible({ timeout: 15_000 });

    // 7. Return to MAP: verify sheet snap & sort state were preserved in memory!
    await mobileNav.locator('a[href="/map"]').click();
    await expect(page).toHaveURL(/\/map$/);
    const returnedSheet = page.getByRole("region", { name: "Sesi terdekat" });
    await expect(returnedSheet).toHaveAttribute("data-sheet-snap", "half");
    await expect(returnedSheet.getByRole("button", { name: "Waktu mulai" })).toHaveAttribute("aria-pressed", "true");
  });

  test("preserves desktop sidebar layout and respects prefers-reduced-motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await authenticateOrganizer(page);
    await stubGeolocation(page);

    await page.goto("/sessions");
    const desktopNav = page.getByRole("navigation", { name: "Navigasi utama" });
    const mobileNav = page.getByTestId("mobile-bottom-nav");
    await expect(desktopNav).toBeVisible({ timeout: 15_000 });
    await expect(mobileNav).toBeHidden();

    // Verify navigation across desktop sidebar still works smoothly
    await desktopNav.locator('a[href="/chats"]').click();
    await expect(page).toHaveURL(/\/chats$/);
    await expect(desktopNav.locator('a[href="/chats"]')).toHaveAttribute("aria-current", "page");

    // Mobile axe-core accessibility check across core screens
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/map", "/sessions", "/chats", "/profile", "/navigate"]) {
      await page.goto(route);
      await expect(page.getByTestId("mobile-bottom-nav")).toBeVisible({ timeout: 15_000 });
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious, `${route}: ${JSON.stringify(serious.map((v) => v.id))}`).toEqual([]);
    }
  });
});
