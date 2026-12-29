import type { Page, Route } from "@playwright/test";

export const STYLE_URL = "**/style.json**";
export const RPC_URL = "**/rest/v1/rpc/sessions_nearby";
export const LEGACY_RPC_URL = "**/rest/v1/rpc/sessions_in_bounds";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
const STYLE = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101012" } }] };

/** A minimal valid style: one background layer, no tiles, no glyphs, no network. */
export async function stubStyle(page: Page) {
  await page.route(STYLE_URL, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(STYLE) }));
}
export async function failStyle(page: Page) {
  await page.route(STYLE_URL, (r) => r.fulfill({ status: 500, headers: CORS, body: "nope" }));
}

export type GeoMode = { ok: true; lat: number; lng: number } | { ok: false; code: 1 | 2 | 3 };

/**
 * Installs a controllable geolocation stub before page scripts run and records getCurrentPosition & watchPosition call counts.
 * Tests can mutate window.__rmGeoMode at runtime (e.g., to test retry after denial or Refresh Location with new coordinates).
 */
export async function stubGeolocation(page: Page, initial: GeoMode = { ok: true, lat: -6.2, lng: 106.82 }) {
  await page.addInitScript((mode: GeoMode) => {
    const w = window as unknown as {
      __rmGeoMode: GeoMode;
      __rmGeoCalls: number;
      __rmWatchCalls: number;
    };
    w.__rmGeoMode = mode;
    w.__rmGeoCalls = 0;
    w.__rmWatchCalls = 0;
    const geo = {
      getCurrentPosition(ok: PositionCallback, err?: PositionErrorCallback | null) {
        w.__rmGeoCalls += 1;
        const cur = w.__rmGeoMode;
        setTimeout(() => {
          if (cur.ok) {
            ok({
              coords: {
                latitude: cur.lat,
                longitude: cur.lng,
                accuracy: 25,
                altitude: null,
                altitudeAccuracy: null,
                heading: null,
                speed: null,
                toJSON: () => ({}),
              },
              timestamp: Date.now(),
              toJSON: () => ({}),
            } as GeolocationPosition);
          } else {
            err?.({
              code: cur.code,
              message: "mocked error",
              PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2,
              TIMEOUT: 3,
            } as GeolocationPositionError);
          }
        }, 0);
      },
      watchPosition() {
        w.__rmWatchCalls += 1;
        return 1;
      },
      clearWatch() {},
    };
    Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
  }, initial);
}

export async function setGeoMode(page: Page, mode: GeoMode) {
  await page.evaluate((m: GeoMode) => {
    (window as unknown as { __rmGeoMode: GeoMode }).__rmGeoMode = m;
  }, mode);
}

export async function geoCounts(page: Page): Promise<{ getCurrent: number; watch: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __rmGeoCalls: number; __rmWatchCalls: number };
    return { getCurrent: w.__rmGeoCalls, watch: w.__rmWatchCalls };
  });
}

export type RpcCall = { args: Record<string, unknown> };
/** Answers sessions_nearby (and CORS preflight). Also fails the test if legacy sessions_in_bounds is ever called from the frontend. */
export async function mockRpc(page: Page, answer: (args: Record<string, unknown>, n: number) => unknown, calls: RpcCall[] = []) {
  await page.route(LEGACY_RPC_URL, (route) => route.abort("blockedbyclient"));
  await page.route(RPC_URL, async (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const args = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
    calls.push({ args });
    const out = answer(args, calls.length);
    if (typeof out === "number") {
      return route.fulfill({ status: out, contentType: "application/json", headers: CORS, body: JSON.stringify({ code: "XX000", message: "boom" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(out) });
  });
  return calls;
}

export const point = (id: string, props: Record<string, unknown> = {}, coords: [number, number] = [106.825, -6.225]) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: coords },
  properties: {
    id,
    category: "meet_up",
    vehicle_kind: null,
    status: "open",
    starts_at: "2026-12-12T03:00:00+00:00",
    ends_at: "2026-12-12T08:00:00+00:00",
    capacity: 20,
    venue_id: null,
    venue_name: null,
    distance_m: 2800,
    accepts_requests: true,
    ...props,
  },
});

export const collection = (features: unknown[], opts: { truncated?: boolean; sort?: "distance" | "starts_at" } = {}) => ({
  type: "FeatureCollection",
  radius_m: 100_000,
  sort: opts.sort ?? "distance",
  truncated: opts.truncated ?? false,
  features,
});
