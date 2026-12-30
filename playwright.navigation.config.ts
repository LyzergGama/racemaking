import { defineConfig } from "@playwright/test";

// Full-stack In-App GPS Navigation & Global Place Search E2E:
// Runs an isolated local OSRM + MapTiler + Photon mock server (:54397) + dedicated Next.js dev server (:3102)
// so tests exercise the REAL Next.js API handlers (/api/places/search, /api/navigation/search & /api/navigation/route),
// REAL MapTilerGeocodingProvider -> PhotonProvider automatic fallback, REAL OsrmRoutingProvider, and REAL MapLibre + HUD.
const APP_PORT = 3102;
const MOCK_PORT = 54397;

export default defineConfig({
  testDir: "e2e-navigation",
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    trace: "retain-on-failure",
    launchOptions: {
      args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    },
  },
  webServer: [
    {
      command: "node e2e-navigation/mock-providers.mjs",
      url: `http://127.0.0.1:${MOCK_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: { MOCK_NAV_PORT: String(MOCK_PORT) },
    },
    {
      command: `npx next dev -p ${APP_PORT}`,
      url: `http://localhost:${APP_PORT}/navigate`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-nav-mock-anon-key",
        NEXT_PUBLIC_MAP_STYLE_URL: `http://127.0.0.1:${MOCK_PORT}/style.json`,
        NAVIGATION_ROUTING_PROVIDER: "osrm",
        NAVIGATION_ROUTING_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        NAVIGATION_OSRM_MOTORCYCLE_PROFILE: "motorcycle",
        NAVIGATION_OSRM_SUPPORTS_EXCLUDE: "true",
        MAPTILER_API_KEY: "e2e-maptiler-test-key",
        MAPTILER_GEOCODING_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
        PHOTON_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
      },
    },
  ],
});
