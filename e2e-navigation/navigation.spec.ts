import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function authenticateNavRole(page: Page, token: "participant-token" | "organizer-token" | "outsider-token") {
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

const SESSION_PARTICIPANT_RIDE = "aaaa1111-1111-4111-8111-111111111111";
const SESSION_ORGANIZER_COMPETE = "bbbb2222-2222-4222-8222-222222222222";
const SESSION_MISSING_DEST = "cccc3333-3333-4333-8333-333333333333";

/**
 * Installs a controllable browser Geolocation + Screen Wake Lock test harness before page scripts run.
 * Allows pushing deterministic foreground GPS fixes (position, speed, heading, accuracy) or errors.
 */
async function installGpsHarness(
  page: Page,
  initialFix?: { lat: number; lng: number; speed?: number; heading?: number; accuracy?: number },
  initialErrorCode?: number,
) {
  await page.addInitScript(
    ({ init, errCode }) => {
      let nextId = 1;
      let watchCalls = 0;
      const watchers = new Map<number, { ok: PositionCallback; err?: PositionErrorCallback | null }>();
      const wakeReleases: number[] = [];

      const makePosition = (fix: { lat: number; lng: number; speed?: number; heading?: number; accuracy?: number }) => ({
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

      const makeError = (code: number) =>
        ({
          code,
          message: "simulated gps error",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        }) as GeolocationPositionError;

      const geoMock = {
        watchPosition(ok: PositionCallback, err?: PositionErrorCallback | null) {
          watchCalls += 1;
          const id = nextId++;
          watchers.set(id, { ok, err });
          if (typeof errCode === "number") {
            setTimeout(() => {
              if (watchers.has(id)) err?.(makeError(errCode));
            }, 20);
          } else if (init) {
            setTimeout(() => {
              if (watchers.has(id)) ok(makePosition(init) as unknown as GeolocationPosition);
            }, 20);
          }
          return id;
        },
        clearWatch(id: number) {
          watchers.delete(id);
        },
        getCurrentPosition(ok: PositionCallback) {
          watchCalls += 1;
          if (init) ok(makePosition(init) as unknown as GeolocationPosition);
        },
      };

      Object.defineProperty(navigator, "geolocation", { value: geoMock, configurable: true });
      Object.defineProperty(navigator, "wakeLock", {
        value: {
          async request() {
            return {
              async release() {
                wakeReleases.push(Date.now());
              },
            };
          },
        },
        configurable: true,
      });

      const win = window as unknown as {
        __navPushFix: (fix: { lat: number; lng: number; speed?: number; heading?: number; accuracy?: number }) => void;
        __navPushError: (code: number) => void;
        __navWakeReleaseCount: () => number;
        __navWatchCallCount: () => number;
      };

      win.__navPushFix = (fix) => {
        const pos = makePosition(fix) as unknown as GeolocationPosition;
        for (const w of watchers.values()) w.ok(pos);
      };
      win.__navPushError = (code) => {
        const err = makeError(code);
        for (const w of watchers.values()) w.err?.(err);
      };
      win.__navWakeReleaseCount = () => wakeReleases.length;
      win.__navWatchCallCount = () => watchCalls;
    },
    { init: initialFix ?? null, errCode: initialErrorCode ?? null },
  );
}

test.describe("In-App GPS Navigation (Full-Stack E2E)", () => {
  test("serves /navigate with Cache-Control: no-store and passes WCAG 2A/2AA axe-core", async ({ page }) => {
    await installGpsHarness(page, { lat: -6.535, lng: 106.85 });
    const res = await page.goto("/navigate");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["cache-control"] ?? "").toContain("no-store");

    await expect(page.getByText("NAVIGASI GPS", { exact: true })).toBeVisible();
    await expect(page.getByText(/GPS ±6 m/)).toBeVisible();

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious, JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.length })))).toEqual([]);
  });

  test("executes full journey: search, route preview, turn-by-turn HUD, automatic rerouting, and arrival", async ({
    page,
  }) => {
    await installGpsHarness(page, { lat: -6.535, lng: 106.85, speed: 12, heading: 90 });
    await page.goto("/navigate");
    await expect(page.getByText(/GPS ±6 m/)).toBeVisible();

    // 1. Search destination via real /api/navigation/search -> mock Photon
    await page.getByRole("textbox", { name: /Cari tujuan/i }).fill("Sentul");
    await page.getByRole("button", { name: /^CARI$/i }).click();
    const resultBtn = page.getByRole("button", { name: /Sirkuit Internasional Sentul/i });
    await expect(resultBtn).toBeVisible();
    await resultBtn.click();

    // 2. Verify route preview from real /api/navigation/route -> mock OSRM
    await expect(page.getByTestId("preview-distance")).toHaveText("1,1 km");
    await expect(page.getByTestId("preview-duration")).toHaveText("2 mnt");

    // Toggle Mobil mode and verify preview remains healthy
    await page.getByRole("button", { name: /^Mobil$/i }).click();
    await expect(page.getByTestId("preview-distance")).toHaveText("1,1 km");

    // 3. Start navigation -> Turn-by-Turn HUD + Speedometer + Wake Lock active
    await page.getByRole("button", { name: /MULAI NAVIGASI/i }).click();
    await expect(page.getByTestId("nav-maneuver-instruction")).toContainText("Belok kiri ke Jl. MH Thamrin");
    await expect(page.getByTestId("nav-speed-kmh")).toHaveText("43");
    await expect(page.getByText(/Layar tetap menyala/i)).toBeVisible();

    // Toggle Compass 3D <-> 2D
    const compassBtn = page.getByRole("button", { name: /Kompas/i });
    await expect(compassBtn).toContainText("3D");
    await compassBtn.click();
    await expect(compassBtn).toContainText("N↑");

    // 4. Advance plausibly along route (55 m step) -> smoothed speedometer increases
    await page.evaluate(() => {
      const push = (window as unknown as { __navPushFix: (f: object) => void }).__navPushFix;
      push({ lat: -6.535, lng: 106.8505, speed: 16, heading: 90 });
    });
    await expect(page.getByTestId("nav-speed-kmh")).toHaveText("53");

    // 4b. Inject single 1 km multipath teleport directly onto destination -> MUST be rejected (no false arrival!)
    await page.evaluate(() => {
      const push = (window as unknown as { __navPushFix: (f: object) => void }).__navPushFix;
      push({ lat: -6.53005, lng: 106.855, speed: 2, heading: 0 });
    });
    await expect(page.getByText("TIBA DI TUJUAN", { exact: true })).toHaveCount(0);

    // 5. Deviate ~200 m south off-route across 6 coherent fixes (simulating realistic turn off-route + recovery) -> automatic rerouting to ROUTE_REROUTED!
    const offRouteSteps = [
      { lat: -6.5356, lng: 106.8508 },
      { lat: -6.5362, lng: 106.8514 },
      { lat: -6.5368, lng: 106.8520 },
      { lat: -6.5368, lng: 106.8524 },
      { lat: -6.5368, lng: 106.8526 },
      { lat: -6.5368, lng: 106.8528 },
    ];
    for (const pt of offRouteSteps) {
      await page.evaluate((p) => {
        (window as unknown as { __navPushFix: (f: object) => void }).__navPushFix({
          lat: p.lat,
          lng: p.lng,
          speed: 12,
          heading: 180,
        });
      }, pt);
    }

    await expect(page.getByTestId("nav-maneuver-instruction")).toContainText("Belok kanan ke Jl. Baru Sirkuit", {
      timeout: 8000,
    });

    // 6. Drive plausibly along rerouted path in ~70 m increments to destination -> Arrival confirmation + Wake Lock released
    const approachSteps = [
      { lat: -6.5368, lng: 106.8535, heading: 90, speed: 12 },
      { lat: -6.5368, lng: 106.8543, heading: 90, speed: 12 },
      { lat: -6.5368, lng: 106.855, heading: 90, speed: 10 },
      { lat: -6.5362, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5356, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.535, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5344, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5338, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5332, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5326, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.532, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5314, lng: 106.855, heading: 0, speed: 12 },
      { lat: -6.5308, lng: 106.855, heading: 0, speed: 8 },
      { lat: -6.5303, lng: 106.855, heading: 0, speed: 5 },
      { lat: -6.53005, lng: 106.855, heading: 0, speed: 2 },
    ];
    for (const pt of approachSteps) {
      await page.evaluate((p) => {
        (window as unknown as { __navPushFix: (f: object) => void }).__navPushFix(p);
      }, pt);
    }

    await expect(page.getByText("TIBA DI TUJUAN", { exact: true })).toBeVisible();
    const releases = await page.evaluate(() =>
      (window as unknown as { __navWakeReleaseCount: () => number }).__navWakeReleaseCount(),
    );
    expect(releases).toBeGreaterThanOrEqual(1);

    await page.getByRole("button", { name: /SELESAI/i }).click();
    await expect(page.getByRole("textbox", { name: /Cari tujuan/i })).toBeVisible();
  });

  test("supports direct coordinate input, Stop vs Cancel, and GPS permission denial state", async ({ page }) => {
    await installGpsHarness(page, { lat: -6.535, lng: 106.85 });
    await page.goto("/navigate");
    await expect(page.getByText(/GPS ±6 m/)).toBeVisible();

    // Direct coordinate entry works instantly via /api/navigation/search local parser
    await page.getByRole("textbox", { name: /Cari tujuan/i }).fill("-6.53000, 106.85500");
    await page.getByRole("button", { name: /^CARI$/i }).click();
    await page.getByRole("button", { name: /-6\.53000, 106\.85500/ }).click();
    await expect(page.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeVisible();

    // Start -> Stop returns to preview -> Cancel returns to idle
    await page.getByRole("button", { name: /MULAI NAVIGASI/i }).click();
    await page.getByRole("button", { name: /Hentikan/i }).click();
    await expect(page.getByRole("button", { name: /MULAI NAVIGASI/i })).toBeVisible();

    await page.getByRole("button", { name: /MULAI NAVIGASI/i }).click();
    await page.getByRole("button", { name: /^Batal$/i }).click();
    await expect(page.getByRole("textbox", { name: /Cari tujuan/i })).toBeVisible();

    // Simulate GPS permission denial
    await page.evaluate(() => {
      (window as unknown as { __navPushError: (c: number) => void }).__navPushError(1);
    });
    await expect(
      page.getByRole("region", { name: "Pencarian tujuan navigasi" }).getByRole("alert"),
    ).toContainText(/Izin GPS ditolak/i);
  });

  test("authorized participant launches built-in RIDE navigation from /sessions/joined/[id] with zero URL coords and explicit GPS start", async ({
    page,
  }) => {
    await authenticateNavRole(page, "participant-token");
    await installGpsHarness(page, { lat: -6.535, lng: 106.85, speed: 12, heading: 90 });

    await page.goto(`/sessions/joined/${SESSION_PARTICIPANT_RIDE}`);

    // Both buttons exist: primary NAVIGATE WITH RACEMAKING + secondary Google Maps fallback
    const navBtn = page.getByRole("link", { name: /NAVIGATE WITH RACEMAKING/i });
    const gmapsBtn = page.getByRole("link", { name: /Buka arah di Google Maps/i });
    await expect(navBtn).toBeVisible();
    await expect(gmapsBtn).toBeVisible();
    await expect(navBtn).toHaveAttribute("href", `/navigate?session=${SESSION_PARTICIPANT_RIDE}`);
    await expect(gmapsBtn).toHaveAttribute("href", /google\.com\/maps\/dir/);

    // Zero GPS calls on session detail page
    expect(await page.evaluate(() => (window as unknown as { __navWatchCallCount: () => number }).__navWatchCallCount())).toBe(0);

    // Click primary built-in navigation button -> lands on /navigate?session=<uuid> (zero coords in URL)
    await navBtn.click();
    await page.waitForURL(`/navigate?session=${SESSION_PARTICIPANT_RIDE}`);
    expect(page.url()).not.toContain("-6.812345");
    expect(page.url()).not.toContain("107.619876");

    // Preloaded destination visible, GPS MUST NOT be auto-activated!
    await expect(page.getByText(/TUJUAN SESI · TITIK TEMU PRESISI/i)).toBeVisible();
    await expect(page.getByText("Night Convoy Sentul · Rest Area Sentul")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __navWatchCallCount: () => number }).__navWatchCallCount())).toBe(0);

    // User explicitly activates GPS -> route calculates to exact preloaded session destination -> user explicitly clicks MULAI NAVIGASI
    const routeReqPromise = page.waitForRequest(
      (req) => req.url().endsWith("/api/navigation/route") && req.method() === "POST",
    );
    await page.getByRole("button", { name: /AKTIFKAN GPS & HITUNG RUTE/i }).click();
    const routeReq = await routeReqPromise;
    const routeReqBody = routeReq.postDataJSON() as { destination: { lat: number; lng: number } };
    expect(routeReqBody.destination).toEqual({ lat: -6.812345, lng: 107.619876 });
    await expect(page.getByTestId("preview-distance")).toHaveText("1,1 km");
    await page.getByRole("button", { name: /MULAI NAVIGASI/i }).click();
    await expect(page.getByTestId("nav-maneuver-instruction")).toContainText("Belok kiri ke Jl. MH Thamrin");
  });

  test("organizer launches built-in COMPETE venue navigation from /sessions/[id] and handles GPS denial cleanly", async ({
    page,
  }) => {
    await authenticateNavRole(page, "organizer-token");
    await installGpsHarness(page, undefined, 1); // simulate PERMISSION_DENIED once activated

    await page.goto(`/sessions/${SESSION_ORGANIZER_COMPETE}`);
    const navBtn = page.getByRole("link", { name: /NAVIGATE WITH RACEMAKING/i });
    const gmapsBtn = page.getByRole("link", { name: /Buka arah di Google Maps/i });
    await expect(navBtn).toBeVisible();
    await expect(gmapsBtn).toBeVisible();

    await navBtn.click();
    await page.waitForURL(`/navigate?session=${SESSION_ORGANIZER_COMPETE}`);
    await expect(page.getByText(/TUJUAN SESI · VENUE TERVERIFIKASI/i)).toBeVisible();
    await expect(page.getByText("Sirkuit Internasional Sentul · Sentul Track Day E2E")).toBeVisible();

    // Still zero GPS activation before explicit click
    expect(await page.evaluate(() => (window as unknown as { __navWatchCallCount: () => number }).__navWatchCallCount())).toBe(0);

    // Explicit click -> denied -> clear alert & retry control
    await page.getByRole("button", { name: /AKTIFKAN GPS & HITUNG RUTE/i }).click();
    const previewAlert = page.getByRole("region", { name: "Pratinjau rute" }).getByRole("alert");
    await expect(previewAlert).toContainText(/Izin GPS ditolak/i);
    await expect(previewAlert.getByRole("button", { name: /Coba lagi GPS/i })).toBeVisible();
  });

  test("blocks unauthorized users and reports missing session destination without leaking coordinates or activating GPS", async ({
    page,
  }) => {
    // 1. Unauthorized user attempting to open participant RIDE session
    await authenticateNavRole(page, "outsider-token");
    await installGpsHarness(page, { lat: -6.535, lng: 106.85 });

    const searchRegion = page.getByRole("region", { name: "Pencarian tujuan navigasi" });
    const unauthRes = await page.goto(`/navigate?session=${SESSION_PARTICIPANT_RIDE}`);
    expect(unauthRes?.status()).toBe(200);
    expect(unauthRes?.headers()["cache-control"] ?? "").toContain("no-store");
    await expect(searchRegion.getByRole("alert")).toContainText(/Akses tujuan sesi tidak tersedia/i);
    const bodyHtml = await page.content();
    expect(bodyHtml).not.toContain("-6.812345");
    expect(bodyHtml).not.toContain("107.619876");
    expect(bodyHtml).not.toContain("Night Convoy Sentul");
    expect(await page.evaluate(() => (window as unknown as { __navWatchCallCount: () => number }).__navWatchCallCount())).toBe(0);

    // 2. Organizer opening session with missing destination
    await authenticateNavRole(page, "organizer-token");
    await page.goto(`/navigate?session=${SESSION_MISSING_DEST}`);
    await expect(searchRegion.getByRole("alert")).toContainText(/Tujuan sesi belum tersedia/i);
    expect(await page.evaluate(() => (window as unknown as { __navWatchCallCount: () => number }).__navWatchCallCount())).toBe(0);
  });
});
