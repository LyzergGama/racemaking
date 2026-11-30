import { test } from "@playwright/test";
const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
for (const [name, viewport] of Object.entries(sizes)) {
  for (const path of ["map", "sessions", "create", "chats", "profile"]) {
    test(`shot ${name} ${path}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/${path}`);
      await page.screenshot({ path: `screenshots/${name}-${path}.png` });
    });
  }
}
