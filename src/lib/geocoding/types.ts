export type GeocodeResult = { label: string; lat: number; lon: number; source: string; placeId?: string };
export type SearchOptions = { limit?: number; proximity?: { lat: number; lon: number }; signal?: AbortSignal };
export interface GeocodingProvider { readonly id: string; search(query: string, opts?: SearchOptions): Promise<GeocodeResult[]>; }
/** Error messages never contain request URLs, so API keys cannot leak into logs. */
export class GeocodeError extends Error { constructor(message: string, public status?: number) { super(message); } }
/** Hard cap on billable requests per run. */
export class RequestBudget {
  private used = 0;
  constructor(private readonly max: number) {}
  take() { if (this.used >= this.max) throw new GeocodeError(`request budget of ${this.max} reached`); this.used++; }
  get count() { return this.used; }
}
