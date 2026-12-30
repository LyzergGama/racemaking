export const PLACE_CATEGORIES = [
  "circuit",
  "poi",
  "address",
  "street",
  "neighborhood",
  "district",
  "city",
  "region",
  "country",
  "coordinates",
  "place",
] as const;

export type PlaceCategory = (typeof PLACE_CATEGORIES)[number];

export type PlaceBbox = [number, number, number, number]; // [west, south, east, north]

export const MAPTILER_ATTRIBUTION = "© MapTiler © OpenStreetMap contributors";
export const PHOTON_ATTRIBUTION = "Photon · © OpenStreetMap contributors";

export type GeocodeResult = {
  label: string;
  name?: string;
  subtitle?: string;
  lat: number;
  lon: number;
  source: string;
  placeId?: string;
  category?: PlaceCategory;
  countryCode?: string;
  bbox?: PlaceBbox;
  attribution?: string;
};

export type SearchOptions = {
  limit?: number;
  proximity?: { lat: number; lon: number };
  signal?: AbortSignal;
  /** When true, searches globally without hard country/bbox restriction while still biasing toward Indonesia by default. */
  global?: boolean;
  language?: string;
};

export type GeocodeSearchOutcome = {
  results: GeocodeResult[];
  provider: string;
  fallbackUsed: boolean;
  attribution?: string;
};

export interface GeocodingProvider {
  readonly id: string;
  search(query: string, opts?: SearchOptions): Promise<GeocodeResult[]>;
  searchWithMeta?(query: string, opts?: SearchOptions): Promise<GeocodeSearchOutcome>;
}

/** Error messages never contain request URLs, so API keys cannot leak into logs. */
export class GeocodeError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

/** Hard cap on billable requests per run. */
export class RequestBudget {
  private used = 0;
  constructor(private readonly max: number) {}
  take() {
    if (this.used >= this.max) throw new GeocodeError(`request budget of ${this.max} reached`);
    this.used++;
  }
  get count() {
    return this.used;
  }
}
