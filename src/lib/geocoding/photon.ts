import { GeocodeError, type GeocodingProvider, type GeocodeResult, type SearchOptions } from "./types";
type Opts = { baseUrl?: string; userAgent?: string; minIntervalMs?: number; fetchImpl?: typeof fetch };
// Indonesia bounding box: minLon,minLat,maxLon,maxLat
const BBOX = "94.5,-11.5,141.5,6.5";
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
    const params = new URLSearchParams({ q: query, limit: String(opts.limit ?? 5), bbox: BBOX });
    if (opts.proximity) {
      params.set("lat", opts.proximity.lat.toFixed(5));
      params.set("lon", opts.proximity.lon.toFixed(5));
    }
    const url = `${base}/api/?${params}`;
    const res = await this.throttle(() => (this.o.fetchImpl ?? fetch)(url, { signal: opts.signal, redirect: "error", headers: { Accept: "application/json", "User-Agent": this.o.userAgent ?? "RaceMAKING-dev" } }));
    if (!res.ok) throw new GeocodeError(`photon responded ${res.status}`, res.status);
    let json: { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, string | undefined> }[] };
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new GeocodeError("photon returned invalid JSON", 502);
    }
    return (json.features ?? []).flatMap((f) => {
      const c = f.geometry?.coordinates, p = f.properties ?? {};
      if (!Array.isArray(c) || c.length < 2) return [];
      const lon = Number(c[0]), lat = Number(c[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return [];
      const street = [p.street, p.housenumber].filter(Boolean).join(" ");
      const label = [p.name, street, p.district, p.city, p.state, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
      if (!label) return [];
      return [{ label, lat, lon, source: "photon" }];
    });
  }
}
