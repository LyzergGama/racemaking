import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const MOCK_API = "http://127.0.0.1:54398";
const SESSION_ID = "88888888-8888-4888-8888-888888888888";
const VEHICLE_ID = "55555555-5555-4555-8555-555555555555";

async function authenticateContext(page: Page) {
  const sessionPayload = JSON.stringify({
    access_token: "e2e-access-token",
    refresh_token: "e2e-refresh-token",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 4_000_000_000,
    user: {
      id: "44444444-4444-4444-8444-444444444444",
      aud: "authenticated",
      role: "authenticated",
      email: "rider@e2e.test",
    },
  });
  // @supabase/ssr derives storage key `sb-<first-host-label>-auth-token` for http://127.0.0.1:54398 -> sb-127-auth-token
  const encoded = `base64-${Buffer.from(sessionPayload).toString("base64url")}`;
  await page.context().addCookies([
    {
      name: "sb-127-auth-token",
      value: encoded,
      url: "http://localhost:3101",
    },
  ]);
}

async function installControllableWatchGps(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __rmWatchCb: PositionCallback | null;
      __rmWatchErr: PositionErrorCallback | null;
      __rmWatchCount: number;
      __rmClearCount: number;
      __rmFakeNowOffsetMs: number;
      __rmPushFix: (lat: number, lng: number, acc: number, deltaMs: number) => void;
    };
    w.__rmWatchCb = null;
    w.__rmWatchErr = null;
    w.__rmWatchCount = 0;
    w.__rmClearCount = 0;
    w.__rmFakeNowOffsetMs = 0;

    const realPerfNow = performance.now.bind(performance);
    Object.defineProperty(performance, "now", {
      value: () => realPerfNow() + w.__rmFakeNowOffsetMs,
      configurable: true,
    });

    w.__rmPushFix = (lat: number, lng: number, acc: number, deltaMs: number) => {
      w.__rmFakeNowOffsetMs += deltaMs;
      w.__rmWatchCb?.({
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: acc,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: 1735000000000 + w.__rmFakeNowOffsetMs,
        toJSON: () => ({}),
      } as GeolocationPosition);
    };

    const geo = {
      getCurrentPosition() {},
      watchPosition(ok: PositionCallback, err?: PositionErrorCallback | null) {
        w.__rmWatchCount += 1;
        w.__rmWatchCb = ok;
        w.__rmWatchErr = err ?? null;
        return 7;
      },
      clearWatch() {
        w.__rmClearCount += 1;
        w.__rmWatchCb = null;
      },
    };
    Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
  });
}

function squarePoint(uRaw: number): [number, number] {
  const f = (((0.125 + uRaw) % 1) + 1) % 1;
  const seg = f * 4;
  if (seg < 1) return [106.845 + seg * 0.01, -6.535];
  if (seg < 2) return [106.855, -6.535 + (seg - 1) * 0.01];
  if (seg < 3) return [106.855 - (seg - 2) * 0.01, -6.525];
  return [106.845, -6.525 - (seg - 3) * 0.01];
}

async function driveOneSquareLap(page: Page, includeStartLeadIn: boolean, acc = 5) {
  const pts: Array<[number, number, number, number]> = [];
  const startK = includeStartLeadIn ? 0 : 2;
  for (let k = startK; k <= 120; k += 1) {
    const u = -0.004 + (k / 120) * 1.008;
    const [lng, lat] = squarePoint(u);
    pts.push([lat, lng, acc, 1000]);
  }
  await page.evaluate((fixes) => {
    const push = (window as unknown as { __rmPushFix: (la: number, ln: number, a: number, d: number) => void }).__rmPushFix;
    for (const [lat, lng, a, dt] of fixes) {
      push(lat, lng, a, dt);
    }
  }, pts);
}

test.describe("Phase 8 RACE timing end-to-end flow", () => {
  test.beforeEach(async ({ request }) => {
    await request.post(`${MOCK_API}/__e2e/reset`);
  });

  test("arm online, complete continuous valid + offline-queued rejected laps, verify anonymous post-end results and a11y", async ({
    page,
    request,
  }) => {
    await authenticateContext(page);
    await installControllableWatchGps(page);

    // 1. Live in_progress joined session renders timing HUD with private no-store header
    const liveRes = await page.goto(`/sessions/joined/${SESSION_ID}`);
    expect(liveRes?.status()).toBe(200);
    expect(liveRes?.headers()["cache-control"]).toContain("no-store");

    await expect(page.getByTestId("race-timing-hud")).toBeVisible();
    await expect(page.getByText(/WEB · BELUM TERVERIFIKASI/)).toBeVisible();

    // GPS MUST NOT auto-start before rider explicitly arms timing
    const watchBeforeArm = await page.evaluate(() => (window as unknown as { __rmWatchCount: number }).__rmWatchCount);
    expect(watchBeforeArm).toBe(0);

    // Accessibility check on pre-grid HUD
    const a11yLive = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(a11yLive.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

    // 2. Select garage vehicle & arm online
    await page.getByLabel("Kendaraan garasi (opsional)").selectOption(VEHICLE_ID);
    await page.getByTestId("arm-timing-btn").click();
    await expect(page.getByTestId("timing-phase-badge")).toHaveText("SIAGA DI GARIS");

    // 3. Drive Lap 1 around closed circuit -> server validates as valid (1:59.048) & motion-locks stop button
    await driveOneSquareLap(page, true, 5);
    await expect(page.getByTestId("timing-phase-badge")).toHaveText("BERJALAN");
    await expect(page.getByTestId("best-lap-value")).toHaveText("1:59.048");
    await expect(page.getByTestId("motion-lock-banner")).toBeVisible();
    await expect(page.getByTestId("stop-timing-btn")).toBeDisabled();

    // 4. Simulate transient offline network error for Lap 2 -> packet queued in IndexedDB, then manual sync succeeds as rejected
    await request.post(`${MOCK_API}/__e2e/state`, { data: { failNextSubmitCount: 1 } });
    await driveOneSquareLap(page, false, 18);
    await expect(page.getByTestId("offline-queue-banner")).toBeVisible();

    await page.getByRole("button", { name: /Sinkronkan sekarang/i }).click();
    await expect(page.getByTestId("offline-queue-banner")).toHaveCount(0);
    await expect(page.getByText(/melebihi 15 m/i)).toBeVisible();

    // 5. Rider comes to a full stop -> Stop unlocks -> brief click does NOT stop, 1.5 s hold-to-stop finishes cleanly
    await page.evaluate(() => {
      const push = (window as unknown as { __rmPushFix: (la: number, ln: number, a: number, d: number) => void }).__rmPushFix;
      push(-6.535, 106.8501, 5, 2000);
      push(-6.535, 106.850101, 5, 2000);
    });
    const stopBtn = page.getByTestId("stop-timing-btn");
    await expect(stopBtn).toBeEnabled();
    // Single tap must NOT accidentally end run
    await stopBtn.click();
    await expect(page.getByTestId("timing-phase-badge")).toHaveText("BERJALAN");
    // Stationary 1.5 s hold-to-stop ends run cleanly
    const box = await stopBtn.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1650);
    await page.mouse.up();
    await expect(page.getByTestId("timing-phase-badge")).toHaveText("SELESAI");

    // 6. Session completes & passes ends_at -> /sessions/joined/[id] drops ALL private fields and links to anonymous results-only page
    await request.post(`${MOCK_API}/__e2e/state`, { data: { mode: "completed_expired" } });
    await page.goto(`/sessions/joined/${SESSION_ID}`);
    await expect(page.getByText("secret_org_name")).toHaveCount(0);
    await expect(page.getByText("Track Day Sentul E2E")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Buka papan hasil sesi/i })).toBeVisible();

    // 7. Dedicated results-only page /sessions/results/[id] stays readable post-ends_at & strictly preserves ADR 0014 A7 anonymity
    await page.getByRole("link", { name: /Buka papan hasil sesi/i }).click();
    await page.waitForURL(`**/sessions/results/${SESSION_ID}`);
    await expect(page.getByTestId("result-row-1")).toContainText("Peserta #1");
    await expect(page.getByTestId("result-row-1")).toContainText("1:47.143");
    await expect(page.getByTestId("result-row-2")).toContainText("Peserta #2");
    await expect(page.getByTestId("result-row-2")).toContainText("Kamu");
    await expect(page.getByTestId("result-row-2")).toContainText("1:59.048");
    await expect(page.getByText("secret_org_name")).toHaveCount(0);

    const a11yResults = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(a11yResults.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);

    // 8. Personal lap history /sessions/laps shows BOTH valid and rejected attempts with no-store header
    const lapsRes = await page.goto("/sessions/laps");
    expect(lapsRes?.status()).toBe(200);
    expect(lapsRes?.headers()["cache-control"]).toContain("no-store");
    await expect(page.getByTestId("personal-lap-history")).toBeVisible();
    await expect(page.getByText("1:59.048")).toBeVisible();
    await expect(page.getByText(/melebihi 15 m/i)).toBeVisible();

    const a11yLaps = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(a11yLaps.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  });
});
