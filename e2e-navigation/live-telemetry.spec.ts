import { test, expect, type Page } from "@playwright/test";

const SESSION_PARTICIPANT_RIDE = "aaaa1111-1111-4111-8111-111111111111";

async function authenticateNavRole(
  page: Page,
  token: "participant-token" | "organizer-token" | "outsider-token",
) {
  const userIds = {
    "participant-token": "11111111-aaaa-4111-8111-111111111111",
    "organizer-token": "22222222-bbbb-4222-8222-222222222222",
    "outsider-token": "33333333-cccc-4333-8333-333333333333",
  };
  const sessionPayload = JSON.stringify({
    access_token: token,
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4_000_000_000,
    user: {
      id: userIds[token],
      aud: "authenticated",
      role: "authenticated",
      email: `${token}@e2e.test`,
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

async function installControllableGps(
  page: Page,
  initialFix?: { lat: number; lng: number; speed?: number; heading?: number; accuracy?: number },
) {
  await page.addInitScript(
    ({ init }) => {
      let nextId = 1;
      const watchers = new Map<number, { ok: PositionCallback; err?: PositionErrorCallback | null }>();

      const makePosition = (fix: {
        lat: number;
        lng: number;
        speed?: number;
        heading?: number;
        accuracy?: number;
      }) => ({
        timestamp: Date.now(),
        coords: {
          latitude: fix.lat,
          longitude: fix.lng,
          accuracy: fix.accuracy ?? 6,
          altitude: null,
          altitudeAccuracy: null,
          heading: fix.heading ?? 90,
          speed: fix.speed ?? 12,
          toJSON() {
            return this;
          },
        },
        toJSON() {
          return this;
        },
      });

      const geoMock = {
        watchPosition(ok: PositionCallback, err?: PositionErrorCallback | null) {
          const id = nextId++;
          watchers.set(id, { ok, err });
          if (init) {
            setTimeout(() => {
              if (watchers.has(id)) ok(makePosition(init) as unknown as GeolocationPosition);
            }, 25);
          }
          return id;
        },
        clearWatch(id: number) {
          watchers.delete(id);
        },
        getCurrentPosition(ok: PositionCallback) {
          if (init) ok(makePosition(init) as unknown as GeolocationPosition);
        },
      };

      Object.defineProperty(navigator, "geolocation", { value: geoMock, configurable: true });
      Object.defineProperty(navigator, "wakeLock", {
        value: {
          async request() {
            return {
              released: false,
              addEventListener() {},
              async release() {},
            };
          },
        },
        configurable: true,
      });

      (window as unknown as Record<string, unknown>).__pushE2eGps = (fix: {
        lat: number;
        lng: number;
        speed?: number;
        heading?: number;
        accuracy?: number;
      }) => {
        const pos = makePosition(fix) as unknown as GeolocationPosition;
        for (const w of watchers.values()) w.ok(pos);
      };
    },
    { init: initialFix ?? null },
  );
}

test.describe("Live Session Tracking & Drive Telemetry E2E", () => {
  test("authorized participant sees opt-in live sharing OFF by default, inspects teammate Garage vehicle in roster, toggles sharing, and outsider is blocked", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateNavRole(page, "participant-token");
    await installControllableGps(page);

    const upserts: unknown[] = [];
    const stops: unknown[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/rest/v1/rpc/upsert_live_location")) upserts.push(req.postDataJSON());
      if (req.url().includes("/rest/v1/rpc/stop_live_location")) stops.push(req.postDataJSON());
    });

    await page.goto(`/navigate?session=${SESSION_PARTICIPANT_RIDE}`);

    const shareToggle = page.getByTestId("live-sharing-toggle");
    await expect(shareToggle).toBeVisible({ timeout: 15_000 });
    await expect(shareToggle).toHaveAttribute("aria-pressed", "false");
    expect(upserts).toHaveLength(0);

    // Open live roster and tap sharing teammate to view their Garage vehicle snapshot
    await page.getByTestId("live-roster-toggle").click();
    const teammateBtn = page.getByRole("button", { name: /Budi Rider/i });
    await expect(teammateBtn).toBeVisible();
    await teammateBtn.click();
    await expect(page.getByText(/2024 Kawasaki ZX-25R/i)).toBeVisible();

    // Explicitly opt-in to sharing and emit a fresh raw GPS fix
    await shareToggle.click();
    await expect(shareToggle).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      (window as unknown as { __pushE2eGps: (f: Record<string, number>) => void }).__pushE2eGps({
        lat: -6.535,
        lng: 106.851,
        speed: 14,
        heading: 90,
        accuracy: 6,
      });
    });
    await expect.poll(() => upserts.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);

    // Toggle sharing OFF and verify server stop RPC fires
    await shareToggle.click();
    await expect(shareToggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => stops.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);

    // Outsider cannot access the session or live roster
    await authenticateNavRole(page, "outsider-token");
    await page.goto(`/navigate?session=${SESSION_PARTICIPANT_RIDE}`);
    await expect(page.getByText(/Akses tujuan sesi tidak tersedia/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("live-sharing-toggle")).toHaveCount(0);
    await expect(page.getByTestId("live-roster-toggle")).toHaveCount(0);
  });

  test("Drive Telemetry: starts on explicit Start, swaps Stop for Finish on approach, never auto-finishes, saves summary, and appears in Drive History", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateNavRole(page, "participant-token");
    await installControllableGps(page, {
      lat: -6.535,
      lng: 106.85,
      speed: 0,
      heading: 90,
      accuracy: 5,
    });

    await page.goto("/navigate");

    // Search destination and select Sentul
    const searchInput = page.getByRole("textbox", { name: /Cari tujuan/i });
    await expect(searchInput).toBeVisible({ timeout: 15_000 });
    await searchInput.fill("Sentul");
    await page.getByRole("button", { name: /^CARI$/i }).click();
    await page.getByRole("button", { name: /Sirkuit Internasional Sentul/i }).first().click();

    await expect(page.getByTestId("preview-distance")).toBeVisible({ timeout: 15_000 });

    // Start explicit drive
    await page.getByRole("button", { name: /MULAI NAVIGASI/i }).click();
    await expect(page.getByTestId("nav-telemetry-recording-badge")).toBeVisible();
    await expect(page.getByRole("button", { name: /Hentikan/i })).toBeVisible();
    await expect(page.getByTestId("nav-finish-drive")).toHaveCount(0);

    // Move plausibly along ROUTE_INITIAL in ~70m steps (mid-route >150m away still shows Stop)
    const midRouteSteps = [
      { lat: -6.535, lng: 106.8506, speed: 15, heading: 90, accuracy: 6 },
      { lat: -6.535, lng: 106.8512, speed: 16, heading: 90, accuracy: 6 },
      { lat: -6.535, lng: 106.8518, speed: 17, heading: 90, accuracy: 6 },
      { lat: -6.535, lng: 106.8525, speed: 18, heading: 90, accuracy: 6 },
    ];
    for (const step of midRouteSteps) {
      await page.evaluate((pt) => {
        (window as unknown as { __pushE2eGps: (f: Record<string, number>) => void }).__pushE2eGps(pt);
      }, step);
    }
    await expect(page.getByRole("button", { name: /Hentikan/i })).toBeVisible();
    await expect(page.getByTestId("nav-finish-drive")).toHaveCount(0);

    // Continue along route toward Sentul until within ~110m of destination (-6.531, 106.855): Finish replaces Stop
    const approachSteps = [
      { lat: -6.535, lng: 106.8532, speed: 16, heading: 90, accuracy: 5 },
      { lat: -6.535, lng: 106.8539, speed: 16, heading: 90, accuracy: 5 },
      { lat: -6.535, lng: 106.8545, speed: 14, heading: 90, accuracy: 5 },
      { lat: -6.535, lng: 106.855, speed: 10, heading: 45, accuracy: 5 },
      { lat: -6.5344, lng: 106.855, speed: 14, heading: 0, accuracy: 5 },
      { lat: -6.5338, lng: 106.855, speed: 15, heading: 0, accuracy: 5 },
      { lat: -6.5332, lng: 106.855, speed: 15, heading: 0, accuracy: 5 },
      { lat: -6.5326, lng: 106.855, speed: 14, heading: 0, accuracy: 5 },
      { lat: -6.532, lng: 106.855, speed: 13, heading: 0, accuracy: 5 },
      { lat: -6.5314, lng: 106.855, speed: 12, heading: 0, accuracy: 5 },
      { lat: -6.531, lng: 106.855, speed: 10, heading: 0, accuracy: 5 },
    ];
    for (const step of approachSteps) {
      await page.evaluate((pt) => {
        (window as unknown as { __pushE2eGps: (f: Record<string, number>) => void }).__pushE2eGps(pt);
      }, step);
    }
    await expect(page.getByTestId("nav-finish-drive")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Hentikan/i })).toHaveCount(0);

    // Reach destination: Finish is NEVER automatic
    const finalSteps = [
      { lat: -6.5305, lng: 106.855, speed: 6, heading: 0, accuracy: 5 },
      { lat: -6.53, lng: 106.855, speed: 1, heading: 0, accuracy: 5 },
    ];
    for (const step of finalSteps) {
      await page.evaluate((pt) => {
        (window as unknown as { __pushE2eGps: (f: Record<string, number>) => void }).__pushE2eGps(pt);
      }, step);
    }
    await expect(page.getByTestId("drive-summary-modal")).toHaveCount(0);

    // Explicitly trigger Finish -> Drive Summary Modal opens and persists
    await page.getByTestId("nav-finish-drive").click();
    const modal = page.getByTestId("drive-summary-modal");
    await expect(modal).toBeVisible({ timeout: 10_000 });
    await expect(modal.locator('a[href^="/drives/"]')).toBeVisible({ timeout: 10_000 });

    // Open saved Drive History page and verify drive appears
    await page.goto("/drives");
    await expect(page.getByText(/Sirkuit Internasional Sentul/i).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
