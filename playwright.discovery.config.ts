import { defineConfig } from "@playwright/test";

// Discovery e2e: runs against its own dev server on :3100 with env pointing at a Supabase URL and a map style that the specs
// intercept in the browser. Nothing here talks to a real backend or provider, and no database is read or written.
const PORT = 3100;
export default defineConfig({
  testDir: "e2e-discovery",
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } },
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/map`,
    reuseExistingServer: false, // never attach to someone else's server: its env could point at a real project
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54399",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-placeholder-not-a-secret",
      NEXT_PUBLIC_MAP_STYLE_URL: "https://map.e2e.test/style.json",
      NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
    },
  },
});
