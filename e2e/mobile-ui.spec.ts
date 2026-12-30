import { test, expect } from "@playwright/test";

test.describe("Mobile & desktop shell responsiveness", () => {
  test("mobile bottom navigation and draggable discovery sheet work cleanly on 390x844", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/map");

    const mobileNav = page.getByTestId("mobile-bottom-nav");
    await expect(mobileNav).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Navigasi utama" })).toBeHidden();

    const sheet = page.getByRole("region", { name: "Sesi terdekat" });
    await expect(sheet).toHaveAttribute("data-sheet-snap", "peek");

    const handle = sheet.locator("[data-sheet-handle]");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet-snap", "half");
    await handle.click();
    await expect(sheet).toHaveAttribute("data-sheet-snap", "full");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveAttribute("data-sheet-snap", "peek");

    // Navigate from MAP -> NAVIGASI via persistent mobile bottom bar
    await mobileNav.locator('a[href="/navigate"]').click();
    await expect(page).toHaveURL(/\/navigate$/);
    await expect(mobileNav.locator('a[href="/navigate"]')).toHaveAttribute("aria-current", "page");
  });

  test("desktop layout shows persistent sidebar and hides mobile bottom nav", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/map");

    await expect(page.getByRole("navigation", { name: "Navigasi utama" })).toBeVisible();
    await expect(page.getByTestId("mobile-bottom-nav")).toBeHidden();
  });
});
