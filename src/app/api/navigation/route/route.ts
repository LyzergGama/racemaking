import { NextResponse, type NextRequest } from "next/server";
import { navigationRouteSchema, routeRequestSchema } from "@/features/navigation/types";
import { navigationRouteBurstLimiter, readBoundedJsonBody } from "@/lib/navigation/rateLimit";
import { resolveRoutingProvider, RoutingError } from "@/lib/navigation/routing";
import { rateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function clientBucket(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `nav:route:${fwd || realIp || "unknown"}`;
}

export async function POST(req: NextRequest) {
  const bodyRes = await readBoundedJsonBody(req);
  if (!bodyRes.ok) {
    return NextResponse.json(
      { code: "invalid_request", message: bodyRes.message },
      { status: bodyRes.status, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = routeRequestSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return NextResponse.json(
      { code: "invalid_request", message: "Invalid origin, destination, or vehicle profile" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const bucket = clientBucket(req);
  const [sharedLimit, burstLimit] = await Promise.all([
    rateLimiter.check("navigation_route", bucket),
    Promise.resolve(navigationRouteBurstLimiter.check(bucket)),
  ]);
  if (!sharedLimit.allowed || !burstLimit.allowed) {
    return NextResponse.json(
      { code: "rate_limited", message: "Too many routing requests" },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          ...(burstLimit.retryAfterS > 0 ? { "Retry-After": String(burstLimit.retryAfterS) } : {}),
        },
      },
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
    const validated = navigationRouteSchema.safeParse(route);
    if (!validated.success) {
      return NextResponse.json(
        { code: "provider_unavailable", message: "Routing provider returned malformed route data" },
        { status: 502, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json({ route: validated.data }, { status: 200, headers: NO_STORE_HEADERS });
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
