import {
  placeSearchResponseSchema,
  type PlaceSearchErrorCode,
  type PlaceSearchRequest,
  type PlaceSearchResponse,
} from "./types";

export type PlaceSearchApiResult =
  | { ok: true; data: PlaceSearchResponse }
  | { ok: false; code: PlaceSearchErrorCode };

export type PlaceSearchFetcher = (
  req: PlaceSearchRequest,
  signal?: AbortSignal,
) => Promise<PlaceSearchApiResult>;

const VALID_ERROR_CODES = new Set<PlaceSearchErrorCode>([
  "geocoder_not_configured",
  "provider_unavailable",
  "network_error",
  "invalid_request",
  "rate_limited",
]);

function normalizePlaceErrorCode(raw: unknown, status: number): PlaceSearchErrorCode {
  if (typeof raw === "string" && VALID_ERROR_CODES.has(raw as PlaceSearchErrorCode)) {
    return raw as PlaceSearchErrorCode;
  }
  if (status === 400) return "invalid_request";
  if (status === 429) return "rate_limited";
  if (status === 503) return "geocoder_not_configured";
  return "provider_unavailable";
}

export function createPlaceSearchFetcher(
  endpoint = "/api/places/search",
  fetchImpl?: typeof fetch,
): PlaceSearchFetcher {
  return async (req, signal) => {
    try {
      const res = await (fetchImpl ?? globalThis.fetch)(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(req),
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        results?: unknown;
        provider?: unknown;
        fallbackUsed?: unknown;
        attribution?: unknown;
        code?: unknown;
      };
      if (!res.ok) {
        return { ok: false, code: normalizePlaceErrorCode(json.code, res.status) };
      }
      const parsed = placeSearchResponseSchema.safeParse(json);
      if (!parsed.success) {
        return { ok: false, code: "provider_unavailable" };
      }
      return { ok: true, data: parsed.data };
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        throw err;
      }
      return { ok: false, code: "network_error" };
    }
  };
}

export const defaultPlaceSearchFetcher = createPlaceSearchFetcher();
