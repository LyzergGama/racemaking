import type { Page, Route } from "@playwright/test";

export const STYLE_URL = "https://map.e2e.test/style.json";
export const RPC_URL = "**/rest/v1/rpc/sessions_in_bounds";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
const STYLE = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#101012" } }] };

/** A minimal valid style: one background layer, no tiles, no glyphs, no network. */
export async function stubStyle(page: Page) {
  await page.route(STYLE_URL, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(STYLE) }));
}
export async function failStyle(page: Page) {
  await page.route(STYLE_URL, (r) => r.fulfill({ status: 500, headers: CORS, body: "nope" }));
}

export type RpcCall = { args: Record<string, unknown> };
/** Answers the discovery RPC (and its CORS preflight). `answer` receives the parsed arguments and returns a body, or a number to fail with that HTTP status. */
export async function mockRpc(page: Page, answer: (args: Record<string, unknown>, n: number) => unknown, calls: RpcCall[] = []) {
  await page.route(RPC_URL, async (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const args = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
    calls.push({ args });
    const out = answer(args, calls.length);
    if (typeof out === "number") return route.fulfill({ status: out, contentType: "application/json", headers: CORS, body: JSON.stringify({ code: "XX000", message: "boom" }) });
    return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(out) });
  });
  return calls;
}

export const point = (id: string, props: Record<string, unknown> = {}, coords: [number, number] = [106.825, -6.225]) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: coords },
  properties: { id, category: "meet_up", vehicle_kind: null, status: "published", starts_at: "2026-12-12T03:00:00+00:00", ends_at: "2026-12-12T08:00:00+00:00", capacity: 20, venue_id: null, venue_name: null, ...props },
});
export const collection = (tier: "points" | "cells", features: unknown[], truncated = false) => ({ type: "FeatureCollection", tier, truncated, features });
export const cell = (count: number, coords: [number, number] = [106.171875, -6.328125]) => ({ type: "Feature", geometry: { type: "Point", coordinates: coords }, properties: { count } });
export const zoomOf = (a: Record<string, unknown>) => Number(a.p_zoom);
