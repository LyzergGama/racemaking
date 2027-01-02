import { expect, test, type Page } from "@playwright/test";

const MOCK_BASE = "http://127.0.0.1:54397";
const SESSION_PARTICIPANT_RIDE = "aaaa1111-1111-4111-8111-111111111111";
const SESSION_ORGANIZER_COMPETE = "bbbb2222-2222-4222-8222-222222222222";

async function seedPhase9(mode: "off" | "org_pending" | "rider_approved") {
  const res = await fetch(`${MOCK_BASE}/__test/phase9/seed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}

async function authenticateRole(page: Page, token: "participant-token" | "organizer-token") {
  const userIds = {
    "participant-token": "11111111-aaaa-4111-8111-111111111111",
    "organizer-token": "22222222-bbbb-4222-8222-222222222222",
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

async function stubOneShotGps(page: Page, lat = -6.535, lng = 106.85) {
  await page.addInitScript(
    ({ lat: pLat, lng: pLng }) => {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition(ok: PositionCallback) {
            ok({
              timestamp: Date.now(),
              coords: {
                latitude: pLat,
                longitude: pLng,
                accuracy: 10,
                altitude: null,
                altitudeAccuracy: null,
                heading: null,
                speed: null,
                toJSON() {
                  return this;
                },
              },
              toJSON() {
                return this;
              },
            });
          },
          watchPosition() {
            return 1;
          },
          clearWatch() {},
        },
      });
    },
    { lat, lng },
  );
}

test.describe("Phase 9 — Session UX Revamp (Full Journey)", () => {
  test.afterEach(async () => {
    await seedPhase9("off");
  });

  test("Map 9-kind visual identity, type filters, map legend, and Quick Join popup with Garage vehicle selection", async ({
    page,
  }) => {
    await seedPhase9("off");
    await authenticateRole(page, "participant-token");
    await stubOneShotGps(page);

    await page.goto("/map");

    // 9-kind filter chips & map legend are immediately accessible
    const filterBar = page.getByTestId("map-session-type-filters");
    await expect(filterBar).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("map-legend-toggle").click();
    const legend = page.getByTestId("map-legend-panel");
    await expect(legend).toBeVisible();
    await expect(legend).toContainText("Track Day MULTIPLAYER");
    await expect(legend).toContainText("Touring");
    await expect(legend).toContainText("Premium Event");
    await page.getByTestId("map-legend-toggle").click();
    await expect(legend).toHaveCount(0);

    // At wide 100 km fitBounds zoom, closely spaced sessions cluster cleanly; tapping the cluster zooms in to reveal individual 9-kind markers!
    const clusterMarker = page.locator('button[data-cluster="true"]').first();
    const touringMarker = page.locator('button[data-session-kind="touring"]').first();
    await expect(clusterMarker.or(touringMarker)).toBeVisible({ timeout: 20_000 });
    if (await clusterMarker.isVisible()) {
      await clusterMarker.click();
    }

    // Tap the Touring session marker directly on the map -> opens compact native-style Quick Join popup
    await expect(touringMarker).toBeVisible({ timeout: 20_000 });
    await expect(touringMarker).toHaveAttribute("data-availability", "open");
    await touringMarker.click();

    const popup = page.getByTestId("map-quick-join-popup");
    await expect(popup).toBeVisible();
    await expect(popup).toContainText("Night Convoy Sentul");
    await expect(popup).toContainText("Touring");
    await expect(popup).toContainText("12 km");
    await expect(popup.getByTestId("quick-join-slots")).toContainText("11 / 15");
    await expect(popup.getByTestId("quick-join-organizer")).toContainText("Organizer E2E");
    await expect(popup).toContainText("Yamaha R25 (2023)");
    await expect(popup.getByRole("button", { name: "Minta gabung" })).toBeVisible();

    // Tapping session name expands full safe details without leaving /map
    await popup.getByTestId("quick-join-session-title").click();
    const details = popup.getByTestId("quick-join-full-details");
    await expect(details).toBeVisible();
    await expect(details).toContainText("Touring santai malam ke Sentul");
    await expect(details).toContainText("Helm full-face");

    // Filter by Track Day MULTIPLAYER hides Touring marker cleanly (zero extra sessions_nearby calls)
    await page.getByRole("button", { name: "Tutup pratinjau cepat" }).click();
    await filterBar.locator('button[data-filter-kind="track_day_multiplayer"]').click();
    await expect(page.locator('button[data-session-kind="touring"]')).toHaveCount(0);
    await expect(page.locator('button[data-session-kind="track_day_multiplayer"]')).toHaveCount(1);
  });

  test("Organizer notifications show requester + Garage vehicle, support direct Accept, and render stale notifications safely", async ({
    page,
  }) => {
    await seedPhase9("org_pending");
    await authenticateRole(page, "organizer-token");

    await page.goto("/sessions/notifications");

    await expect(page.getByText(/Budi Rider meminta bergabung ke Sentul Track Day E2E/)).toBeVisible();
    await expect(page.getByTestId("notification-vehicle-badge").first()).toContainText("Yamaha R25 (2023)");

    // Stale withdrawn notification renders resolved status with NO active accept button
    await expect(page.getByText("DITARIK PEMOHON")).toBeVisible();
    await expect(page.getByTestId("notification-accept-btn")).toHaveCount(1);

    // Direct Accept directly from the notification
    await page.getByTestId("notification-accept-btn").click();
    await expect(page.getByTestId("notification-accept-btn")).toHaveCount(0);
    await expect(page.getByText("DISETUJUI")).toBeVisible();
  });

  test("Accepted rider sees YOU'RE ACCEPTED! screen, picks Later -> Smart Departure Reminder -> navigates and auto-stops reminder", async ({
    page,
  }) => {
    await seedPhase9("rider_approved");
    await authenticateRole(page, "participant-token");

    await page.goto("/sessions");

    const modal = page.getByTestId("accepted-celebration-modal");
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(modal.getByRole("heading", { name: "YOU'RE ACCEPTED!" })).toBeVisible();
    await expect(modal).toContainText("Night Convoy Sentul");
    await expect(modal.getByTestId("accepted-navigate-racemaking")).toBeVisible();
    await expect(modal.getByTestId("accepted-navigate-gmaps")).toHaveAttribute(
      "href",
      /https:\/\/www\.google\.com\/maps\/dir\//,
    );

    // Select Later -> modal closes and contextual "HEADING THERE NOW?" reminder banner surfaces
    await modal.getByTestId("accepted-later-btn").click();
    await expect(modal).toHaveCount(0);

    const banner = page.getByTestId("smart-departure-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("HEADING THERE NOW?");
    await expect(banner).toContainText("Night Convoy Sentul");

    // Starting RaceMAKING Navigation automatically stops and clears the reminder
    await banner.getByTestId("reminder-navigate-btn").click();
    await page.waitForURL(new RegExp(`/navigate\\?session=${SESSION_PARTICIPANT_RIDE}`));
    await expect(page.getByTestId("smart-departure-banner")).toHaveCount(0);
  });

  test("Publish-by-Default creation form & Organizer Session Management Dashboard (Toggle Registration, Live Map, Real-Time Chat)", async ({
    page,
  }) => {
    await seedPhase9("off");
    await authenticateRole(page, "organizer-token");

    // 1. Create page shows Publish as primary default action and Save Draft as explicit alternative
    await page.goto("/create");
    await expect(page.getByTestId("create-publish-btn")).toContainText("Publikasikan sesi");
    await expect(page.getByTestId("create-draft-btn")).toContainText("Simpan sebagai draf");

    // 2. Organizer Session Management Dashboard
    await page.goto(`/sessions/${SESSION_ORGANIZER_COMPETE}`);
    const dashboard = page.getByTestId("organizer-session-dashboard");
    await expect(dashboard).toBeVisible();
    await expect(dashboard).toContainText("Sentul Track Day E2E");
    await expect(dashboard).toContainText("Track Day MULTIPLAYER");
    await expect(dashboard.getByTestId("dashboard-registration-state")).toContainText("TERBUKA");

    // Toggle Close Registration -> persists via RPC -> re-open
    await dashboard.getByTestId("dashboard-registration-toggle").click();
    await expect(dashboard.getByTestId("dashboard-registration-state")).toContainText("DITUTUP", {
      timeout: 10_000,
    });
    await dashboard.getByTestId("dashboard-registration-toggle").click();
    await expect(dashboard.getByTestId("dashboard-registration-state")).toContainText("TERBUKA", {
      timeout: 10_000,
    });

    // Switch to Live Map tab -> embedded participant map renders cleanly
    await dashboard.getByTestId("dashboard-tab-livemap").click();
    await expect(page.getByTestId("organizer-live-participant-map")).toBeVisible();

    // Switch to Chat tab -> read existing message and send new message
    await dashboard.getByTestId("dashboard-tab-chat").click();
    const chat = page.getByTestId("session-chat-panel");
    await expect(chat).toBeVisible();
    await expect(chat).toContainText("Selamat datang di Sentul Track Day!");
    await chat.getByTestId("session-chat-input").fill("Paddock gate 2 sudah dibuka!");
    await chat.getByTestId("session-chat-send").click();
    await expect(chat).toContainText("Paddock gate 2 sudah dibuka!");

    // Live Chats Hub at /chats renders the active thread
    await page.goto("/chats");
    await expect(page.getByText("Sentul Track Day E2E").first()).toBeVisible();
    await expect(page.getByText("Paddock gate 2 sudah dibuka!").first()).toBeVisible();
  });
});
