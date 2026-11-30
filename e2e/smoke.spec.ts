import { test, expect } from "@playwright/test";
test("map placeholder loads and is labeled", async ({ page }) => {
  await page.goto("/map");
  await expect(page.getByText("PLACEHOLDER").first()).toBeVisible();
});
