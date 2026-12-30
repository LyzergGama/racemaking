import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  alignStepsToPolyline,
  decodePolyline6,
  OpenRouteServiceProvider,
  OsrmRoutingProvider,
  resolveRoutingProvider,
  RoutingError,
  ValhallaRoutingProvider,
} from "./routing";
import { MapTilerGeocodingProvider, parseCoordinateQuery, resolveNavigationGeocoder } from "./search";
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

const SAMPLE_REQ = {
  origin: { lat: -6.535, lng: 106.85 },
  destination: { lat: -6.525, lng: 106.86 },
  profile: "motorcycle" as const,
  avoidTolls: true,
};

describe("Navigation routing providers", () => {
  it("fails closed when no routing provider is explicitly configured", () => {
    expect(resolveRoutingProvider({})).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "osrm" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "valhalla" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "ors" })).toBeNull();
    expect(resolveRoutingProvider({ NAVIGATION_ROUTING_PROVIDER: "osrm", NAVIGATION_ROUTING_BASE_URL: "ftp://bad" })).toBeNull();
  });

  it("resolves OSRM, Valhalla, and ORS providers from explicit server env vars", () => {
    const osrm = resolveRoutingProvider({
      NAVIGATION_ROUTING_PROVIDER: "osrm",
      NAVIGATION_ROUTING_BASE_URL: "http://127.0.0.1:5000",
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

  it("OsrmRoutingProvider requests configured profile, excludes tolls when supported, and aligns steps", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              distance: 2150,
              duration: 240,
              geometry: {
                type: "LineString",
                coordinates: [
                  [106.85, -6.535],
                  [106.855, -6.535],
                  [106.855, -6.525],
                  [106.86, -6.525],
                ],
              },
              legs: [
                {
                  steps: [
                    {
                      distance: 550,
                      duration: 60,
                      name: "Jl. Sirkuit Sentul",
                      maneuver: { type: "depart", modifier: "straight", location: [106.85, -6.535], bearing_after: 90 },
                    },
                    {
                      distance: 1100,
                      duration: 120,
                      name: "Jl. MH Thamrin",
                      maneuver: { type: "turn", modifier: "left", location: [106.855, -6.535], bearing_after: 0 },
                    },
                    {
                      distance: 500,
                      duration: 60,
                      name: "Jl. Raya Bogor",
                      maneuver: { type: "turn", modifier: "right", location: [106.855, -6.525], bearing_after: 90 },
                    },
                    {
                      distance: 0,
                      duration: 0,
                      name: "Jl. Raya Bogor",
                      maneuver: { type: "arrive", location: [106.86, -6.525] },
                    },
                  ],
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const provider = new OsrmRoutingProvider({
      baseUrl: "http://127.0.0.1:5000",
      motorcycleProfile: "motorcycle",
      supportsExclude: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const route = await provider.calculateRoute(SAMPLE_REQ);
    expect(calls[0]).toContain("/route/v1/motorcycle/");
    expect(calls[0]).toContain("exclude=toll");
    expect(route.provider).toBe("osrm");
    expect(route.profile).toBe("motorcycle");
    expect(route.distanceM).toBe(2150);
    expect(route.steps).toHaveLength(4);
    expect(route.steps.map((s) => s.geometryIndex)).toEqual([0, 1, 2, 3]);
  });

  it("OsrmRoutingProvider sanitizes upstream failures without leaking URLs or API keys", async () => {
    const provider = new OsrmRoutingProvider({
      baseUrl: "https://secret-router.internal",
      apiKey: "super-secret-token-999",
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED https://secret-router.internal/?key=super-secret-token-999");
      }) as unknown as typeof fetch,
    });

    await expect(provider.calculateRoute(SAMPLE_REQ)).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof RoutingError &&
        err.code === "provider_unavailable" &&
        !err.message.includes("secret-router") &&
        !err.message.includes("super-secret-token")
      );
    });
  });

  it("ValhallaRoutingProvider sends native motorcycle costing with use_tolls=0 and decodes polyline6", async () => {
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

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 1.85, time: 210 },
            legs: [
              {
                shape: encoded,
                maneuvers: [
                  { type: 1, street_names: ["Jl. Sudirman"], length: 0.9, time: 100, begin_shape_index: 0 },
                  { type: 10, street_names: ["Jl. Gatot Subroto"], length: 0.95, time: 110, begin_shape_index: 1 },
                  { type: 4, street_names: ["Jl. Gatot Subroto"], length: 0, time: 0, begin_shape_index: 2 },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      );
    });

    const provider = new ValhallaRoutingProvider({
      baseUrl: "http://127.0.0.1:8002",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const route = await provider.calculateRoute(SAMPLE_REQ);
    expect(capturedBodies[0]?.costing).toBe("motorcycle");
    expect((capturedBodies[0]?.costing_options as Record<string, { use_tolls?: number }>)?.motorcycle?.use_tolls).toBe(0);
    expect(route.distanceM).toBeCloseTo(1850, 0);
    expect(route.steps[1].maneuverType).toBe("turn");
    expect(route.steps[1].modifier).toBe("right");
  });

  it("OpenRouteServiceProvider requests avoid_features tollways and normalizes GeoJSON steps", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: {
                coordinates: [
                  [106.85, -6.535],
                  [106.855, -6.535],
                  [106.86, -6.525],
                ],
              },
              properties: {
                summary: { distance: 1600, duration: 180 },
                segments: [
                  {
                    steps: [
                      { type: 11, name: "Jl. Awal", distance: 600, duration: 70, way_points: [0, 1] },
                      { type: 0, name: "Jl. Tujuan", distance: 1000, duration: 110, way_points: [1, 2] },
                      { type: 10, name: "Jl. Tujuan", distance: 0, duration: 0, way_points: [2, 2] },
                    ],
                  },
                ],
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
    const route = await provider.calculateRoute(SAMPLE_REQ);
    expect((sentBodies[0]?.options as { avoid_features?: string[] })?.avoid_features).toEqual(["tollways"]);
    expect(route.steps[1].modifier).toBe("left");
    expect(route.steps[2].maneuverType).toBe("arrive");
  });

  it("alignStepsToPolyline enforces monotonic geometry indices", () => {
    const coords: [number, number][] = [
      [106.85, -6.535],
      [106.852, -6.535],
      [106.854, -6.535],
      [106.856, -6.535],
    ];
    const aligned = alignStepsToPolyline(coords, [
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
        geometryIndex: 0,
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
        geometryIndex: 0,
      },
    ]);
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

  it("resolveNavigationGeocoder fails closed without config, honors disabled, and never wires Google", () => {
    expect(resolveNavigationGeocoder({})).toBeNull();
    expect(resolveNavigationGeocoder({ GOOGLE_GEOCODING_API_KEY: "should-never-be-used" })).toBeNull();
    expect(resolveNavigationGeocoder({ NAVIGATION_GEOCODER_PROVIDER: "disabled", MAPTILER_API_KEY: "abc" })).toBeNull();
    expect(resolveNavigationGeocoder({ MAPTILER_API_KEY: "abc" })?.id).toBe("maptiler");
    expect(resolveNavigationGeocoder({ PHOTON_BASE_URL: "http://127.0.0.1:2322" })?.id).toBe("photon");
  });

  it("MapTilerGeocodingProvider sends Indonesia country filter & proximity and never leaks key in errors", async () => {
    let seenUrl = "";
    const provider = new MapTilerGeocodingProvider({
      apiKey: "mt-secret-123",
      fetchImpl: (async (url: string | URL | Request) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify({
            features: [
              { id: "place.1", place_name: "Sirkuit Sentul, Bogor", center: [106.858, -6.535] },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    const results = await provider.search("Sentul", { proximity: { lat: -6.53, lon: 106.85 } });
    expect(seenUrl).toContain("country=id");
    expect(seenUrl).toContain("proximity=106.85000%2C-6.53000");
    expect(results[0]).toMatchObject({ label: "Sirkuit Sentul, Bogor", lat: -6.535, lon: 106.858, source: "maptiler" });

    const failing = new MapTilerGeocodingProvider({
      apiKey: "mt-secret-123",
      fetchImpl: (async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch,
    });
    await expect(failing.search("Sentul")).rejects.toSatisfy(
      (e: unknown) => e instanceof Error && !e.message.includes("mt-secret-123"),
    );
  });
});

describe("Navigation Next.js API route handlers", () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it("POST /api/navigation/route rejects malformed payloads with 400 and no-store", async () => {
    const req = new NextRequest("http://localhost/api/navigation/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ origin: { lat: 999, lng: 106.85 } }),
    });
    const res = await routePost(req);
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("invalid_request");
  });

  it("POST /api/navigation/route fails closed with 503 routing_not_configured when unconfigured", async () => {
    delete process.env.NAVIGATION_ROUTING_PROVIDER;
    delete process.env.NAVIGATION_ROUTING_BASE_URL;
    delete process.env.NAVIGATION_ROUTING_API_KEY;
    const req = new NextRequest("http://localhost/api/navigation/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(SAMPLE_REQ),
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
