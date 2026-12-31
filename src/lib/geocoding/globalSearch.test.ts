import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { POST as placesSearchPost } from "@/app/api/places/search/route";
import { POST as navSearchPost } from "@/app/api/navigation/search/route";
import {
  classifyPlaceCategory,
  deduplicatePlaceResults,
  formatPlaceParts,
  normalizeBbox,
  normalizeIndonesianAdminPart,
  postProcessPlaceResults,
  rankPlaceResults,
} from "./normalize";
import { PhotonProvider } from "./photon";
import { GeocodeError, MAPTILER_ATTRIBUTION, PHOTON_ATTRIBUTION, type GeocodeResult } from "./types";
import {
  FallbackGeocodingProvider,
  isEligibleFallbackError,
  MAPTILER_GEO_TYPES,
  MAPTILER_POI_TYPES,
  MapTilerGeocodingProvider,
  resolveGlobalGeocoder,
} from "@/lib/navigation/search";
import { navigationSearchBurstLimiter } from "@/lib/navigation/rateLimit";

describe("Indonesian normalization, classification, deduplication, and global ranking", () => {
  it("normalizes Indonesian administrative names and cleans duplicate prefixes without mangling international names", () => {
    expect(normalizeIndonesianAdminPart("Special Capital Region of Jakarta", true)).toBe("DKI Jakarta");
    expect(normalizeIndonesianAdminPart("Special Region of Yogyakarta", true)).toBe("DI Yogyakarta");
    expect(normalizeIndonesianAdminPart("West Java", true)).toBe("Jawa Barat");
    expect(normalizeIndonesianAdminPart("Kabupaten Bogor", true)).toBe("Kab. Bogor");
    expect(normalizeIndonesianAdminPart("Regency of Badung", true)).toBe("Kab. Badung");
    expect(normalizeIndonesianAdminPart("Kecamatan Babakan Madang", true)).toBe("Kec. Babakan Madang");
    expect(normalizeIndonesianAdminPart("Jl. Jl. Jend. Sudirman", true)).toBe("Jl. Jend. Sudirman");
    // International regions stay intact
    expect(normalizeIndonesianAdminPart("West Java Café", false)).toBe("West Java Café");
    expect(normalizeIndonesianAdminPart("Tokyo Metropolis", false)).toBe("Tokyo Metropolis");
  });

  it("formats deduplicated primary name, subtitle, and full label cleanly", () => {
    const idPlace = formatPlaceParts(
      "Sirkuit Internasional Sentul",
      ["Kecamatan Babakan Madang", "Kabupaten Bogor", "West Java", "Indonesia"],
      "id",
    );
    expect(idPlace).toEqual({
      name: "Sirkuit Internasional Sentul",
      subtitle: "Kec. Babakan Madang, Kab. Bogor, Jawa Barat, Indonesia",
      label: "Sirkuit Internasional Sentul, Kec. Babakan Madang, Kab. Bogor, Jawa Barat, Indonesia",
    });

    // Collapses repeated city token ("Bandung", "Bandung")
    const dupCity = formatPlaceParts("Bandung", ["Bandung", "West Java", "Indonesia"], "id");
    expect(dupCity).toEqual({
      name: "Bandung",
      subtitle: "Jawa Barat, Indonesia",
      label: "Bandung, Jawa Barat, Indonesia",
    });
  });

  it("normalizes bounding boxes including Photon [west, north, east, south] extents", () => {
    expect(normalizeBbox([138.94, 35.89, 139.92, 35.53])).toEqual([138.94, 35.53, 139.92, 35.89]);
    expect(normalizeBbox([106.7, -6.4, 107.0, -6.1])).toEqual([106.7, -6.4, 107.0, -6.1]);
    expect(normalizeBbox([999, 0, 1000, 1])).toBeUndefined();
    expect(normalizeBbox([106.8, -6.2, 106.8, -6.2])).toBeUndefined();
  });

  it("classifies circuits, POIs, streets, addresses, districts, cities, regions, and countries", () => {
    expect(classifyPlaceCategory({ name: "Sirkuit Internasional Sentul", placeTypes: ["poi"] })).toBe("circuit");
    expect(classifyPlaceCategory({ name: "Nürburgring Nordschleife", osmValue: "raceway" })).toBe("circuit");
    expect(classifyPlaceCategory({ name: "Pertamina Mandalika International Circuit" })).toBe("circuit");
    expect(classifyPlaceCategory({ name: "Jl. Jenderal Sudirman", placeTypes: ["street"] })).toBe("street");
    expect(classifyPlaceCategory({ name: "Kopi Nako", osmKey: "amenity", osmValue: "cafe" })).toBe("poi");
    expect(classifyPlaceCategory({ name: "Kemang", placeTypes: ["neighbourhood"] })).toBe("neighborhood");
    expect(classifyPlaceCategory({ name: "Tokyo", placeTypes: ["municipality"] })).toBe("city");
    expect(classifyPlaceCategory({ name: "Jawa Barat", placeTypes: ["region"] })).toBe("region");
    expect(classifyPlaceCategory({ name: "Japan", placeTypes: ["country"] })).toBe("country");
  });

  it("deduplicates identical placeIds and near-duplicate places within 150 m while keeping the richer candidate", () => {
    const poor: GeocodeResult = {
      label: "Sirkuit Sentul, Bogor",
      name: "Sirkuit Sentul",
      lat: -6.535,
      lon: 106.858,
      source: "photon",
    };
    const rich: GeocodeResult = {
      label: "Sirkuit Sentul, Kab. Bogor, Jawa Barat, Indonesia",
      name: "Sirkuit Sentul",
      subtitle: "Kab. Bogor, Jawa Barat, Indonesia",
      lat: -6.5354, // ~44 m away
      lon: 106.8581,
      source: "maptiler",
      placeId: "poi.sentul",
      category: "circuit",
      bbox: [106.85, -6.54, 106.86, -6.53],
      attribution: MAPTILER_ATTRIBUTION,
    };
    const distinctFar: GeocodeResult = {
      label: "Sirkuit Sentul Karting, Bogor",
      name: "Sirkuit Sentul",
      lat: -6.56, // ~2.7 km away — distinct place
      lon: 106.86,
      source: "maptiler",
      placeId: "poi.karting",
    };
    const samePlaceIdDup: GeocodeResult = {
      ...rich,
      bbox: undefined, // less rich duplicate of poi.sentul
    };

    const deduped = deduplicatePlaceResults([poor, rich, samePlaceIdDup, distinctFar]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]).toEqual(rich);
    expect(deduped[1]).toEqual(distinctFar);
  });

  it("prioritizes Indonesia on ambiguous queries while letting exact international queries win cleanly", () => {
    const ambiguous = rankPlaceResults(
      [
        { label: "Solo, Arkansas, USA", name: "Solo", lat: 35.4, lon: -92.9, source: "maptiler", countryCode: "us" },
        { label: "Solo, Jawa Tengah, Indonesia", name: "Solo", lat: -7.57, lon: 110.82, source: "maptiler", countryCode: "id" },
      ],
      "Solo",
    );
    expect(ambiguous[0].countryCode).toBe("id");

    // Exact international city match ("Tokyo") beats an Indonesian restaurant containing "Tokyo"
    const international = rankPlaceResults(
      [
        { label: "Tokyo, Japan", name: "Tokyo", lat: 35.6762, lon: 139.6503, source: "maptiler", countryCode: "jp" },
        { label: "Tokyo Belly, DKI Jakarta, Indonesia", name: "Tokyo Belly", lat: -6.19, lon: 106.82, source: "maptiler", countryCode: "id" },
      ],
      "Tokyo",
    );
    expect(international[0].name).toBe("Tokyo");
    expect(international[0].countryCode).toBe("jp");

    // Passive proximity tie-breaker prioritizes nearby match when relevance is otherwise tied
    const proxRanked = postProcessPlaceResults(
      [
        { label: "Jalan Merdeka, Surabaya, Indonesia", name: "Jalan Merdeka", lat: -7.25, lon: 112.75, source: "maptiler", countryCode: "id" },
        { label: "Jalan Merdeka, Bandung, Indonesia", name: "Jalan Merdeka", lat: -6.91, lon: 107.61, source: "maptiler", countryCode: "id" },
      ],
      "Jalan Merdeka",
      { proximity: { lat: -6.914, lon: 107.609 }, limit: 6 },
    );
    expect(proxRanked[0].label).toContain("Bandung");
  });
});

describe("MapTiler primary + Photon fallback geocoding architecture", () => {
  it("MapTilerGeocodingProvider queries globally (no country=id lock-in), uses autocomplete + passive proximity, and never leaks API key", async () => {
    const seenUrls: string[] = [];
    const mt = new MapTilerGeocodingProvider({
      apiKey: "MT_TOP_SECRET_999",
      fetchImpl: (async (url: string | URL | Request) => {
        seenUrls.push(String(url));
        return new Response(
          JSON.stringify({
            features: [
              {
                id: "municipality.tokyo",
                text: "Tokyo",
                place_name: "Tokyo, Japan",
                place_type: ["municipality"],
                center: [139.6503, 35.6762],
                bbox: [138.94, 35.53, 139.92, 35.89],
                properties: { country_code: "jp" },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const results = await mt.search("Tokyo", { proximity: { lat: -6.53, lon: 106.85 } });
    expect(seenUrls[0]).not.toContain("country=id");
    expect(seenUrls[0]).toContain("autocomplete=true");
    expect(seenUrls[0]).toContain("language=id%2Cen");
    expect(seenUrls[0]).toContain("proximity=106.85000%2C-6.53000");
    expect(results[0]).toMatchObject({
      name: "Tokyo",
      subtitle: "Japan",
      label: "Tokyo, Japan",
      lat: 35.6762,
      lon: 139.6503,
      countryCode: "jp",
      category: "city",
      bbox: [138.94, 35.53, 139.92, 35.89],
      attribution: MAPTILER_ATTRIBUTION,
    });

    // API key never leaks on upstream error
    const failingMt = new MapTilerGeocodingProvider({
      apiKey: "MT_TOP_SECRET_999",
      fetchImpl: (async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch,
    });
    await expect(failingMt.search("Sentul")).rejects.toSatisfy(
      (err: unknown) => err instanceof GeocodeError && err.status === 403 && !err.message.includes("MT_TOP_SECRET_999"),
    );
  });

  it("PhotonProvider supports global search without Indonesia bbox lock-in when global: true", async () => {
    let seenUrl = "";
    const ph = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: (async (url: string | URL | Request) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [6.9475, 50.3356] },
                properties: {
                  osm_id: 42,
                  osm_type: "W",
                  osm_key: "highway",
                  osm_value: "raceway",
                  name: "Nürburgring",
                  state: "Rhineland-Palatinate",
                  country: "Germany",
                  countrycode: "DE",
                  extent: [6.92, 50.38, 6.99, 50.32],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const results = await ph.search("Nurburgring");
    expect(seenUrl).not.toContain("bbox=");
    expect(seenUrl).toContain("location_bias_scale=0.25");
    expect(results[0]).toMatchObject({
      name: "Nürburgring",
      category: "circuit",
      countryCode: "de",
      placeId: "W:42",
      bbox: [6.92, 50.32, 6.99, 50.38],
      attribution: PHOTON_ATTRIBUTION,
    });
  });

  it("FallbackGeocodingProvider uses MapTiler primary, falls back to Photon on eligible errors, and skips fallback on 400 or AbortError", async () => {
    const photonFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [107.6191, -6.9175] },
              properties: { name: "Bandung", state: "West Java", country: "Indonesia", countrycode: "ID", type: "city" },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const photon = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: photonFetch as unknown as typeof fetch,
    });

    // 1. Primary succeeds -> Photon NOT called
    const okPrimary = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            features: [{ id: "m1", text: "Bandung", place_name: "Bandung, West Java, Indonesia", center: [107.6191, -6.9175], properties: { country_code: "id" } }],
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });
    const okChain = new FallbackGeocodingProvider(okPrimary, photon);
    const okOutcome = await okChain.searchWithMeta("Bandung");
    expect(okOutcome.provider).toBe("maptiler");
    expect(okOutcome.fallbackUsed).toBe(false);
    expect(okOutcome.attribution).toBe(MAPTILER_ATTRIBUTION);
    expect(photonFetch).not.toHaveBeenCalled();

    // 2. Primary fails with eligible statuses (503, 429, 401, network error, invalid JSON, timeout) -> Photon fallback
    const eligibleFailures: Array<() => Promise<Response>> = [
      async () => new Response("Service Unavailable", { status: 503 }),
      async () => new Response("Too Many Requests", { status: 429 }),
      async () => new Response("Unauthorized", { status: 401 }),
      async () => new Response("not-json", { status: 200 }),
      async () => {
        throw new TypeError("fetch failed");
      },
    ];

    for (const failFn of eligibleFailures) {
      photonFetch.mockClear();
      const brokenPrimary = new MapTilerGeocodingProvider({
        apiKey: "key",
        fetchImpl: failFn as unknown as typeof fetch,
      });
      const chain = new FallbackGeocodingProvider(brokenPrimary, photon);
      const outcome = await chain.searchWithMeta("Bandung");
      expect(photonFetch).toHaveBeenCalledTimes(1);
      expect(outcome.provider).toBe("photon");
      expect(outcome.fallbackUsed).toBe(true);
      expect(outcome.attribution).toBe(PHOTON_ATTRIBUTION);
      expect(outcome.results[0].label).toBe("Bandung, Jawa Barat, Indonesia");
    }

    // 3. Primary times out -> independent per-attempt timeout allows Photon fallback to succeed!
    photonFetch.mockClear();
    const hangingPrimary = new MapTilerGeocodingProvider({
      apiKey: "key",
      timeoutMs: 30,
      fetchImpl: ((_u: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError")));
        })) as unknown as typeof fetch,
    });
    const timeoutOutcome = await new FallbackGeocodingProvider(hangingPrimary, photon).searchWithMeta("Bandung");
    expect(photonFetch).toHaveBeenCalledTimes(1);
    expect(timeoutOutcome.fallbackUsed).toBe(true);

    // 4. Primary returns 400 Bad Request -> NOT eligible for fallback
    photonFetch.mockClear();
    const badReqPrimary = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: (async () => new Response("Bad Request", { status: 400 })) as unknown as typeof fetch,
    });
    await expect(new FallbackGeocodingProvider(badReqPrimary, photon).searchWithMeta("Bandung")).rejects.toMatchObject({
      status: 400,
    });
    expect(photonFetch).not.toHaveBeenCalled();

    // 5. Caller aborts -> NOT eligible for fallback
    expect(isEligibleFallbackError(new DOMException("aborted", "AbortError"))).toBe(false);
    const ac = new AbortController();
    ac.abort();
    expect(isEligibleFallbackError(new GeocodeError("err", 503), ac.signal)).toBe(false);

    // 6. Both providers unavailable -> honest 502 error (never invents results)
    const downPrimary = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: (async () => new Response("down", { status: 503 })) as unknown as typeof fetch,
    });
    const downFallback = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: (async () => new Response("down", { status: 503 })) as unknown as typeof fetch,
    });
    await expect(new FallbackGeocodingProvider(downPrimary, downFallback).searchWithMeta("Bandung")).rejects.toMatchObject({
      status: 502,
    });

    // 7. Both providers rate limited -> honest 429 error
    const rlPrimary = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: (async () => new Response("rl", { status: 429 })) as unknown as typeof fetch,
    });
    const rlFallback = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: (async () => new Response("rl", { status: 429 })) as unknown as typeof fetch,
    });
    await expect(new FallbackGeocodingProvider(rlPrimary, rlFallback).searchWithMeta("Bandung")).rejects.toMatchObject({
      status: 429,
    });
  });

  it("resolveGlobalGeocoder wires FallbackGeocodingProvider when both MapTiler and Photon are configured, respects fallback disable, and never wires Google", () => {
    const both = resolveGlobalGeocoder({
      MAPTILER_API_KEY: "mt-key",
      PHOTON_BASE_URL: "http://127.0.0.1:2322",
    });
    expect(both).toBeInstanceOf(FallbackGeocodingProvider);
    expect(both?.id).toBe("maptiler");

    const noFallback = resolveGlobalGeocoder({
      MAPTILER_API_KEY: "mt-key",
      PHOTON_BASE_URL: "http://127.0.0.1:2322",
      NAVIGATION_GEOCODER_FALLBACK: "disabled",
    });
    expect(noFallback).toBeInstanceOf(MapTilerGeocodingProvider);

    expect(resolveGlobalGeocoder({ GOOGLE_GEOCODING_API_KEY: "never-allowed" })).toBeNull();
  });
});

describe("/api/places/search & /api/navigation/search shared API route", () => {
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
    navigationSearchBurstLimiter.reset();
    vi.restoreAllMocks();
  });

  it("returns MapTiler results for Indonesian and international queries with private no-store headers", async () => {
    process.env.MAPTILER_API_KEY = "mt-test-secret";
    process.env.PHOTON_BASE_URL = "http://127.0.0.1:2322";
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("Tokyo")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                id: "city.tokyo",
                text: "Tokyo",
                place_name: "Tokyo, Japan",
                place_type: ["municipality"],
                center: [139.6503, 35.6762],
                bbox: [138.94, 35.53, 139.92, 35.89],
                properties: { country_code: "jp" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              id: "poi.sentul",
              text_id: "Sirkuit Internasional Sentul",
              place_name_id: "Sirkuit Internasional Sentul, Kabupaten Bogor, West Java, Indonesia",
              place_type: ["poi"],
              center: [106.8581, -6.5352],
              properties: { country_code: "id" },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const reqId = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ query: "Sirkuit Sentul", proximity: { lat: -6.2, lng: 106.8 } }),
    });
    const resId = await placesSearchPost(reqId);
    expect(resId.status).toBe(200);
    expect(resId.headers.get("Cache-Control")).toContain("no-store");
    const bodyId = (await resId.json()) as { results: Array<{ name?: string; subtitle?: string; category?: string }>; provider: string; fallbackUsed: boolean; attribution: string };
    expect(bodyId.provider).toBe("maptiler");
    expect(bodyId.fallbackUsed).toBe(false);
    expect(bodyId.attribution).toBe(MAPTILER_ATTRIBUTION);
    expect(bodyId.results[0]).toMatchObject({
      name: "Sirkuit Internasional Sentul",
      subtitle: "Kab. Bogor, Jawa Barat, Indonesia",
      category: "circuit",
    });

    // International query via /api/navigation/search uses the exact same handler
    const reqIntl = new NextRequest("http://localhost/api/navigation/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ query: "Tokyo" }),
    });
    const resIntl = await navSearchPost(reqIntl);
    expect(resIntl.status).toBe(200);
    const bodyIntl = (await resIntl.json()) as { results: Array<{ name?: string; countryCode?: string; bbox?: number[] }> };
    expect(bodyIntl.results[0]).toMatchObject({
      name: "Tokyo",
      countryCode: "jp",
      bbox: [138.94, 35.53, 139.92, 35.89],
    });
  });

  it("automatically falls back to Photon when MapTiler fails and returns honest 502 when both fail", async () => {
    process.env.MAPTILER_API_KEY = "mt-test-secret";
    process.env.PHOTON_BASE_URL = "http://127.0.0.1:2322";
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("api.maptiler.com")) {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [107.6191, -6.9175] },
              properties: { name: "Bandung", state: "West Java", country: "Indonesia", countrycode: "ID", type: "city" },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const req = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.20" },
      body: JSON.stringify({ query: "Bandung" }),
    });
    const res = await placesSearchPost(req);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { provider: string; fallbackUsed: boolean; attribution: string; results: Array<{ name?: string }> };
    expect(data.provider).toBe("photon");
    expect(data.fallbackUsed).toBe(true);
    expect(data.attribution).toBe(PHOTON_ATTRIBUTION);
    expect(data.results[0].name).toBe("Bandung");

    // Both providers fail -> 502 provider_unavailable, zero invented results
    globalThis.fetch = vi.fn(async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
    const reqDown = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.20" },
      body: JSON.stringify({ query: "Bandung" }),
    });
    const resDown = await placesSearchPost(reqDown);
    expect(resDown.status).toBe(502);
    const errBody = (await resDown.json()) as { code: string; results?: unknown };
    expect(errBody.code).toBe("provider_unavailable");
    expect(errBody.results).toBeUndefined();
  });

  it("rejects empty/short/long queries, enforces 4 KB limit & burst rate limit, and fails closed when unconfigured", async () => {
    delete process.env.MAPTILER_API_KEY;
    delete process.env.PHOTON_BASE_URL;
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    for (const badQuery of ["", " ", "a", "x".repeat(161)]) {
      const req = new NextRequest("http://localhost/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.30" },
        body: JSON.stringify({ query: badQuery }),
      });
      const res = await placesSearchPost(req);
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toContain("no-store");
    }

    // Unconfigured provider fails closed with 503
    const uncfgReq = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.30" },
      body: JSON.stringify({ query: "Jakarta" }),
    });
    const uncfgRes = await placesSearchPost(uncfgReq);
    expect(uncfgRes.status).toBe(503);
    expect(((await uncfgRes.json()) as { code: string }).code).toBe("geocoder_not_configured");

    // Coordinates still resolve locally with zero provider calls
    const coordReq = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.30" },
      body: JSON.stringify({ query: "-6.53520, 106.85810" }),
    });
    const coordRes = await placesSearchPost(coordReq);
    expect(coordRes.status).toBe(200);
    const coordBody = (await coordRes.json()) as { results: Array<{ category?: string; lat: number; lng: number }> };
    expect(coordBody.results[0]).toMatchObject({ category: "coordinates", lat: -6.5352, lng: 106.8581 });

    // Burst rate limiting enforces 429 with Retry-After
    for (let i = 0; i < 65; i++) {
      const r = await placesSearchPost(
        new NextRequest("http://localhost/api/places/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.31" },
          body: JSON.stringify({ query: "Jakarta" }),
        }),
      );
      if (r.status === 429) {
        expect(Number(r.headers.get("Retry-After"))).toBeGreaterThan(0);
        return;
      }
    }
    throw new Error("Expected burst limiter to trigger 429");
  });

  it("reproduces MapTiler HTTP 403 without Photon: never calls public Photon, returns 502, and emits sanitized diagnostics with zero secret/query/coordinate leaks", async () => {
    const fakeSecret = "MT_PRIVATE_BACKEND_KEY_DO_NOT_LOG";
    const sensitiveQuery = "Rumah Rahasia Kemang";
    const sensitiveLat = -6.26123;
    const sensitiveLng = 106.81456;
    const clientIp = "198.51.100.77";

    process.env.MAPTILER_API_KEY = fakeSecret;
    delete process.env.PHOTON_BASE_URL;
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    const calledUrls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calledUrls.push(String(url));
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response("Forbidden: Origin not allowed", { status: 403 });
    }) as unknown as typeof fetch;

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const req = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": clientIp },
      body: JSON.stringify({
        query: sensitiveQuery,
        proximity: { lat: sensitiveLat, lng: sensitiveLng },
      }),
    });
    const res = await placesSearchPost(req);
    const bodyText = await res.text();
    const body = JSON.parse(bodyText) as { code: string; message: string };

    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(body).toEqual({ code: "provider_unavailable", message: "Place search failed" });

    // Must issue both concurrent MapTiler queries (geographic + POI) and NOT fall back to public photon.komoot.io
    expect(calledUrls).toHaveLength(2);
    expect(calledUrls.every((u) => u.startsWith("https://api.maptiler.com/geocoding/"))).toBe(true);
    expect(calledUrls.some((u) => new URL(u).searchParams.get("types") === MAPTILER_GEO_TYPES)).toBe(true);
    expect(calledUrls.some((u) => new URL(u).searchParams.get("types") === MAPTILER_POI_TYPES)).toBe(true);
    expect(calledUrls.some((u) => u.includes("photon"))).toBe(false);
    // Server-to-server requests send explicit User-Agent and no spoofed browser Origin/Referer
    for (const hdrs of seenHeaders) {
      expect(hdrs["User-Agent"]).toBe("RaceMAKING-Server/1.0");
      expect(hdrs.Origin).toBeUndefined();
      expect(hdrs.Referer).toBeUndefined();
    }

    // Emits exactly one strictly sanitized operational diagnostic record
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const loggedRaw = String(warnSpy.mock.calls[0][0]);
    const logged = JSON.parse(loggedRaw) as Record<string, unknown>;
    expect(logged).toEqual({
      event: "place_search_provider_error",
      provider: "maptiler",
      upstreamStatus: 403,
      reason: "auth_or_origin_restricted",
      fallbackConfigured: false,
      fallbackAttempted: false,
    });

    // Zero secret, query, IP, raw upstream body, or coordinate leakage in logs or HTTP response
    for (const text of [loggedRaw, bodyText]) {
      expect(text).not.toContain(fakeSecret);
      expect(text).not.toContain(sensitiveQuery);
      expect(text).not.toContain(String(sensitiveLat));
      expect(text).not.toContain(String(sensitiveLng));
      expect(text).not.toContain(clientIp);
      expect(text).not.toContain("Origin not allowed");
      expect(text).not.toContain("api.maptiler.com");
    }
  });

  it("logs sanitized fallback and dual-failure diagnostics when MapTiler returns 403 and Photon is configured", async () => {
    process.env.MAPTILER_API_KEY = "MT_SECRET_DUAL_CHECK";
    process.env.PHOTON_BASE_URL = "http://127.0.0.1:2322";
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    // 1. Primary 403 -> Photon 200 recovery logs place_search_provider_fallback
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("api.maptiler.com")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [107.6191, -6.9175] },
              properties: { name: "Bandung", state: "West Java", country: "Indonesia", countrycode: "ID" },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const resOk = await placesSearchPost(
      new NextRequest("http://localhost/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.41" },
        body: JSON.stringify({ query: "Bandung" }),
      }),
    );
    expect(resOk.status).toBe(200);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warnSpy.mock.calls[0][0]))).toEqual({
      event: "place_search_provider_fallback",
      primaryProvider: "maptiler",
      primaryStatus: 403,
      primaryReason: "auth_or_origin_restricted",
      fallbackProvider: "photon",
    });

    // 2. Primary 403 + Fallback 503 logs BOTH primary and fallback status/reason safely
    warnSpy.mockClear();
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("api.maptiler.com")) return new Response("Forbidden", { status: 403 });
      return new Response("Service Unavailable", { status: 503 });
    }) as unknown as typeof fetch;

    const resBothDown = await placesSearchPost(
      new NextRequest("http://localhost/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.41" },
        body: JSON.stringify({ query: "Bandung" }),
      }),
    );
    expect(resBothDown.status).toBe(502);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warnSpy.mock.calls[0][0]))).toEqual({
      event: "place_search_provider_error",
      provider: "maptiler",
      upstreamStatus: 403,
      reason: "auth_or_origin_restricted",
      fallbackConfigured: true,
      fallbackAttempted: true,
      fallbackProvider: "photon",
      fallbackStatus: 503,
      fallbackReason: "upstream_error",
    });
  });

  it("keeps browser map keys strictly separate from server MAPTILER_API_KEY, strips accidental env quotes, normalizes slashes, and bounds long addresses", async () => {
    // Browser tile key env vars MUST NEVER be reused as server geocoding credentials
    expect(
      resolveGlobalGeocoder({
        NEXT_PUBLIC_MAP_API_KEY: "browser-origin-restricted-key",
        NEXT_PUBLIC_MAP_STYLE_URL: "https://api.maptiler.com/maps/streets/style.json?key=browser-origin-restricted-key",
      }),
    ).toBeNull();

    // Accidental surrounding quotes in MAPTILER_API_KEY are stripped cleanly; slashes in query are normalized
    process.env.MAPTILER_API_KEY = ' "mt-clean-backend-key" ';
    delete process.env.PHOTON_BASE_URL;
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    let seenUrl = "";
    const veryLongAddress = `Jl. ${"Panjang Sekali ".repeat(30)}Kabupaten Bogor, West Java, Indonesia`;
    globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
      seenUrl = String(url);
      return new Response(
        JSON.stringify({
          features: [
            {
              id: `poi.${"9".repeat(250)}`,
              text: "Sentul",
              place_name: veryLongAddress,
              place_type: ["address"],
              center: [106.8581, -6.5352],
              properties: { country_code: "id" },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const res = await placesSearchPost(
      new NextRequest("http://localhost/api/places/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.42" },
        body: JSON.stringify({ query: "Jl. Raya Km 5/6" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(seenUrl).toContain("key=mt-clean-backend-key");
    expect(seenUrl).not.toContain("%22");
    expect(seenUrl).not.toContain("%2F");

    const data = (await res.json()) as { results: Array<{ label: string; placeId?: string }> };
    expect(data.results).toHaveLength(1);
    expect(data.results[0].label.length).toBeLessThanOrEqual(300);
    expect(data.results[0].placeId!.length).toBeLessThanOrEqual(200);
  });

  it("enforces strict private-location & authorization isolation (zero Supabase/session access and only sanitized diagnostics)", () => {
    const handlerSrc = readFileSync(path.join(process.cwd(), "src/lib/geocoding/apiHandler.ts"), "utf8");
    const routeSrc = readFileSync(path.join(process.cwd(), "src/app/api/places/search/route.ts"), "utf8");
    const searchSrc = readFileSync(path.join(process.cwd(), "src/lib/navigation/search.ts"), "utf8");

    for (const rawSrc of [handlerSrc, routeSrc, searchSrc]) {
      const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(codeOnly).not.toMatch(/createClient|@\/lib\/supabase|service_role|meeting_point|session_participants|from\(["']sessions["']\)/);
    }

    // route.ts and search.ts must have zero console calls; apiHandler.ts may ONLY call console.warn inside emitSafeDiagnostic
    for (const rawSrc of [routeSrc, searchSrc]) {
      const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(codeOnly).not.toMatch(/console\.(log|info|debug|warn|error)/);
    }
    const handlerCode = handlerSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const consoleMatches = handlerCode.match(/console\.\w+\([^)]*\)/g) ?? [];
    expect(consoleMatches).toEqual(["console.warn(JSON.stringify(diag)"]);
  });
});

describe("Dual MapTiler Geo + POI search (M10 POI discovery improvement)", () => {
  const prevEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  afterEach(() => {
    process.env = { ...prevEnv };
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
    navigationSearchBurstLimiter.reset();
  });

  it("issues concurrent Geo + POI MapTiler queries preserving autocomplete, fuzzyMatch, language, proximity, and limit", async () => {
    const calls: URL[] = [];
    let inflight = 0;
    let maxInflight = 0;

    const mt = new MapTilerGeocodingProvider({
      apiKey: "mt-dual-key",
      fetchImpl: (async (url: string | URL | Request) => {
        calls.push(new URL(String(url)));
        inflight += 1;
        maxInflight = Math.max(maxInflight, inflight);
        await new Promise((r) => setTimeout(r, 15));
        inflight -= 1;
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      }) as unknown as typeof fetch,
    });

    await mt.search("Shell BSD 4", {
      limit: 7,
      proximity: { lat: -6.30123, lon: 106.66456 },
    });

    expect(calls).toHaveLength(2);
    expect(maxInflight).toBe(2);

    const typesSeen = calls.map((u) => u.searchParams.get("types")).sort();
    expect(typesSeen).toEqual([MAPTILER_GEO_TYPES, MAPTILER_POI_TYPES].sort());

    for (const u of calls) {
      expect(u.searchParams.get("autocomplete")).toBe("true");
      expect(u.searchParams.get("fuzzyMatch")).toBe("true");
      expect(u.searchParams.get("language")).toBe("id,en");
      expect(u.searchParams.get("proximity")).toBe("106.66456,-6.30123");
      // MapTiler upstream requests include +4 headroom (capped at 10) for dedup/ranking; postProcessPlaceResults enforces exact client limit
      expect(u.searchParams.get("limit")).toBe("10");
      expect(u.searchParams.get("country")).toBeNull();
    }
  });

  it('finds specific POIs like "Shell BSD 4" and ranks exact POI matches above broader area hits with full metadata', async () => {
    process.env.MAPTILER_API_KEY = "mt-poi-key";
    delete process.env.PHOTON_BASE_URL;
    delete process.env.NAVIGATION_GEOCODER_PROVIDER;

    globalThis.fetch = vi.fn(async (rawUrl: string | URL | Request) => {
      const u = new URL(String(rawUrl));
      const types = u.searchParams.get("types");
      if (types === MAPTILER_POI_TYPES) {
        return new Response(
          JSON.stringify({
            features: [
              {
                id: "poi.shell_bsd_4",
                text_id: "Shell BSD 4",
                place_name_id: "Shell BSD 4, Jl. Pahlawan Seribu, Tangerang Selatan, Banten, Indonesia",
                place_type: ["poi"],
                relevance: 0.96,
                center: [106.6651, -6.3022],
                properties: { country_code: "id", categories: ["fuel", "gas_station"] },
              },
              {
                id: "poi.shell_bsd_1",
                text_id: "Shell BSD 1",
                place_name_id: "Shell BSD 1, Jl. Letnan Sutopo, Tangerang Selatan, Banten, Indonesia",
                place_type: ["poi"],
                relevance: 0.85,
                center: [106.6789, -6.2981],
                properties: { country_code: "id" },
              },
            ],
          }),
          { status: 200 },
        );
      }

      // Geographic stream returns broader area matches (what previously hid Shell BSD 4)
      return new Response(
        JSON.stringify({
          features: [
            {
              id: "place.bsd_city",
              text_id: "BSD City",
              place_name_id: "BSD City, Kabupaten Tangerang, Banten, Indonesia",
              place_type: ["place"],
              relevance: 0.92,
              center: [106.6525, -6.3018],
              properties: { country_code: "id" },
            },
            {
              id: "municipality.tangsel",
              text_id: "Tangerang Selatan",
              place_name_id: "Tangerang Selatan, Banten, Indonesia",
              place_type: ["municipality"],
              relevance: 0.8,
              center: [106.7178, -6.2886],
              properties: { country_code: "id" },
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const req = new NextRequest("http://localhost/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.50" },
      body: JSON.stringify({
        query: "Shell BSD 4",
        proximity: { lat: -6.3, lng: 106.66 },
        limit: 3,
      }),
    });
    const res = await placesSearchPost(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      provider: string;
      attribution: string;
      results: Array<{ name: string; label: string; category?: string; lat: number; lng: number; placeId?: string }>;
    };

    expect(body.provider).toBe("maptiler");
    expect(body.attribution).toBe(MAPTILER_ATTRIBUTION);
    expect(body.results).toHaveLength(3);
    expect(body.results[0]).toMatchObject({
      name: "Shell BSD 4",
      category: "poi",
      lat: -6.3022,
      lng: 106.6651,
      placeId: "poi.shell_bsd_4",
    });
    expect(body.results[0].label).toContain("Shell BSD 4");
  });

  it("merges, deduplicates overlapping Geo + POI hits (placeId & <=45 m contained name), respects limit, and uses proximity as ranking preference only", async () => {
    const mt = new MapTilerGeocodingProvider({
      apiKey: "mt-merge-key",
      fetchImpl: (async (rawUrl: string | URL | Request) => {
        const u = new URL(String(rawUrl));
        if (u.searchParams.get("types") === MAPTILER_POI_TYPES) {
          return new Response(
            JSON.stringify({
              features: [
                {
                  id: "poi.spbu_exact",
                  text_id: "SPBU Shell BSD 4",
                  place_name_id: "SPBU Shell BSD 4, Jl. Pahlawan Seribu, Tangerang Selatan, Banten, Indonesia",
                  place_type: ["poi"],
                  relevance: 0.95,
                  center: [106.66512, -6.30221], // ~3 m from geo hit
                  properties: { country_code: "id" },
                },
                {
                  id: "poi.shell_surabaya",
                  text_id: "Shell Dharmahusada",
                  place_name_id: "Shell Dharmahusada, Surabaya, Jawa Timur, Indonesia",
                  place_type: ["poi"],
                  relevance: 0.9,
                  center: [112.7688, -7.2654], // ~680 km away — must NOT be filtered out by proximity
                  properties: { country_code: "id" },
                },
                {
                  id: "poi.dup_id",
                  text_id: "Shell Bintaro",
                  place_name_id: "Shell Bintaro, Tangerang Selatan, Banten, Indonesia",
                  place_type: ["poi"],
                  relevance: 0.88,
                  center: [106.731, -6.275],
                  properties: { country_code: "id" },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            features: [
              {
                id: "address.shell_bsd_4",
                text_id: "Shell BSD 4",
                place_name_id: "Shell BSD 4, Tangerang Selatan, Indonesia",
                place_type: ["address"],
                relevance: 0.8,
                center: [106.6651, -6.3022], // <=45 m contained-name dup of SPBU Shell BSD 4
                properties: { country_code: "id" },
              },
              {
                id: "poi.dup_id",
                text_id: "Shell Bintaro",
                place_name_id: "Shell Bintaro",
                place_type: ["address"],
                center: [106.731, -6.275], // same placeId dup
                properties: { country_code: "id" },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const raw = await mt.search("Shell", { proximity: { lat: -6.302, lon: 106.665 }, limit: 6 });
    const processed = postProcessPlaceResults(raw, "Shell", {
      proximity: { lat: -6.302, lon: 106.665 },
      limit: 3,
    });

    // 5 raw hits collapse cleanly into 3 distinct locations (BSD 4 deduped, Bintaro deduped, Surabaya kept!)
    expect(processed).toHaveLength(3);
    expect(processed.map((r) => r.name)).toContain("Shell Dharmahusada");
    // Closer Tangerang Selatan Shell stations rank ahead of distant Surabaya Shell when equally matching "Shell"
    expect(processed[2].name).toBe("Shell Dharmahusada");
  });

  it("handles partial success gracefully: returns Geo when POI fails, returns POI when Geo fails, with zero Photon fallback", async () => {
    const photonFetch = vi.fn(async () => new Response(JSON.stringify({ features: [] }), { status: 200 }));
    const photon = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: photonFetch as unknown as typeof fetch,
    });

    // Case A: POI fails (503), Geo succeeds -> returns Geo results
    const geoOnlyMt = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: (async (rawUrl: string | URL | Request) => {
        if (new URL(String(rawUrl)).searchParams.get("types") === MAPTILER_POI_TYPES) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            features: [
              {
                id: "place.bsd",
                text_id: "BSD City",
                place_name_id: "BSD City, Banten, Indonesia",
                place_type: ["place"],
                center: [106.6525, -6.3018],
                properties: { country_code: "id" },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const outcomeA = await new FallbackGeocodingProvider(geoOnlyMt, photon).searchWithMeta("BSD City");
    expect(outcomeA.provider).toBe("maptiler");
    expect(outcomeA.fallbackUsed).toBe(false);
    expect(outcomeA.results).toHaveLength(1);
    expect(outcomeA.results[0].name).toBe("BSD City");
    expect(photonFetch).not.toHaveBeenCalled();

    // Case B: Geo times out, POI succeeds -> returns POI results
    const poiOnlyMt = new MapTilerGeocodingProvider({
      apiKey: "key",
      timeoutMs: 25,
      fetchImpl: ((rawUrl: string | URL | Request, init?: RequestInit) => {
        if (new URL(String(rawUrl)).searchParams.get("types") === MAPTILER_GEO_TYPES) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError")),
            );
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              features: [
                {
                  id: "poi.shell_bsd_4",
                  text_id: "Shell BSD 4",
                  place_name_id: "Shell BSD 4, Tangerang Selatan, Banten, Indonesia",
                  place_type: ["poi"],
                  center: [106.6651, -6.3022],
                  properties: { country_code: "id" },
                },
              ],
            }),
            { status: 200 },
          ),
        );
      }) as unknown as typeof fetch,
    });

    const outcomeB = await new FallbackGeocodingProvider(poiOnlyMt, photon).searchWithMeta("Shell BSD 4");
    expect(outcomeB.provider).toBe("maptiler");
    expect(outcomeB.fallbackUsed).toBe(false);
    expect(outcomeB.results).toHaveLength(1);
    expect(outcomeB.results[0].name).toBe("Shell BSD 4");
    expect(photonFetch).not.toHaveBeenCalled();
  });

  it("propagates caller AbortSignal cleanly to both concurrent MapTiler queries without falling back to Photon", async () => {
    const photonFetch = vi.fn(async () => new Response(JSON.stringify({ features: [] }), { status: 200 }));
    const photon = new PhotonProvider({
      baseUrl: "http://127.0.0.1:2322",
      minIntervalMs: 0,
      global: true,
      fetchImpl: photonFetch as unknown as typeof fetch,
    });

    let abortedCount = 0;
    const slowMt = new MapTilerGeocodingProvider({
      apiKey: "key",
      fetchImpl: ((_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortedCount += 1;
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
        })) as unknown as typeof fetch,
    });

    const ac = new AbortController();
    const pending = new FallbackGeocodingProvider(slowMt, photon).searchWithMeta("Shell BSD 4", {
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(new DOMException("User cancelled", "AbortError")), 15);

    await expect(pending).rejects.toSatisfy((err: unknown) => (err as { name?: string })?.name === "AbortError");
    expect(abortedCount).toBe(2);
    expect(photonFetch).not.toHaveBeenCalled();
  });
});

