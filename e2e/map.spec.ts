import { test, expect } from "@playwright/test";
// Passes when the provider is configured (canvas renders) or when the "not configured" notice is shown.
test("map renders a canvas or a clear not-configured notice", async ({ page }) => {
  await page.goto("/map");
  await expect(page.locator(".maplibregl-canvas").or(page.getByText("Peta belum dikonfigurasi"))).toBeVisible({ timeout: 20000 });
});
