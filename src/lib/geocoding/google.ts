import { GeocodeError, RequestBudget, type GeocodingProvider, type GeocodeResult, type SearchOptions } from "./types";
type Opts = { apiKey: string; budget: RequestBudget; fetchImpl?: typeof fetch };
/**
 * Google Geocoding adapter, SERVER-SIDE ONLY (the key must never be NEXT_PUBLIC_).
 * Google's policy: results shown on a map must be on a Google Map, and caching or storing results is restricted (place IDs excepted).
 * So this adapter is for benchmarking only: results stay in memory and are never persisted.
 */
export class GoogleGeocodingProvider implements GeocodingProvider {
  readonly id = "google";
  constructor(private readonly o: Opts) {}
  async search(query: string, opts: SearchOptions = {}): Promise<GeocodeResult[]> {
    this.o.budget.take();
    const params = new URLSearchParams({ address: query, components: "country:ID", region: "id", language: "id", key: this.o.apiKey });
    const res = await (this.o.fetchImpl ?? fetch)(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { signal: opts.signal });
    if (!res.ok) throw new GeocodeError(`google responded ${res.status}`, res.status);
    const json = (await res.json()) as { status: string; results?: { formatted_address: string; place_id: string; geometry: { location: { lat: number; lng: number } } }[] };
    if (json.status === "ZERO_RESULTS") return [];
    if (json.status !== "OK") throw new GeocodeError(`google status ${json.status}`);
    return (json.results ?? []).slice(0, opts.limit ?? 5).map((r) => ({ label: r.formatted_address, lat: r.geometry.location.lat, lon: r.geometry.location.lng, source: "google", placeId: r.place_id }));
  }
}
