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
  /** Optional upstream relevance score (0..1) used only for server-side merge ranking. */
  relevance?: number;
  /** Optional 0-based rank within its upstream query stream (e.g., geo vs POI) for fair dual-stream merging. */
  streamRank?: number;
};

export type SearchOptions = {
  limit?: number;
  proximity?: { lat: number; lon: number };
  signal?: AbortSignal;
  /** When true, searches globally without hard country/bbox restriction while still biasing toward Indonesia by default. */
  global?: boolean;
  language?: string;
};

export type GeocodeFailureReason =
  | "auth_or_origin_restricted"
  | "rate_limited"
  | "timeout"
  | "network"
  | "invalid_json"
  | "bad_request"
  | "upstream_error";

export type GeocodeFallbackDiagnostic = {
  primaryProvider: string;
  primaryStatus?: number;
  primaryReason: GeocodeFailureReason;
  fallbackProvider: string;
};

export type GeocodeSearchOutcome = {
  results: GeocodeResult[];
  provider: string;
  fallbackUsed: boolean;
  attribution?: string;
  /** Safe operational metadata when primary failed and fallback succeeded (never contains keys, URLs, queries, or coordinates). */
  fallbackDiagnostic?: GeocodeFallbackDiagnostic;
};

export interface GeocodingProvider {
  readonly id: string;
  search(query: string, opts?: SearchOptions): Promise<GeocodeResult[]>;
  searchWithMeta?(query: string, opts?: SearchOptions): Promise<GeocodeSearchOutcome>;
}

export type GeocodeErrorMeta = {
  provider?: string;
  primaryStatus?: number;
  reason?: GeocodeFailureReason;
  fallbackAttempted?: boolean;
  fallbackProvider?: string;
  fallbackStatus?: number;
  fallbackReason?: GeocodeFailureReason;
};

/** Error messages and metadata never contain request URLs, API keys, queries, or coordinates. */
export class GeocodeError extends Error {
  readonly provider?: string;
  readonly primaryStatus?: number;
  readonly reason?: GeocodeFailureReason;
  readonly fallbackAttempted?: boolean;
  readonly fallbackProvider?: string;
  readonly fallbackStatus?: number;
  readonly fallbackReason?: GeocodeFailureReason;

  constructor(message: string, public status?: number, meta?: GeocodeErrorMeta) {
    super(message);
    this.provider = meta?.provider;
    this.primaryStatus = meta?.primaryStatus;
    this.reason = meta?.reason;
    this.fallbackAttempted = meta?.fallbackAttempted;
    this.fallbackProvider = meta?.fallbackProvider;
    this.fallbackStatus = meta?.fallbackStatus;
    this.fallbackReason = meta?.fallbackReason;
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
