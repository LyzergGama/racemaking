import { test, expect } from "@playwright/test";
test("map screen loads with fixed 100 km discovery controls and no dead search bar", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByText("RADIUS 100 KM")).toBeVisible();
  await expect(page.getByRole("button", { name: /Filter/ })).toBeVisible();
  await expect(page.getByText("Cari lokasi")).toHaveCount(0);
});
