import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  InMemoryBurstLimiter,
  navigationRouteBurstLimiter,
  navigationSearchBurstLimiter,
  parseSafeProviderBaseUrl,
} from "./rateLimit";
import {
  alignStepsToPolyline,
  decodePolyline6,
  OpenRouteServiceProvider,
  OsrmRoutingProvider,
  resolveRoutingProvider,
  RoutingError,
  sanitizeCoordinates,
  ValhallaRoutingProvider,
} from "./routing";
import { MapTilerGeocodingProvider, parseCoordinateQuery, resolveNavigationGeocoder } from "./search";
import { PhotonProvider } from "@/lib/geocoding/photon";
import { POST as routePost } from "@/app/api/navigation/route/route";
import { POST as searchPost } from "@/app/api/navigation/search/route";

/** Encodes [lng, lat] pairs using precision-6 polyline encoding (Valhalla format). */
function encodePolyline6(coords: [number, number][]): string {
  const encodeVal = (v: number) => {
    let n = Math.round(v * 1e6);
    n = n < 0 ? ~(n << 1) : n << 1;
    let out = "";
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
    return out;
  };
  let prevLat = 0;
  let prevLng = 0;
  let res = "";
  for (const [lng, lat] of coords) {
    res += encodeVal(lat - prevLat) + encodeVal(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return res;
}

const SAMPLE_MOTO_REQ = {
  origin: { lat: -6.535, lng: 106.85 },
  destination: { lat: -6.525, lng: 106.86 },
  profile: "motorcycle" as const,
  avoidTolls: true,
};

const SAMPLE_CAR_REQ = {
  origin: { lat: -6.535, lng: 106.85 },
  destination: { lat: -6.525, lng: 106.86 },
  profile: "car" as const,
  avoidTolls: true,
};

describe("Navigation routing providers & Indonesian profile honesty", () => {
  it("fails closed when unconfigured or given unsafe SSRF/credential URLs", () => {
    expect(resolveRoutingProvider({})).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "osrm" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "valhalla" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "ors" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "osrm", NAVIGATION_ROUTING_BASE_URL: "ftp://bad" })).toBeNull();
    expect(parseSafeProviderBaseUrl("https://user:pass@router.example.com")).toBeNull();
    expect(parseSafeProviderBaseUrl("http://169.254.169.254/latest/meta-data")).toBeNull();
    expect(parseSafeProviderBaseUrl("http://metadata.google.internal")).toBeNull();
    expect(parseSafeProviderBaseUrl("http://127.0.0.1:5000/")).toBe("http://127.0.0.1:5000");
  });

  it("resolves OSRM, Valhalla, and ORS providers from explicit server env vars", () => {
    const osrm = resolveRoutingProvider({
      NAVIGATION_ROUTING_PROVIDER: "osrm",
      NAVIGATION_ROUTING_BASE_URL: "http://127.0.0.1:5000",
      NAVIGATION_OSRM_MOTORCYCLE_PROFILE: "motorcycle",
    });
    expect(osrm?.id).toBe("osrm");

    const valhalla = resolveRoutingProvider({
      NAVIGATION_ROUTING_PROVIDER: "valhalla",
      NAVIGATION_ROUTING_BASE_URL: "http://127.0.0.1:8002",
    });
    expect(valhalla?.id).toBe("valhalla");

    const ors = resolveRoutingProvider({
      NAVIGATION_ROUTING_PROVIDER: "ors",
      NAVIGATION_ROUTING_API_KEY: "test-secret-key",
    });
    expect(ors?.id).toBe("ors");
  });

  it("OsrmRoutingProvider explicitly fails motorcycle requests when no motorcycle profile is configured", async () => {
    const fetchMock = vi.fn();
    const provider = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      carProfile: "driving",
      // motorcycleProfile omitted -> must NEVER silently route motorcycles on car profile!
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(provider.calculateRoute(SAMPLE_MOTO_REQ)).rejects.toSatisfy(
      (err: unknown) => err instanceof RoutingError && err.code === "motorcycle_profile_unsupported" && err.status === 422,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("OsrmRoutingProvider reports tollAvoidanceEnforced honestly when supportsExclude is false vs true", async () => {
    const okBody = JSON.stringify({
      code: "Ok",
      routes: [
        {
          distance: 1500,
          duration: 180,
          geometry: {
            type: "LineString",
            coordinates: [
              [106.85, -6.535],
              [106.86, -6.525],
            ],
          },
          legs: [{ steps: [] }],
        },
      ],
    });
    const calls: Array<{ url: string; redirect?: RequestRedirect }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), redirect: init?.redirect });
      return new Response(okBody, { status: 200 });
    });

    const withoutExclude = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      motorcycleProfile: "motorcycle",
      supportsExclude: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const r1 = await withoutExclude.calculateRoute(SAMPLE_MOTO_REQ);
    expect(r1.avoidTolls).toBe(true);
    expect(r1.tollAvoidanceEnforced).toBe(false);
    expect(calls[0].url).not.toContain("exclude=toll");
    expect(calls[0].redirect).toBe("error");

    const withExclude = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      motorcycleProfile: "motorcycle",
      supportsExclude: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const r2 = await withExclude.calculateRoute(SAMPLE_MOTO_REQ);
    expect(r2.tollAvoidanceEnforced).toBe(true);
    expect(calls[1].url).toContain("/route/v1/motorcycle/");
    expect(calls[1].url).toContain("exclude=toll");
  });

  it("OsrmRoutingProvider retries once on transient 503, never retries 422, and sanitizes errors", async () => {
    let attempts = 0;
    const transientFetch = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) return new Response("Bad Gateway", { status: 503 });
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 900,
              duration: 90,
              geometry: {
                type: "LineString",
                coordinates: [
                  [106.85, -6.535],
                  [106.855, -6.53],
                ],
              },
              legs: [{ steps: [] }],
            },
          ],
        }),
        { status: 200 },
      );
    });
    const provider = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      motorcycleProfile: "motorcycle",
      fetchImpl: transientFetch as unknown as typeof fetch,
    });
    const recovered = await provider.calculateRoute(SAMPLE_MOTO_REQ);
    expect(attempts).toBe(2);
    expect(recovered.steps).toHaveLength(2); // fallback depart + arrive

    // Malformed non-JSON body returns sanitized provider_unavailable
    const htmlProvider = new OsrmRoutingProvider({
      baseUrl: "https://secret-router.internal",
      apiKey: "super-secret-token-999",
      fetchImpl: (async () => new Response("<html>proxy error</html>", { status: 200 })) as unknown as typeof fetch,
    });
    await expect(htmlProvider.calculateRoute(SAMPLE_CAR_REQ)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof RoutingError &&
        err.code === "provider_unavailable" &&
        !err.message.includes("secret-router") &&
        !err.message.includes("super-secret-token"),
    );

    // 422 must NOT retry
    const noRouteFetch = vi.fn(async () => new Response(JSON.stringify({ code: "NoRoute" }), { status: 422 }));
    const noRouteProvider = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      fetchImpl: noRouteFetch as unknown as typeof fetch,
    });
    await expect(noRouteProvider.calculateRoute(SAMPLE_CAR_REQ)).rejects.toSatisfy(
      (err: unknown) => err instanceof RoutingError && err.code === "no_route_found",
    );
    expect(noRouteFetch).toHaveBeenCalledTimes(1);
  });

  it("ValhallaRoutingProvider sends native motorcycle/auto costing, validates polyline6 truncation, and handles empty maneuvers", async () => {
    const coords: [number, number][] = [
      [106.85, -6.535],
      [106.855, -6.53],
      [106.86, -6.525],
    ];
    const encoded = encodePolyline6(coords);
    const decoded = decodePolyline6(encoded);
    expect(decoded).toHaveLength(3);
    expect(decoded[0][0]).toBeCloseTo(106.85, 5);
    expect(decoded[2][1]).toBeCloseTo(-6.525, 5);

    // Truncated polyline6 throws clean RoutingError instead of pushing corrupt coordinates
    expect(() => decodePolyline6(encoded.slice(0, encoded.length - 1))).toThrow(RoutingError);

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 1.85, time: 210 },
            legs: [{ shape: encoded, maneuvers: [] }],
          },
        }),
        { status: 200 },
      );
    });

    const provider = new ValhallaRoutingProvider({
      baseUrl: "http://127.0.0.1:8002",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const motoRoute = await provider.calculateRoute(SAMPLE_MOTO_REQ);
    expect(capturedBodies[0]?.costing).toBe("motorcycle");
    expect((capturedBodies[0]?.costing_options as Record<string, { use_tolls?: number }>)?.motorcycle?.use_tolls).toBe(0);
    expect(motoRoute.tollAvoidanceEnforced).toBe(true);
    expect(motoRoute.steps).toHaveLength(2); // fallback depart + arrive when maneuvers empty

    const carRoute = await provider.calculateRoute({ ...SAMPLE_CAR_REQ, avoidTolls: false });
    expect(capturedBodies[1]?.costing).toBe("auto");
    expect((capturedBodies[1]?.costing_options as Record<string, { use_tolls?: number }>)?.auto?.use_tolls).toBe(1);
    expect(carRoute.tollAvoidanceEnforced).toBe(false);
  });

  it("OpenRouteServiceProvider rejects motorcycle explicitly, supports car + 3D GeoJSON coordinates + empty steps", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: {
                // 3D coordinates with elevation returned by some ORS deployments
                coordinates: [
                  [106.85, -6.535, 145],
                  [106.855, -6.535, 150],
                  [106.86, -6.525, 160],
                ],
              },
              properties: {
                summary: { distance: 1600, duration: 180 },
                segments: [{ steps: [] }],
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const provider = new OpenRouteServiceProvider({
      apiKey: "ors-secret",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    // Motorcycle must fail explicitly on ORS rather than silently routing on driving-car
    await expect(provider.calculateRoute(SAMPLE_MOTO_REQ)).rejects.toSatisfy(
      (err: unknown) => err instanceof RoutingError && err.code === "motorcycle_profile_unsupported" && err.status === 422,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Car succeeds, normalizes 3D coords -> 2D, and enforces tollways avoidance
    const route = await provider.calculateRoute(SAMPLE_CAR_REQ);
    expect((sentBodies[0]?.options as { avoid_features?: string[] })?.avoid_features).toEqual(["tollways"]);
    expect(route.tollAvoidanceEnforced).toBe(true);
    expect(route.coordinates).toEqual([
      [106.85, -6.535],
      [106.855, -6.535],
      [106.86, -6.525],
    ]);
    expect(route.steps).toHaveLength(2);
  });

  it("sanitizeCoordinates rejects NaN and out-of-range coordinates; alignStepsToPolyline preserves monotonic indices", () => {
    expect(sanitizeCoordinates([[106.85, -6.535], [Number.NaN, -6.5]])).toEqual([]);
    expect(sanitizeCoordinates([[190, -6.535], [106.85, -6.535]])).toEqual([]);
    expect(sanitizeCoordinates([[106.85, -6.535], [106.86, -6.525]])).toHaveLength(2);

    const coords: [number, number][] = [
      [106.85, -6.535],
      [106.852, -6.535],
      [106.854, -6.535],
      [106.856, -6.535],
    ];
    const aligned = alignStepsToPolyline(
      coords,
      [
        {
          index: 0,
          maneuverType: "depart",
          modifier: "straight",
          roadName: "A",
          instruction: "",
          distanceM: 200,
          durationS: 20,
          location: [106.85, -6.535],
          bearingAfterDeg: 90,
          exitNumber: null,
          geometryIndex: 0,
        },
        {
          index: 1,
          maneuverType: "turn",
          modifier: "right",
          roadName: "B",
          instruction: "",
          distanceM: 400,
          durationS: 40,
          location: [106.854, -6.535],
          bearingAfterDeg: 180,
          exitNumber: null,
          geometryIndex: 2,
        },
        {
          index: 2,
          maneuverType: "arrive",
          modifier: null,
          roadName: "B",
          instruction: "",
          distanceM: 0,
          durationS: 0,
          location: [106.856, -6.535],
          bearingAfterDeg: null,
          exitNumber: null,
          geometryIndex: 3,
        },
      ],
      true,
    );
    expect(aligned.map((s) => s.geometryIndex)).toEqual([0, 2, 3]);
  });
});

describe("Navigation search providers & coordinate parser", () => {
  it("parses valid coordinate pairs locally and rejects out-of-range inputs", () => {
    const hit = parseCoordinateQuery(" -6.53520, 106.85810 ");
    expect(hit).toEqual({
      label: "-6.53520, 106.85810",
      lat: -6.5352,
      lng: 106.8581,
      source: "coordinates",
    });
    expect(parseCoordinateQuery("95.0, 106.85")).toBeNull();
    expect(parseCoordinateQuery("Sirkuit Sentul")).toBeNull();
  });

  it("resolveNavigationGeocoder fails closed without config, rejects unsafe URLs, and never wires Google", () => {
    expect(resolveNavigationGeocoder({})).toBeNull();
    expect(resolveNavigationGeocoder({ GOOGLE_GEOCODING_API_KEY: "should-never-be-used" })).toBeNull();
    expect(resolveNavigationGeocoder({ PHOTON_BASE_URL: "http://169.254.169.254" })).toBeNull();
    expect(resolveNavigationGeocoder({ NAVIGATION_GEOCODER_PROVIDER: "disabled", MAPTILER_API_KEY: "abc" })).toBeNull();
    expect(resolveNavigationGeocoder({ MAPTILER_API_KEY: "abc" })?.id).toBe("maptiler");
    expect(resolveNavigationGeocoder({ PHOTON_BASE_URL: "http://127.0.0.1:2322" })?.id).toBe("photon");
  });

  it("MapTilerGeocodingProvider and PhotonProvider disable redirects, validate bounds, and catch malformed JSON", async () => {
    let seenRedirect: RequestRedirect | undefined;
    const mt = new MapTilerGeocodingProvider({
      apiKey: "mt-secret-123",
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        seenRedirect = init?.redirect;
        return new Response(
          JSON.stringify({
            features: [
              { id: "bad", place_name: "Corrupt", center: [999, -999] },
              { id: "place.1", place_name: "Sirkuit Sentul, Bogor", center: [106.858, -6.535] },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    const results = await mt.search("Sentul", { proximity: { lat: -6.53, lon: 106.85 } });
    expect(seenRedirect).toBe("error");
    expect(results).toHaveLength(1);
    expect(results[0].label).toBe("Sirkuit Sentul, Bogor");

    const photonBadJson = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      fetchImpl: (async () => new Response("not json", { status: 200 })) as unknown as typeof fetch,
    });
    await expect(photonBadJson.search("Sentul")).rejects.toThrow("invalid JSON");
  });
});

describe("Navigation Next.js API route security & validation", () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...savedEnv };
    navigationRouteBurstLimiter.reset();
    navigationSearchBurstLimiter.reset();
  });

  it("rejects oversized request bodies (>4 KB) with 413 and no-store on both API endpoints", async () => {
    const huge = JSON.stringify({ query: "a".repeat(5000) });
    const req1 = new NextRequest("http://localhost/api/navigation/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: huge,
    });
    const res1 = await routePost(req1);
    expect(res1.status).toBe(413);
    expect(res1.headers.get("Cache-Control")).toContain("no-store");

    const req2 = new NextRequest("http://localhost/api/navigation/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: huge,
    });
    const res2 = await searchPost(req2);
    expect(res2.status).toBe(413);
    expect(res2.headers.get("Cache-Control")).toContain("no-store");
  });

  it("enforces bounded per-instance burst rate limiting and evicts oldest keys at maxKeys", async () => {
    const limiter = new InMemoryBurstLimiter(2, 60_000, 2);
    expect(limiter.check("k1", 1000).allowed).toBe(true);
    expect(limiter.check("k1", 1001).allowed).toBe(true);
    expect(limiter.check("k1", 1002).allowed).toBe(false);
    expect(limiter.check("k2", 1003).allowed).toBe(true);
    expect(limiter.check("k3", 1004).allowed).toBe(true); // evicts k1

    delete process.env.NAVIGATION_ROUTING_PROVIDER;
    // Exhaust route burst limiter (30 requests) for one client IP
    let lastStatus = 0;
    let lastCode = "";
    for (let i = 0; i < 31; i += 1) {
      const req = new NextRequest("http://localhost/api/navigation/route", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.99" },
        body: JSON.stringify(SAMPLE_CAR_REQ),
      });
      const res = await routePost(req);
      lastStatus = res.status;
      lastCode = ((await res.json()) as { code: string }).code;
    }
    expect(lastStatus).toBe(429);
    expect(lastCode).toBe("rate_limited");
  });

  it("POST /api/navigation/route fails closed with 503 routing_not_configured when unconfigured", async () => {
    delete process.env.NAVIGATION_ROUTING_PROVIDER;
    delete process.env.NAVIGATION_ROUTING_BASE_URL;
    delete process.env.NAVIGATION_ROUTING_API_KEY;
    const req = new NextRequest("http://localhost/api/navigation/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(SAMPLE_CAR_REQ),
    });
    const res = await routePost(req);
    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("routing_not_configured");
  });

  it("POST /api/navigation/search resolves coordinates locally even when external geocoder is unconfigured", async () => {
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;
    delete process.env.MAPTILER_API_KEY;
    delete process.env.PHOTON_BASE_URL;

    const coordReq = new NextRequest("http://localhost/api/navigation/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "-6.535, 106.858" }),
    });
    const coordRes = await searchPost(coordReq);
    expect(coordRes.status).toBe(200);
    expect(coordRes.headers.get("Cache-Control")).toContain("no-store");
    const coordJson = (await coordRes.json()) as { results: Array<{ source: string; lat: number; lng: number }> };
    expect(coordJson.results).toHaveLength(1);
    expect(coordJson.results[0]).toMatchObject({ source: "coordinates", lat: -6.535, lng: 106.858 });

    const textReq = new NextRequest("http://localhost/api/navigation/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "Sirkuit Sentul" }),
    });
    const textRes = await searchPost(textReq);
    expect(textRes.status).toBe(503);
    const textJson = (await textRes.json()) as { code: string };
    expect(textJson.code).toBe("geocoder_not_configured");
  });
});
