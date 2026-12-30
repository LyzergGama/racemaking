import { PhotonProvider } from "@/lib/geocoding/photon";
import { GeocodeError, type GeocodingProvider, type GeocodeResult, type SearchOptions } from "@/lib/geocoding/types";
import type { NavigationDestination } from "@/features/navigation/types";
import { parseSafeProviderBaseUrl } from "./rateLimit";

/**
 * Replaceable server-side destination search layer for In-App GPS Navigation.
 *
 * Reuses RaceMAKING's existing GeocodingProvider abstraction (`src/lib/geocoding/`) and respects ADR 0007:
 *   - Direct coordinate input (`-6.535, 106.850`) always resolves locally with zero network calls.
 *   - MapTiler Geocoding (`MAPTILER_API_KEY`, server-only) is compatible with MapLibre display terms.
 *   - Self-hosted Photon (`PHOTON_BASE_URL`) reuses existing PhotonProvider with proximity bias.
 *   - Google Geocoding is NEVER wired here (ADR 0007 prohibits displaying Google Geocoding results on MapLibre).
 */

type FetchLike = typeof fetch;

const COORD_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/;

export function parseCoordinateQuery(query: string): NavigationDestination | null {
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

export class MapTilerGeocodingProvider implements GeocodingProvider {
  readonly id = "maptiler";

  constructor(private readonly opts: { apiKey: string; baseUrl?: string; fetchImpl?: FetchLike }) {}

  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    const base = (this.opts.baseUrl ?? "https://api.maptiler.com").replace(/\/$/, "");
    const params = new URLSearchParams({
      key: this.opts.apiKey,
      country: "id",
      language: "id",
      limit: String(opts.limit ?? 6),
    });
    if (opts.proximity) {
      params.set("proximity", `${opts.proximity.lon.toFixed(5)},${opts.proximity.lat.toFixed(5)}`);
    }
    const url = `${base}/geocoding/${encodeURIComponent(query)}.json?${params}`;
    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, {
        signal: opts.signal,
        redirect: "error",
        headers: { Accept: "application/json" },
      });
    } catch {
      throw new GeocodeError("maptiler unreachable", 502);
    }
    if (!res.ok) {
      // Never include URL or key in error message
      throw new GeocodeError(`maptiler responded ${res.status}`, res.status);
    }
    let json: {
      features?: Array<{
        id?: string;
        place_name?: string;
        text?: string;
        center?: number[];
        geometry?: { coordinates?: number[] };
      }>;
    };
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
      const label = (f.place_name ?? f.text ?? "").trim();
      if (!label) return [];
      return [{ label, lat, lon, source: "maptiler", placeId: f.id }];
    });
  }
}

export function resolveNavigationGeocoder(
  e: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): GeocodingProvider | null {
  const explicit = (e.NAVIGATION_GEOCODER_PROVIDER ?? "").trim().toLowerCase();
  if (explicit === "disabled") return null;

  const maptilerKey = (e.MAPTILER_API_KEY ?? "").trim() || undefined;
  const photonBase = parseSafeProviderBaseUrl(e.PHOTON_BASE_URL);

  if (explicit === "maptiler") {
    return maptilerKey ? new MapTilerGeocodingProvider({ apiKey: maptilerKey, fetchImpl }) : null;
  }
  if (explicit === "photon") {
    if (!photonBase) return null;
    return new PhotonProvider({ baseUrl: photonBase, minIntervalMs: 0, fetchImpl });
  }

  // Auto-select strictly from explicitly configured server providers (never silently call public fair-use servers)
  if (maptilerKey) {
    return new MapTilerGeocodingProvider({ apiKey: maptilerKey, fetchImpl });
  }
  if (photonBase) {
    return new PhotonProvider({ baseUrl: photonBase, minIntervalMs: 0, fetchImpl });
  }
  return null;
}

export function toNavigationDestination(r: GeocodeResult): NavigationDestination {
  return {
    label: r.label,
    lat: r.lat,
    lng: r.lon,
    source: r.source,
    ...(r.placeId ? { placeId: r.placeId } : {}),
  };
}
