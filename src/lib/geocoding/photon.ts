import { classifyPlaceCategory, formatPlaceParts, normalizeBbox } from "./normalize";
import {
  GeocodeError,
  PHOTON_ATTRIBUTION,
  type GeocodingProvider,
  type GeocodeResult,
  type SearchOptions,
} from "./types";

type Opts = {
  baseUrl?: string;
  userAgent?: string;
  minIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Default global mode for this provider instance (false preserves legacy Indonesia-only bbox for eval scripts). */
  global?: boolean;
};

// Indonesia bounding box: minLon,minLat,maxLon,maxLat (legacy default for non-global eval mode)
const INDONESIA_BBOX = "94.5,-11.5,141.5,6.5";
// Soft proximity anchor (Jakarta) used only as a gentle location bias in global mode when no user proximity is supplied
const DEFAULT_ID_BIAS = { lat: -6.2088, lon: 106.8456 };

type PhotonProperties = {
  osm_id?: number | string;
  osm_type?: string;
  osm_key?: string;
  osm_value?: string;
  type?: string;
  name?: string;
  street?: string;
  housenumber?: string;
  district?: string;
  locality?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
  countrycode?: string;
  extent?: number[];
};

/** Photon adapter. The public server asks for fair use: throttled to one request per ~1.1 s by default. Point baseUrl at a self-hosted instance for real use. */
export class PhotonProvider implements GeocodingProvider {
  readonly id = "photon";
  private last = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: Opts = {}) {}

  private throttle<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = (this.o.minIntervalMs ?? 1100) - (Date.now() - this.last);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      return fn();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    const base = (this.o.baseUrl ?? "https://photon.komoot.io").replace(/\/$/, "");
    const globalMode = opts.global ?? this.o.global ?? false;
    const requestedLimit = opts.limit ?? 5;
    const params = new URLSearchParams({
      q: query,
      limit: String(globalMode ? Math.min(12, requestedLimit + 4) : requestedLimit),
    });

    if (!globalMode) {
      params.set("bbox", INDONESIA_BBOX);
    }

    if (opts.proximity) {
      params.set("lat", opts.proximity.lat.toFixed(5));
      params.set("lon", opts.proximity.lon.toFixed(5));
      if (globalMode) params.set("location_bias_scale", "0.35");
    } else if (globalMode) {
      // Gentle Indonesia bias that never filters out international places
      params.set("lat", DEFAULT_ID_BIAS.lat.toFixed(4));
      params.set("lon", DEFAULT_ID_BIAS.lon.toFixed(4));
      params.set("location_bias_scale", "0.25");
    }

    const url = `${base}/api/?${params}`;
    const timeoutSignal = AbortSignal.timeout(this.o.timeoutMs ?? 5_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;
    let res: Response;
    try {
      res = await this.throttle(() =>
        (this.o.fetchImpl ?? fetch)(url, {
          signal,
          redirect: "error",
          headers: {
            Accept: "application/json",
            "User-Agent": this.o.userAgent ?? "RaceMAKING-dev",
          },
        }),
      );
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      if (timeoutSignal.aborted || (err as { name?: string })?.name === "TimeoutError") {
        throw new GeocodeError("photon timed out", 504, { provider: this.id, reason: "timeout" });
      }
      if ((err as { name?: string })?.name === "AbortError") throw err;
      throw new GeocodeError("photon unreachable", 502, { provider: this.id, reason: "network" });
    }

    if (!res.ok) {
      const reason =
        res.status === 401 || res.status === 403
          ? "auth_or_origin_restricted"
          : res.status === 429
            ? "rate_limited"
            : res.status === 408 || res.status === 504
              ? "timeout"
              : res.status === 400 || res.status === 422
                ? "bad_request"
                : "upstream_error";
      throw new GeocodeError(`photon responded ${res.status}`, res.status, { provider: this.id, reason });
    }

    let json: { features?: { geometry?: { coordinates?: number[] }; properties?: PhotonProperties }[] };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new GeocodeError("photon returned invalid JSON", 502, { provider: this.id, reason: "invalid_json" });
    }

    return (json.features ?? []).flatMap((f) => {
      const c = f.geometry?.coordinates;
      const p = f.properties ?? {};
      if (!Array.isArray(c) || c.length < 2) return [];
      const lon = Number(c[0]);
      const lat = Number(c[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
        return [];
      }

      const street = [p.street, p.housenumber].filter(Boolean).join(" ") || undefined;
      const countryCode = p.countrycode?.trim().toLowerCase() || undefined;
      const primary = p.name || street || p.district || p.city || p.state || p.country;
      const context = [
        p.name ? street : undefined,
        p.locality,
        p.district,
        p.city,
        p.county,
        p.state,
        p.country,
      ];
      const formatted = formatPlaceParts(primary, context, countryCode);
      if (!formatted.label) return [];

      const category = classifyPlaceCategory({
        placeTypes: p.type ? [p.type] : undefined,
        osmKey: p.osm_key,
        osmValue: p.osm_value,
        name: formatted.name,
      });
      const placeId =
        p.osm_id !== undefined && p.osm_id !== null
          ? `${p.osm_type ?? "osm"}:${String(p.osm_id)}`
          : undefined;
      const bbox = normalizeBbox(p.extent);

      return [
        {
          label: formatted.label,
          name: formatted.name,
          ...(formatted.subtitle ? { subtitle: formatted.subtitle } : {}),
          lat,
          lon,
          source: "photon",
          ...(placeId ? { placeId } : {}),
          category,
          ...(countryCode ? { countryCode } : {}),
          ...(bbox ? { bbox } : {}),
          attribution: PHOTON_ATTRIBUTION,
        },
      ];
    });
  }
}
