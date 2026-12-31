import {
  classifyPlaceCategory,
  deduplicatePlaceResults,
  formatPlaceParts,
  normalizeBbox,
} from "@/lib/geocoding/normalize";
import { PhotonProvider } from "@/lib/geocoding/photon";
import {
  GeocodeError,
  MAPTILER_ATTRIBUTION,
  PHOTON_ATTRIBUTION,
  type GeocodeFailureReason,
  type GeocodingProvider,
  type GeocodeResult,
  type GeocodeSearchOutcome,
  type SearchOptions,
} from "@/lib/geocoding/types";
import type { PlaceSearchResult } from "@/features/search/types";
import { parseSafeProviderBaseUrl } from "./rateLimit";

/**
 * Shared server-side global place & destination search layer (ADR 0007 / ADR 0020 / ADR 0021).
 *
 * Reuses RaceMAKING's existing GeocodingProvider abstraction (`src/lib/geocoding/`):
 *   - Direct coordinate input (`-6.535, 106.850`) always resolves locally with zero network calls.
 *   - MapTiler Geocoding (`MAPTILER_API_KEY`, server-only) is the PRIMARY geocoder (MapLibre-compatible terms).
 *     Executes concurrent geographic (`address,road,place,neighbourhood,municipality,region,country`) and POI
 *     (`poi`) queries because MapTiler disables POIs by default unless `types=poi` is requested.
 *     IMPORTANT: Server-to-server calls send no browser Origin/Referer header. The server-only `MAPTILER_API_KEY`
 *     must be a dedicated backend key WITHOUT MapTiler "Allowed HTTP origins" restrictions (separate from the
 *     origin-restricted browser tile key in `NEXT_PUBLIC_MAP_STYLE_URL` / `NEXT_PUBLIC_MAP_API_KEY`).
 *   - Self-hosted Photon (`PHOTON_BASE_URL`) is the optional AUTOMATIC FALLBACK on eligible MapTiler failures
 *     (5xx, 429, 401/403, timeout/network, malformed JSON). Never silently calls public fair-use `photon.komoot.io`.
 *   - Supports Indonesian and international searches without hard country lock-in; biases toward Indonesia
 *     by default or toward passive user location when already available.
 *   - Google Geocoding is NEVER wired here (ADR 0007 prohibits displaying Google Geocoding results on MapLibre).
 */

type FetchLike = typeof fetch;

export const MAPTILER_GEO_TYPES = "address,road,place,neighbourhood,municipality,region,country";
export const MAPTILER_POI_TYPES = "poi";

const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/;
// Soft proximity anchor (Jakarta) used when no user proximity is supplied so Indonesian queries
// prioritize Indonesia while international queries (Tokyo, Nürburgring, Sepang, etc.) still resolve globally.
const DEFAULT_INDONESIA_PROXIMITY = { lat: -6.2088, lon: 106.8456 };
const DEFAULT_SERVER_USER_AGENT = "RaceMAKING-Server/1.0";

function classifyHttpFailureReason(status: number | undefined): GeocodeFailureReason {
  if (status === 401 || status === 403) return "auth_or_origin_restricted";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  if (status === 400 || status === 422) return "bad_request";
  return "upstream_error";
}

function extractFailureReason(err: unknown): GeocodeFailureReason {
  if (err instanceof GeocodeError) {
    return err.reason ?? classifyHttpFailureReason(err.status);
  }
  return "network";
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted || (err as { name?: string })?.name === "AbortError");
}

function errorPriority(err: unknown): number {
  if (!(err instanceof GeocodeError)) return 1;
  if (err.status === 401 || err.status === 403) return 5;
  if (err.status === 429) return 4;
  if (err.status === 400 || err.status === 422) return 3;
  if (err.status === 504 || err.status === 408) return 2;
  return 1;
}

/** Trim whitespace and strip a single accidental matching pair of outer quotes from env secrets. */
function cleanServerApiKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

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
  relevance?: number;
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

function interleaveResults(a: GeocodeResult[], b: GeocodeResult[]): GeocodeResult[] {
  const out: GeocodeResult[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

export class MapTilerGeocodingProvider implements GeocodingProvider {
  readonly id = "maptiler";

  constructor(
    private readonly opts: {
      apiKey: string;
      baseUrl?: string;
      timeoutMs?: number;
      userAgent?: string;
      fetchImpl?: FetchLike;
    },
  ) {}

  private async searchTyped(
    query: string,
    types: string,
    opts: SearchOptions,
  ): Promise<GeocodeResult[]> {
    const base = (this.opts.baseUrl ?? "https://api.maptiler.com").replace(/\/$/, "");
    const requestedLimit = opts.limit ?? 6;
    const globalMode = opts.global ?? true;
    // Normalize forward slashes so edge proxies do not reject encoded path separators (%2F).
    const pathQuery = query.replace(/\//g, " ").replace(/\s+/g, " ").trim() || query;

    const params = new URLSearchParams({
      key: this.opts.apiKey,
      autocomplete: "true",
      fuzzyMatch: "true",
      language: opts.language ?? "id,en",
      limit: String(Math.min(10, requestedLimit + 4)),
      types,
    });

    if (!globalMode) {
      params.set("country", "id");
    }

    const prox = opts.proximity ?? DEFAULT_INDONESIA_PROXIMITY;
    params.set("proximity", `${prox.lon.toFixed(5)},${prox.lat.toFixed(5)}`);

    const url = `${base}/geocoding/${encodeURIComponent(pathQuery)}.json?${params}`;
    const timeoutSignal = AbortSignal.timeout(this.opts.timeoutMs ?? 5_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, {
        signal,
        redirect: "error",
        headers: {
          Accept: "application/json",
          "User-Agent": this.opts.userAgent ?? DEFAULT_SERVER_USER_AGENT,
        },
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        throw err;
      }
      if (timeoutSignal.aborted || (err as { name?: string })?.name === "TimeoutError") {
        throw new GeocodeError("maptiler timed out", 504, { provider: this.id, reason: "timeout" });
      }
      if ((err as { name?: string })?.name === "AbortError") throw err;
      throw new GeocodeError("maptiler unreachable", 502, { provider: this.id, reason: "network" });
    }

    if (!res.ok) {
      // Never include URL, key, or raw response body in error messages.
      throw new GeocodeError(`maptiler responded ${res.status}`, res.status, {
        provider: this.id,
        reason: classifyHttpFailureReason(res.status),
      });
    }

    let json: { features?: MapTilerFeature[] };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new GeocodeError("maptiler returned invalid JSON", 502, {
        provider: this.id,
        reason: "invalid_json",
      });
    }

    const isPoiStream = types === MAPTILER_POI_TYPES;
    let streamRank = 0;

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

      const placeTypes = f.place_type && f.place_type.length > 0 ? f.place_type : isPoiStream ? ["poi"] : undefined;
      const category = classifyPlaceCategory({
        placeTypes,
        rawCategories: f.properties?.categories,
        osmValue: f.properties?.kind,
        name: formatted.name,
      });
      const bbox = normalizeBbox(f.bbox);
      const relevance =
        typeof f.relevance === "number" && Number.isFinite(f.relevance)
          ? Math.max(0, Math.min(1, f.relevance))
          : undefined;
      const rank = streamRank++;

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
          ...(relevance !== undefined ? { relevance } : {}),
          streamRank: rank,
        },
      ];
    });
  }

  /**
   * Executes concurrent Geographic + POI queries against MapTiler Geocoding:
   * - Both succeed: interleaves and deduplicates merged results so POIs (e.g. "Shell BSD 4")
   *   and geographic areas compete fairly in downstream ranking.
   * - Partial success: returns results from whichever stream succeeded.
   * - Both fail (or caller aborts): rethrows the highest-priority sanitized error / AbortError.
   */
  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    if (opts.signal?.aborted) {
      throw opts.signal.reason ?? new DOMException("Aborted", "AbortError");
    }

    const [geoRes, poiRes] = await Promise.allSettled([
      this.searchTyped(query, MAPTILER_GEO_TYPES, opts),
      this.searchTyped(query, MAPTILER_POI_TYPES, opts),
    ]);

    if (opts.signal?.aborted) {
      throw opts.signal.reason ?? new DOMException("Aborted", "AbortError");
    }

    if (geoRes.status === "fulfilled" && poiRes.status === "fulfilled") {
      return deduplicatePlaceResults(interleaveResults(geoRes.value, poiRes.value));
    }

    if (geoRes.status === "fulfilled" && poiRes.status === "rejected") {
      if (isAbortError(poiRes.reason, opts.signal)) throw poiRes.reason;
      return deduplicatePlaceResults(geoRes.value);
    }

    if (geoRes.status === "rejected" && poiRes.status === "fulfilled") {
      if (isAbortError(geoRes.reason, opts.signal)) throw geoRes.reason;
      return deduplicatePlaceResults(poiRes.value);
    }

    // Both streams failed
    const geoReason = geoRes.status === "rejected" ? geoRes.reason : undefined;
    const poiReason = poiRes.status === "rejected" ? poiRes.reason : undefined;
    if (isAbortError(geoReason, opts.signal)) throw geoReason;
    if (isAbortError(poiReason, opts.signal)) throw poiReason;

    throw errorPriority(poiReason) > errorPriority(geoReason) ? poiReason : geoReason;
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
      const primaryStatus = primaryErr instanceof GeocodeError ? primaryErr.status : undefined;
      const primaryReason = extractFailureReason(primaryErr);

      try {
        const results = await this.fallback.search(query, opts);
        return {
          results,
          provider: this.fallback.id,
          fallbackUsed: true,
          attribution: this.fallback.id === "photon" ? PHOTON_ATTRIBUTION : MAPTILER_ATTRIBUTION,
          fallbackDiagnostic: {
            primaryProvider: this.primary.id,
            ...(primaryStatus !== undefined ? { primaryStatus } : {}),
            primaryReason,
            fallbackProvider: this.fallback.id,
          },
        };
      } catch (fallbackErr) {
        const fallbackStatus = fallbackErr instanceof GeocodeError ? fallbackErr.status : undefined;
        const fallbackReason = extractFailureReason(fallbackErr);
        const meta = {
          provider: this.primary.id,
          primaryStatus,
          reason: primaryReason,
          fallbackAttempted: true,
          fallbackProvider: this.fallback.id,
          fallbackStatus,
          fallbackReason,
        };
        // Both providers failed: surface an honest error (preserve 429 only when both rate-limited).
        if (primaryStatus === 429 && fallbackStatus === 429) {
          throw new GeocodeError("all geocoding providers rate limited", 429, meta);
        }
        throw new GeocodeError("all geocoding providers unavailable", 502, meta);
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
  const maptilerKey = cleanServerApiKey(e.MAPTILER_API_KEY);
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

function capText(raw: string | undefined, max: number): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

export function toNavigationDestination(r: GeocodeResult): PlaceSearchResult {
  const label = capText(r.label, 300) ?? r.label.slice(0, 300);
  const name = capText(r.name, 200);
  const subtitle = capText(r.subtitle, 300);
  const placeId = r.placeId ? r.placeId.slice(0, 200) : undefined;
  const attribution = capText(r.attribution, 200);
  return {
    label,
    ...(name ? { name } : {}),
    ...(subtitle ? { subtitle } : {}),
    lat: r.lat,
    lng: r.lon,
    source: r.source.slice(0, 60),
    ...(placeId ? { placeId } : {}),
    ...(r.category ? { category: r.category } : {}),
    ...(r.countryCode ? { countryCode: r.countryCode } : {}),
    ...(r.bbox ? { bbox: r.bbox } : {}),
    ...(attribution ? { attribution } : {}),
  };
}
