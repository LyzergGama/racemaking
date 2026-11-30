import { test, expect } from "@playwright/test";
test("keyboard reaches navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/map");
  await page.keyboard.press("Tab");
  await expect(page.locator("a:focus")).toBeVisible();
});
