import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { placeSearchRequestSchema, placeSearchResultSchema } from "@/features/search/types";
import { postProcessPlaceResults } from "@/lib/geocoding/normalize";
import { GeocodeError, MAPTILER_ATTRIBUTION, PHOTON_ATTRIBUTION } from "@/lib/geocoding/types";
import { navigationSearchBurstLimiter, readBoundedJsonBody } from "@/lib/navigation/rateLimit";
import {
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

/**
 * Shared server-side POST handler powering both `/api/places/search` and `/api/navigation/search`.
 *
 * Security & privacy guarantees:
 * - Never touches Supabase `sessions`, `routes`, `meeting_point`, or private user tables.
 * - Keeps `MAPTILER_API_KEY` strictly server-side; never exposes keys in errors or responses.
 * - Never logs search queries or user proximity coordinates.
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

    const processed = postProcessPlaceResults(outcome.results, parsed.data.query, {
      limit,
      proximity,
    });
    const normalized = processed.map(toNavigationDestination);
    const validated = z.array(placeSearchResultSchema).safeParse(normalized);
    if (!validated.success) {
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
