import { test, expect } from "@playwright/test";
test("map screen loads", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByText("Cari lokasi")).toBeVisible();
});
