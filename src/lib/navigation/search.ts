import { classifyPlaceCategory, formatPlaceParts, normalizeBbox } from "@/lib/geocoding/normalize";
import { PhotonProvider } from "@/lib/geocoding/photon";
import {
  GeocodeError,
  MAPTILER_ATTRIBUTION,
  PHOTON_ATTRIBUTION,
  type GeocodingProvider,
  type GeocodeResult,
  type GeocodeSearchOutcome,
  type SearchOptions,
} from "@/lib/geocoding/types";
import type { PlaceSearchResult } from "@/features/search/types";
import { parseSafeProviderBaseUrl } from "./rateLimit";

/**
 * Shared server-side global place & destination search layer (ADR 0007 / ADR 0020 / M10).
 *
 * Reuses RaceMAKING's existing GeocodingProvider abstraction (`src/lib/geocoding/`):
 *   - Direct coordinate input (`-6.535, 106.850`) always resolves locally with zero network calls.
 *   - MapTiler Geocoding (`MAPTILER_API_KEY`, server-only) is the PRIMARY geocoder (MapLibre-compatible terms).
 *   - Self-hosted Photon (`PHOTON_BASE_URL`) is the AUTOMATIC FALLBACK on eligible MapTiler failures (5xx, 429,
 *     401/403, timeout/network, malformed JSON).
 *   - Supports Indonesian and international searches without hard country lock-in; biases toward Indonesia
 *     by default or toward passive user location when already available.
 *   - Google Geocoding is NEVER wired here (ADR 0007 prohibits displaying Google Geocoding results on MapLibre).
 */

type FetchLike = typeof fetch;

const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/;
// Soft proximity anchor (Jakarta) used when no user proximity is supplied so Indonesian queries
// prioritize Indonesia while international queries (Tokyo, Nürburgring, Sepang, etc.) still resolve globally.
const DEFAULT_INDONESIA_PROXIMITY = { lat: -6.2088, lon: 106.8456 };

export function parseCoordinateQuery(query: string): PlaceSearchResult | null {
  const m = query.match(COORD_PATTERN);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return {
    label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    lat,
    lng,
    source: "coordinates",
  };
}

type MapTilerContextItem = {
  id?: string;
  text?: string;
  text_id?: string;
  country_code?: string;
  short_code?: string;
};

type MapTilerFeature = {
  id?: string;
  text?: string;
  text_id?: string;
  place_name?: string;
  place_name_id?: string;
  place_type?: string[];
  bbox?: number[];
  center?: number[];
  geometry?: { coordinates?: number[] };
  context?: MapTilerContextItem[];
  properties?: {
    country_code?: string;
    categories?: string[];
    kind?: string;
  };
};

function extractMapTilerCountryCode(f: MapTilerFeature): string | undefined {
  const direct = f.properties?.country_code?.trim().toLowerCase();
  if (direct && direct.length === 2) return direct;
  const ctx = f.context ?? [];
  for (const item of ctx) {
    const cc = item.country_code?.trim().toLowerCase() ?? item.short_code?.trim().toLowerCase();
    if (cc && cc.length === 2) return cc;
    if (cc && cc.includes("-")) {
      const prefix = cc.split("-")[0];
      if (prefix.length === 2) return prefix;
    }
  }
  return undefined;
}

export class MapTilerGeocodingProvider implements GeocodingProvider {
  readonly id = "maptiler";

  constructor(private readonly opts: { apiKey: string; baseUrl?: string; timeoutMs?: number; fetchImpl?: FetchLike }) {}

  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    const base = (this.opts.baseUrl ?? "https://api.maptiler.com").replace(/\/$/, "");
    const requestedLimit = opts.limit ?? 6;
    const globalMode = opts.global ?? true;

    const params = new URLSearchParams({
      key: this.opts.apiKey,
      autocomplete: "true",
      fuzzyMatch: "true",
      language: opts.language ?? "id,en",
      limit: String(Math.min(10, requestedLimit + 4)),
    });

    if (!globalMode) {
      params.set("country", "id");
    }

    const prox = opts.proximity ?? DEFAULT_INDONESIA_PROXIMITY;
    params.set("proximity", `${prox.lon.toFixed(5)},${prox.lat.toFixed(5)}`);

    const url = `${base}/geocoding/${encodeURIComponent(query)}.json?${params}`;
    const timeoutSignal = AbortSignal.timeout(this.opts.timeoutMs ?? 5_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, {
        signal,
        redirect: "error",
        headers: { Accept: "application/json" },
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        throw err;
      }
      if (timeoutSignal.aborted || (err as { name?: string })?.name === "TimeoutError") {
        throw new GeocodeError("maptiler timed out", 504);
      }
      if ((err as { name?: string })?.name === "AbortError") throw err;
      throw new GeocodeError("maptiler unreachable", 502);
    }

    if (!res.ok) {
      // Never include URL or key in error message
      throw new GeocodeError(`maptiler responded ${res.status}`, res.status);
    }

    let json: { features?: MapTilerFeature[] };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new GeocodeError("maptiler returned invalid JSON", 502);
    }

    return (json.features ?? []).flatMap((f) => {
      const c = f.center ?? f.geometry?.coordinates;
      if (!Array.isArray(c) || c.length < 2) return [];
      const lon = Number(c[0]);
      const lat = Number(c[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return [];
      }

      const countryCode = extractMapTilerCountryCode(f);
      const rawPlaceName = (f.place_name_id ?? f.place_name ?? "").trim();
      const rawText = (f.text_id ?? f.text ?? "").trim();
      const splitPlace = rawPlaceName
        ? rawPlaceName.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      const contextTexts = (f.context ?? [])
        .map((ctx) => (ctx.text_id ?? ctx.text ?? "").trim())
        .filter(Boolean);

      const primary = rawText || splitPlace[0] || "";
      const restParts = splitPlace.length > 1 ? splitPlace.slice(1) : contextTexts;
      const formatted = formatPlaceParts(primary, restParts, countryCode);
      if (!formatted.label) return [];

      const category = classifyPlaceCategory({
        placeTypes: f.place_type,
        rawCategories: f.properties?.categories,
        osmValue: f.properties?.kind,
        name: formatted.name,
      });
      const bbox = normalizeBbox(f.bbox);

      return [
        {
          label: formatted.label,
          name: formatted.name,
          ...(formatted.subtitle ? { subtitle: formatted.subtitle } : {}),
          lat,
          lon,
          source: "maptiler",
          ...(f.id ? { placeId: f.id } : {}),
          category,
          ...(countryCode ? { countryCode } : {}),
          ...(bbox ? { bbox } : {}),
          attribution: MAPTILER_ATTRIBUTION,
        },
      ];
    });
  }

  async searchWithMeta(query: string, opts: SearchOptions = {}): Promise<GeocodeSearchOutcome> {
    const results = await this.search(query, opts);
    return {
      results,
      provider: this.id,
      fallbackUsed: false,
      attribution: MAPTILER_ATTRIBUTION,
    };
  }
}

/**
 * Determines whether a primary geocoder failure is eligible for automatic fallback to Photon.
 * Caller-initiated aborts and 400/422 client validation errors never fall back.
 */
export function isEligibleFallbackError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false;
  if ((err as { name?: string })?.name === "AbortError") return false;
  if (err instanceof GeocodeError) {
    if (err.status === undefined) return true;
    if (err.status === 400 || err.status === 422) return false;
    return err.status === 401 || err.status === 403 || err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return true;
}

/**
 * Primary-with-fallback geocoder orchestration: MapTiler primary, Photon fallback on eligible failures.
 * Never fabricates results when both providers fail.
 */
export class FallbackGeocodingProvider implements GeocodingProvider {
  readonly id: string;

  constructor(
    private readonly primary: GeocodingProvider,
    private readonly fallback: GeocodingProvider,
  ) {
    this.id = primary.id;
  }

  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    const outcome = await this.searchWithMeta(query, opts);
    return outcome.results;
  }

  async searchWithMeta(query: string, opts: SearchOptions = {}): Promise<GeocodeSearchOutcome> {
    try {
      const results = await this.primary.search(query, opts);
      return {
        results,
        provider: this.primary.id,
        fallbackUsed: false,
        attribution: this.primary.id === "maptiler" ? MAPTILER_ATTRIBUTION : PHOTON_ATTRIBUTION,
      };
    } catch (primaryErr) {
      if (!isEligibleFallbackError(primaryErr, opts.signal)) {
        throw primaryErr;
      }
      try {
        const results = await this.fallback.search(query, opts);
        return {
          results,
          provider: this.fallback.id,
          fallbackUsed: true,
          attribution: this.fallback.id === "photon" ? PHOTON_ATTRIBUTION : MAPTILER_ATTRIBUTION,
        };
      } catch (fallbackErr) {
        // Both providers failed: surface an honest error (preserve 429 only when both rate-limited).
        if (
          primaryErr instanceof GeocodeError &&
          primaryErr.status === 429 &&
          fallbackErr instanceof GeocodeError &&
          fallbackErr.status === 429
        ) {
          throw new GeocodeError("all geocoding providers rate limited", 429);
        }
        throw new GeocodeError("all geocoding providers unavailable", 502);
      }
    }
  }
}

export function resolveNavigationGeocoder(
  e: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): GeocodingProvider | null {
  const explicit = (e.NAVIGATION_GEOCODER_PROVIDER ?? "").trim().toLowerCase();
  if (explicit === "disabled") return null;

  const fallbackDisabled = (e.NAVIGATION_GEOCODER_FALLBACK ?? "").trim().toLowerCase() === "disabled";
  const maptilerKey = (e.MAPTILER_API_KEY ?? "").trim() || undefined;
  const maptilerBase = parseSafeProviderBaseUrl(e.MAPTILER_GEOCODING_BASE_URL) ?? undefined;
  const photonBase = parseSafeProviderBaseUrl(e.PHOTON_BASE_URL);

  const makeMapTiler = () =>
    maptilerKey ? new MapTilerGeocodingProvider({ apiKey: maptilerKey, baseUrl: maptilerBase, fetchImpl }) : null;
  const makePhoton = () =>
    photonBase ? new PhotonProvider({ baseUrl: photonBase, minIntervalMs: 0, global: true, fetchImpl }) : null;

  if (explicit === "photon") {
    return makePhoton();
  }

  if (explicit === "maptiler") {
    const mt = makeMapTiler();
    if (!mt) return null;
    const ph = !fallbackDisabled ? makePhoton() : null;
    return ph ? new FallbackGeocodingProvider(mt, ph) : mt;
  }

  // Auto-select strictly from explicitly configured server providers (never silently call public fair-use servers)
  const mt = makeMapTiler();
  const ph = makePhoton();
  if (mt && ph && !fallbackDisabled) {
    return new FallbackGeocodingProvider(mt, ph);
  }
  if (mt) return mt;
  if (ph) return ph;
  return null;
}

export const resolveGlobalGeocoder = resolveNavigationGeocoder;

export function toNavigationDestination(r: GeocodeResult): PlaceSearchResult {
  return {
    label: r.label,
    ...(r.name ? { name: r.name } : {}),
    ...(r.subtitle ? { subtitle: r.subtitle } : {}),
    lat: r.lat,
    lng: r.lon,
    source: r.source,
    ...(r.placeId ? { placeId: r.placeId } : {}),
    ...(r.category ? { category: r.category } : {}),
    ...(r.countryCode ? { countryCode: r.countryCode } : {}),
    ...(r.bbox ? { bbox: r.bbox } : {}),
    ...(r.attribution ? { attribution: r.attribution } : {}),
  };
}
