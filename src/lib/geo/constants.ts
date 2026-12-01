/** Approximate bounding box of Indonesia (also covers parts of neighboring land and sea). Mirrors the routes CHECK. */
export const INDONESIA_BBOX = { west: 94.5, south: -11.5, east: 141.5, north: 6.5 } as const;
export const INDONESIA_VIEW = { center: [117, -2.5] as [number, number], zoom: 4 };
/** Mirrors the database CHECK constraints and triggers on public.routes. */
export const ROUTE_LIMITS = { minWaypoints: 2, maxWaypoints: 100, maxLengthM: 2_000_000, minLengthM: 50, maxPerUser: 50 } as const;
