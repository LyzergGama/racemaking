import { NextResponse, type NextRequest } from "next/server";
import { searchRequestSchema } from "@/features/navigation/types";
import { GeocodeError } from "@/lib/geocoding/types";
import { parseCoordinateQuery, resolveNavigationGeocoder, toNavigationDestination } from "@/lib/navigation/search";
import { rateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function clientBucket(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return `nav:search:${fwd || "unknown"}`;
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { code: "invalid_request", message: "Invalid JSON body" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = searchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "invalid_request", message: "Invalid search query" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const coordHit = parseCoordinateQuery(parsed.data.query);
  if (coordHit) {
    return NextResponse.json({ results: [coordHit] }, { status: 200, headers: NO_STORE_HEADERS });
  }

  const limit = await rateLimiter.check("navigation_search", clientBucket(req));
  if (!limit.allowed) {
    return NextResponse.json(
      { code: "rate_limited", message: "Too many search requests" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const geocoder = resolveNavigationGeocoder();
  if (!geocoder) {
    return NextResponse.json(
      { code: "geocoder_not_configured", message: "Destination search provider is not configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const raw = await geocoder.search(parsed.data.query, {
      limit: parsed.data.limit ?? 6,
      proximity: parsed.data.proximity
        ? { lat: parsed.data.proximity.lat, lon: parsed.data.proximity.lng }
        : undefined,
      signal: AbortSignal.timeout(8_000),
    });
    return NextResponse.json(
      { results: raw.map(toNavigationDestination) },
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
      { code: "provider_unavailable", message: "Destination search failed" },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
