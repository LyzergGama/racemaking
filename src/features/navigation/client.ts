import { z } from "zod";
import {
  navigationDestinationSchema,
  navigationRouteSchema,
  type NavigationDestination,
  type NavigationErrorCode,
  type NavigationRoute,
  type RouteRequest,
  type SearchRequest,
} from "./types";

export type NavApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: NavigationErrorCode };

export interface NavigationApiClient {
  searchDestinations(req: SearchRequest, signal?: AbortSignal): Promise<NavApiResult<NavigationDestination[]>>;
  calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavApiResult<NavigationRoute>>;
}

const VALID_ERROR_CODES = new Set<NavigationErrorCode>([
  "routing_not_configured",
  "geocoder_not_configured",
  "motorcycle_profile_unsupported",
  "no_route_found",
  "provider_unavailable",
  "network_error",
  "invalid_request",
  "rate_limited",
]);

function normalizeErrorCode(raw: unknown, status: number): NavigationErrorCode {
  if (typeof raw === "string" && VALID_ERROR_CODES.has(raw as NavigationErrorCode)) {
    return raw as NavigationErrorCode;
  }
  if (status === 400) return "invalid_request";
  if (status === 422) return "no_route_found";
  if (status === 429) return "rate_limited";
  if (status === 503) return "routing_not_configured";
  return "provider_unavailable";
}

export function createNavigationApiClient(fetchImpl: typeof fetch = fetch): NavigationApiClient {
  return {
    async searchDestinations(req, signal) {
      try {
        const res = await fetchImpl("/api/navigation/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(req),
          signal,
        });
        const json = (await res.json().catch(() => ({}))) as { results?: unknown; code?: unknown };
        if (!res.ok) {
          return { ok: false, code: normalizeErrorCode(json.code, res.status) };
        }
        const parsed = z.array(navigationDestinationSchema).safeParse(json.results);
        if (!parsed.success) return { ok: false, code: "provider_unavailable" };
        return { ok: true, data: parsed.data };
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          throw err;
        }
        return { ok: false, code: "network_error" };
      }
    },

    async calculateRoute(req, signal) {
      try {
        const res = await fetchImpl("/api/navigation/route", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(req),
          signal,
        });
        const json = (await res.json().catch(() => ({}))) as { route?: unknown; code?: unknown };
        if (!res.ok) {
          return { ok: false, code: normalizeErrorCode(json.code, res.status) };
        }
        const parsed = navigationRouteSchema.safeParse(json.route);
        if (!parsed.success) return { ok: false, code: "provider_unavailable" };
        return { ok: true, data: parsed.data };
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          throw err;
        }
        return { ok: false, code: "network_error" };
      }
    },
  };
}
