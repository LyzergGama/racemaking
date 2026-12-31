import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { placeSearchRequestSchema, placeSearchResultSchema } from "@/features/search/types";
import { postProcessPlaceResults } from "@/lib/geocoding/normalize";
import {
  GeocodeError,
  MAPTILER_ATTRIBUTION,
  PHOTON_ATTRIBUTION,
  type GeocodeFailureReason,
} from "@/lib/geocoding/types";
import { navigationSearchBurstLimiter, readBoundedJsonBody } from "@/lib/navigation/rateLimit";
import {
  FallbackGeocodingProvider,
  parseCoordinateQuery,
  resolveGlobalGeocoder,
  toNavigationDestination,
} from "@/lib/navigation/search";
import { rateLimiter } from "@/lib/rate-limit";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function clientBucket(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `places:search:${fwd || realIp || "unknown"}`;
}

export type SafePlaceSearchDiagnostic =
  | {
      event: "place_search_provider_error";
      provider: string;
      upstreamStatus: number | null;
      reason: GeocodeFailureReason | "unknown";
      fallbackConfigured: boolean;
      fallbackAttempted: boolean;
      fallbackProvider?: string;
      fallbackStatus?: number | null;
      fallbackReason?: GeocodeFailureReason;
    }
  | {
      event: "place_search_provider_fallback";
      primaryProvider: string;
      primaryStatus: number | null;
      primaryReason: GeocodeFailureReason;
      fallbackProvider: string;
    }
  | {
      event: "place_search_malformed_output";
      provider: string;
      fallbackUsed: boolean;
    };

/**
 * Builds a strictly sanitized operational diagnostic record for server logs.
 * Whitelists only provider id, HTTP status codes, and coarse failure categories:
 * NEVER includes API keys, request URLs, headers, raw upstream bodies, queries, IPs, or coordinates.
 */
export function buildSafePlaceSearchErrorDiagnostic(
  err: unknown,
  defaultProvider: string,
  fallbackConfigured: boolean,
): SafePlaceSearchDiagnostic {
  if (err instanceof GeocodeError) {
    const upstreamStatus = err.primaryStatus ?? err.status ?? null;
    const reason: GeocodeFailureReason =
      err.reason ??
      (upstreamStatus === 401 || upstreamStatus === 403
        ? "auth_or_origin_restricted"
        : upstreamStatus === 429
          ? "rate_limited"
          : upstreamStatus === 408 || upstreamStatus === 504
            ? "timeout"
            : upstreamStatus === 400 || upstreamStatus === 422
              ? "bad_request"
              : "upstream_error");

    return {
      event: "place_search_provider_error",
      provider: err.provider ?? defaultProvider,
      upstreamStatus,
      reason,
      fallbackConfigured,
      fallbackAttempted: Boolean(err.fallbackAttempted),
      ...(err.fallbackProvider ? { fallbackProvider: err.fallbackProvider } : {}),
      ...(err.fallbackAttempted ? { fallbackStatus: err.fallbackStatus ?? null } : {}),
      ...(err.fallbackReason ? { fallbackReason: err.fallbackReason } : {}),
    };
  }

  return {
    event: "place_search_provider_error",
    provider: defaultProvider,
    upstreamStatus: null,
    reason: "unknown",
    fallbackConfigured,
    fallbackAttempted: false,
  };
}

function emitSafeDiagnostic(diag: SafePlaceSearchDiagnostic): void {
  console.warn(JSON.stringify(diag));
}

/**
 * Shared server-side POST handler powering both `/api/places/search` and `/api/navigation/search`.
 *
 * Security & privacy guarantees:
 * - Never touches Supabase `sessions`, `routes`, `meeting_point`, or private user tables.
 * - Keeps `MAPTILER_API_KEY` strictly server-side; never exposes keys in errors, logs, or responses.
 * - Never logs search queries, IP addresses, or user proximity coordinates.
 * - Emits only fixed-schema sanitized provider status/reason diagnostics on upstream failure/fallback.
 * - Enforces bounded JSON body (4 KB), Zod input/output validation, burst rate limiting, and `no-store`.
 */
export async function handlePlaceSearchRequest(req: NextRequest): Promise<NextResponse> {
  const bodyRes = await readBoundedJsonBody(req);
  if (!bodyRes.ok) {
    return NextResponse.json(
      { code: "invalid_request", message: bodyRes.message },
      { status: bodyRes.status, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = placeSearchRequestSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "invalid_request", message: "Invalid search query" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const coordHit = parseCoordinateQuery(parsed.data.query);
  if (coordHit) {
    return NextResponse.json(
      {
        results: [{ ...coordHit, name: coordHit.label, category: "coordinates" as const }],
        provider: "coordinates",
        fallbackUsed: false,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const bucket = clientBucket(req);
  const [sharedLimit, burstLimit] = await Promise.all([
    rateLimiter.check("navigation_search", bucket),
    Promise.resolve(navigationSearchBurstLimiter.check(bucket)),
  ]);
  if (!sharedLimit.allowed || !burstLimit.allowed) {
    return NextResponse.json(
      { code: "rate_limited", message: "Too many search requests" },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          ...(burstLimit.retryAfterS > 0 ? { "Retry-After": String(burstLimit.retryAfterS) } : {}),
        },
      },
    );
  }

  const geocoder = resolveGlobalGeocoder();
  if (!geocoder) {
    return NextResponse.json(
      { code: "geocoder_not_configured", message: "Place search provider is not configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const fallbackConfigured = geocoder instanceof FallbackGeocodingProvider;
  const limit = parsed.data.limit ?? 6;
  const proximity = parsed.data.proximity
    ? { lat: parsed.data.proximity.lat, lon: parsed.data.proximity.lng }
    : undefined;

  try {
    const searchOpts = {
      limit,
      proximity,
      global: true,
      signal: req.signal,
    };

    const outcome = geocoder.searchWithMeta
      ? await geocoder.searchWithMeta(parsed.data.query, searchOpts)
      : {
          results: await geocoder.search(parsed.data.query, searchOpts),
          provider: geocoder.id,
          fallbackUsed: false,
          attribution: geocoder.id === "maptiler" ? MAPTILER_ATTRIBUTION : PHOTON_ATTRIBUTION,
        };

    if (outcome.fallbackDiagnostic) {
      emitSafeDiagnostic({
        event: "place_search_provider_fallback",
        primaryProvider: outcome.fallbackDiagnostic.primaryProvider,
        primaryStatus: outcome.fallbackDiagnostic.primaryStatus ?? null,
        primaryReason: outcome.fallbackDiagnostic.primaryReason,
        fallbackProvider: outcome.fallbackDiagnostic.fallbackProvider,
      });
    }

    const processed = postProcessPlaceResults(outcome.results, parsed.data.query, {
      limit,
      proximity,
    });
    const normalized = processed.map(toNavigationDestination);
    const validated = z.array(placeSearchResultSchema).safeParse(normalized);
    if (!validated.success) {
      emitSafeDiagnostic({
        event: "place_search_malformed_output",
        provider: outcome.provider,
        fallbackUsed: outcome.fallbackUsed,
      });
      return NextResponse.json(
        { code: "provider_unavailable", message: "Place search returned malformed data" },
        { status: 502, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        results: validated.data,
        provider: outcome.provider,
        fallbackUsed: outcome.fallbackUsed,
        ...(outcome.attribution ? { attribution: outcome.attribution } : {}),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    if ((err as { name?: string })?.name !== "AbortError" && !req.signal.aborted) {
      emitSafeDiagnostic(buildSafePlaceSearchErrorDiagnostic(err, geocoder.id, fallbackConfigured));
    }
    if (err instanceof GeocodeError && err.status === 429) {
      return NextResponse.json(
        { code: "rate_limited", message: "Search provider rate limit reached" },
        { status: 429, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { code: "provider_unavailable", message: "Place search failed" },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
