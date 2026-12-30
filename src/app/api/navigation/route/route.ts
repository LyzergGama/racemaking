import { NextResponse, type NextRequest } from "next/server";
import { routeRequestSchema } from "@/features/navigation/types";
import { resolveRoutingProvider, RoutingError } from "@/lib/navigation/routing";
import { rateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function clientBucket(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return `nav:route:${fwd || "unknown"}`;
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

  const parsed = routeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "invalid_request", message: "Invalid origin, destination, or vehicle profile" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const limit = await rateLimiter.check("navigation_route", clientBucket(req));
  if (!limit.allowed) {
    return NextResponse.json(
      { code: "rate_limited", message: "Too many routing requests" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const provider = resolveRoutingProvider();
  if (!provider) {
    return NextResponse.json(
      { code: "routing_not_configured", message: "Routing provider is not configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const route = await provider.calculateRoute(parsed.data, AbortSignal.timeout(12_000));
    return NextResponse.json({ route }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof RoutingError) {
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status: err.status, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { code: "provider_unavailable", message: "Routing request failed" },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
