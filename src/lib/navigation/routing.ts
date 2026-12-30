import { haversineM } from "@/lib/geo/distance";
import type {
  ManeuverModifier,
  ManeuverType,
  NavigationErrorCode,
  NavigationRoute,
  RouteRequest,
  RouteStep,
} from "@/features/navigation/types";
import { parseSafeProviderBaseUrl } from "./rateLimit";

/**
 * Replaceable server-side turn-by-turn routing provider layer for In-App GPS Navigation.
 *
 * Supported providers (configured strictly via server-only environment variables):
 *   - "valhalla_transitland" / "transitland": Interline Transitland hosted Valhalla
 *                  (defaults to https://transit.land/api/v2/routing/valhalla/route;
 *                  authenticates via `apikey` HTTP header — NEVER `Authorization: Bearer`)
 *   - "valhalla" : Self-hosted or hosted Valhalla /route API with auto, motorcycle & motor_scooter
 *                  costing + use_tolls (auto-enforces `apikey` header when base URL targets transit.land)
 *   - "osrm"     : OSRM v1 HTTP API (requires explicit NAVIGATION_ROUTING_BASE_URL;
 *                  motorcycle/motor_scooter routing requires explicit profile env vars;
 *                  toll avoidance requires NAVIGATION_OSRM_SUPPORTS_EXCLUDE=true)
 *   - "ors"      : OpenRouteService v2 GeoJSON Directions API (car routing only — explicitly
 *                  rejects motorcycle/motor_scooter requests; requires NAVIGATION_ROUTING_API_KEY)
 *
 * Security & privacy:
 *   - API keys stay strictly server-side (never NEXT_PUBLIC_*).
 *   - Upstream fetches disable redirects (`redirect: "error"`) to prevent credential leaks & SSRF pivots.
 *   - Error messages NEVER include request URLs, coordinates, or keys.
 *   - Fails closed with `routing_not_configured` when unconfigured; never silently calls public demo servers.
 */

export const INTERLINE_TRANSITLAND_VALHALLA_BASE_URL = "https://transit.land/api/v2/routing/valhalla";
export const INTERLINE_TRANSITLAND_VALHALLA_ROUTE_URL = "https://transit.land/api/v2/routing/valhalla/route";

export function isTransitlandUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "transit.land" || host.endsWith(".transit.land");
  } catch {
    return false;
  }
}

export interface RoutingProvider {
  readonly id: string;
  calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute>;
}

export class RoutingError extends Error {
  constructor(
    public readonly code: NavigationErrorCode,
    message: string,
    public readonly status: number = 502,
  ) {
    super(message);
    this.name = "RoutingError";
  }
}

type FetchLike = typeof fetch;

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 250;

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { name?: string }).name === "AbortError");
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise((r) => setTimeout(r, ms));
  if (signal.aborted) return Promise.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Executes an idempotent upstream routing fetch with a strict maximum of 1 retry on transient
 * network failures or HTTP 502/503/504. Never retries 4xx/429 or aborted requests, and disables redirects.
 */
async function fetchWithBoundedRetry(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  maxRetries: number = 1,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchImpl(url, { ...init, redirect: "error" });
      if (TRANSIENT_HTTP_STATUSES.has(res.status) && attempt < maxRetries) {
        await sleepAbortable(RETRY_DELAY_MS, init.signal ?? undefined);
        continue;
      }
      return res;
    } catch (err) {
      if (isAbortError(err) || init.signal?.aborted) {
        throw new RoutingError("provider_unavailable", "Routing request timed out or was cancelled", 504);
      }
      lastError = err;
      if (attempt < maxRetries) {
        try {
          await sleepAbortable(RETRY_DELAY_MS, init.signal ?? undefined);
        } catch {
          throw new RoutingError("provider_unavailable", "Routing request timed out or was cancelled", 504);
        }
      }
    }
  }
  void lastError;
  throw new RoutingError("provider_unavailable", "Routing service unreachable", 502);
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new RoutingError("provider_unavailable", "Invalid JSON response from routing provider", 502);
  }
}

function finiteNonNeg(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function normalizeBearing(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return ((raw % 360) + 360) % 360;
}

function isValidCoordPair(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

/**
 * Validates and normalizes GeoJSON coordinate arrays (accepting 2D [lng, lat] or 3D [lng, lat, elev]
 * and rejecting any malformed, NaN, or out-of-range vertex).
 */
export function sanitizeCoordinates(raw: unknown): [number, number][] {
  if (!Array.isArray(raw)) return [];
  const out: [number, number][] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length < 2) return [];
    const lng = Number(item[0]);
    const lat = Number(item[1]);
    if (!isValidCoordPair(lng, lat)) return [];
    out.push([lng, lat]);
  }
  return out;
}

function ensureRouteSteps(
  steps: RouteStep[],
  coordinates: readonly [number, number][],
  totalDistanceM: number,
  totalDurationS: number,
): RouteStep[] {
  if (steps.length > 0) return steps;
  return [
    {
      index: 0,
      maneuverType: "depart",
      modifier: "straight",
      roadName: "",
      instruction: "",
      distanceM: totalDistanceM,
      durationS: totalDurationS,
      location: coordinates[0],
      bearingAfterDeg: null,
      exitNumber: null,
      geometryIndex: 0,
    },
    {
      index: 1,
      maneuverType: "arrive",
      modifier: null,
      roadName: "",
      instruction: "",
      distanceM: 0,
      durationS: 0,
      location: coordinates[coordinates.length - 1],
      bearingAfterDeg: null,
      exitNumber: null,
      geometryIndex: coordinates.length - 1,
    },
  ];
}

/**
 * Aligns each maneuver location monotonically to the closest vertex index on `coordinates`
 * so live step progression and distance-to-turn remain exact across any routing provider.
 * When `hasExplicitIndices` is true (Valhalla/ORS), preserves provider-supplied shape indices monotonically.
 */
export function alignStepsToPolyline(
  coordinates: readonly [number, number][],
  steps: RouteStep[],
  hasExplicitIndices: boolean = false,
): RouteStep[] {
  if (coordinates.length === 0 || steps.length === 0) return steps;
  let cursor = 0;
  return steps.map((step, i) => {
    if (i === 0) return { ...step, index: 0, geometryIndex: 0 };
    if (i === steps.length - 1 && step.maneuverType === "arrive") {
      return { ...step, index: i, geometryIndex: coordinates.length - 1 };
    }
    if (hasExplicitIndices && step.geometryIndex >= cursor && step.geometryIndex < coordinates.length) {
      cursor = step.geometryIndex;
      return { ...step, index: i, geometryIndex: step.geometryIndex };
    }
    if (!hasExplicitIndices && step.geometryIndex > cursor && step.geometryIndex < coordinates.length) {
      cursor = step.geometryIndex;
      return { ...step, index: i };
    }
    let bestIdx = cursor;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let j = cursor; j < coordinates.length; j += 1) {
      const d = haversineM(step.location, coordinates[j]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = j;
      }
      // Early exit once we've moved far past a strong local match
      if (bestDist < 15 && d > bestDist + 150) break;
    }
    cursor = bestIdx;
    return { ...step, index: i, geometryIndex: bestIdx };
  });
}

/**
 * Decodes Valhalla precision-6 encoded polyline into GeoJSON [lng, lat] pairs.
 * Throws RoutingError if the encoded string is truncated mid-varint or produces out-of-range coordinates.
 */
export function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let idx = 0;
  let lat = 0;
  let lng = 0;
  while (idx < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    let terminated = false;
    while (idx < encoded.length) {
      byte = encoded.charCodeAt(idx++) - 63;
      if (byte < 0 || shift > 35) {
        throw new RoutingError("provider_unavailable", "Malformed polyline geometry returned by provider", 502);
      }
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) {
        terminated = true;
        break;
      }
    }
    if (!terminated) {
      throw new RoutingError("provider_unavailable", "Truncated polyline geometry returned by provider", 502);
    }
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    terminated = false;
    while (idx < encoded.length) {
      byte = encoded.charCodeAt(idx++) - 63;
      if (byte < 0 || shift > 35) {
        throw new RoutingError("provider_unavailable", "Malformed polyline geometry returned by provider", 502);
      }
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) {
        terminated = true;
        break;
      }
    }
    if (!terminated) {
      throw new RoutingError("provider_unavailable", "Truncated polyline geometry returned by provider", 502);
    }
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    const decodedLng = lng / 1e6;
    const decodedLat = lat / 1e6;
    if (!isValidCoordPair(decodedLng, decodedLat)) {
      throw new RoutingError("provider_unavailable", "Out-of-range coordinate in polyline geometry", 502);
    }
    coords.push([decodedLng, decodedLat]);
  }
  return coords;
}

function mapOsrmModifier(raw: string | undefined): ManeuverModifier {
  switch (raw) {
    case "left":
      return "left";
    case "right":
      return "right";
    case "sharp left":
      return "sharp_left";
    case "sharp right":
      return "sharp_right";
    case "slight left":
      return "slight_left";
    case "slight right":
      return "slight_right";
    case "straight":
      return "straight";
    case "uturn":
      return "uturn";
    default:
      return null;
  }
}

function mapOsrmType(raw: string | undefined, modifier: ManeuverModifier): ManeuverType {
  if (modifier === "uturn") return "uturn";
  switch (raw) {
    case "depart":
      return "depart";
    case "arrive":
      return "arrive";
    case "merge":
      return "merge";
    case "fork":
      return "fork";
    case "roundabout":
    case "rotary":
    case "roundabout turn":
    case "exit roundabout":
    case "exit rotary":
      return "roundabout";
    case "off ramp":
      return "off_ramp";
    case "on ramp":
      return "on_ramp";
    case "continue":
    case "new name":
    case "use lane":
    case "notification":
      return "continue";
    case "turn":
    case "end of road":
    default:
      return "turn";
  }
}

type OsrmStepJson = {
  distance?: number;
  duration?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: number[];
    bearing_after?: number;
    exit?: number;
  };
};

type OsrmResponseJson = {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: { type?: string; coordinates?: unknown };
    legs?: Array<{ steps?: OsrmStepJson[] }>;
  }>;
};

export type OsrmOptions = {
  baseUrl: string;
  carProfile?: string;
  /** Must be explicitly configured to enable motorcycle routing on OSRM (never silently falls back to car). */
  motorcycleProfile?: string;
  /** Must be explicitly configured to enable motor_scooter routing on OSRM (never silently falls back to car). */
  motorScooterProfile?: string;
  supportsExclude?: boolean;
  apiKey?: string;
  fetchImpl?: FetchLike;
};

export class OsrmRoutingProvider implements RoutingProvider {
  readonly id = "osrm";

  constructor(private readonly opts: OsrmOptions) {}

  async calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute> {
    if (req.profile === "motorcycle" && !this.opts.motorcycleProfile) {
      throw new RoutingError(
        "motorcycle_profile_unsupported",
        "Configured OSRM routing server does not specify a dedicated motorcycle profile",
        422,
      );
    }
    if (req.profile === "motor_scooter" && !this.opts.motorScooterProfile) {
      throw new RoutingError(
        "motorcycle_profile_unsupported",
        "Configured OSRM routing server does not specify a dedicated motor_scooter profile",
        422,
      );
    }

    const profile =
      req.profile === "motorcycle"
        ? this.opts.motorcycleProfile!
        : req.profile === "motor_scooter"
          ? this.opts.motorScooterProfile!
          : (this.opts.carProfile ?? "driving");
    const coords = `${req.origin.lng.toFixed(6)},${req.origin.lat.toFixed(6)};${req.destination.lng.toFixed(6)},${req.destination.lat.toFixed(6)}`;
    const params = new URLSearchParams({
      overview: "full",
      geometries: "geojson",
      steps: "true",
      alternatives: "false",
    });
    const tollAvoidanceEnforced = Boolean(req.avoidTolls && this.opts.supportsExclude);
    if (tollAvoidanceEnforced) {
      params.set("exclude", "toll");
    }

    const url = `${this.opts.baseUrl.replace(/\/$/, "")}/route/v1/${encodeURIComponent(profile)}/${coords}?${params}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`;

    const res = await fetchWithBoundedRetry(this.opts.fetchImpl ?? fetch, url, { signal, headers });

    if (res.status === 429) {
      throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    }
    if (res.status === 400 || res.status === 422) {
      throw new RoutingError("no_route_found", "No drivable route found between origin and destination", 422);
    }
    if (!res.ok) {
      throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);
    }

    const json = await parseJsonOrThrow<OsrmResponseJson>(res);
    if (json.code === "NoRoute" || json.code === "NoSegment") {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    const route = json.routes?.[0];
    const line = sanitizeCoordinates(route?.geometry?.coordinates);
    if (json.code !== "Ok" || !route || line.length < 2) {
      throw new RoutingError("no_route_found", "No valid route geometry returned", 422);
    }

    const totalDistanceM = finiteNonNeg(route.distance);
    const totalDurationS = finiteNonNeg(route.duration);

    const rawSteps = route.legs?.flatMap((l) => l.steps ?? []) ?? [];
    const mapped: RouteStep[] = rawSteps.map((s, idx) => {
      const modifier = mapOsrmModifier(s.maneuver?.modifier);
      const maneuverType = mapOsrmType(s.maneuver?.type, modifier);
      const loc = s.maneuver?.location;
      const location: [number, number] =
        Array.isArray(loc) && loc.length >= 2 && isValidCoordPair(Number(loc[0]), Number(loc[1]))
          ? [Number(loc[0]), Number(loc[1])]
          : line[Math.min(idx, line.length - 1)];
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName: (s.name ?? "").trim(),
        instruction: "",
        distanceM: finiteNonNeg(s.distance),
        durationS: finiteNonNeg(s.duration),
        location,
        bearingAfterDeg: normalizeBearing(s.maneuver?.bearing_after),
        exitNumber: typeof s.maneuver?.exit === "number" && s.maneuver.exit > 0 ? Math.round(s.maneuver.exit) : null,
        geometryIndex: 0,
      };
    });

    const ensuredSteps = ensureRouteSteps(mapped, line, totalDistanceM, totalDurationS);

    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      tollAvoidanceEnforced,
      distanceM: totalDistanceM,
      durationS: totalDurationS,
      coordinates: line,
      steps: alignStepsToPolyline(line, ensuredSteps, false),
      fetchedAtMs: Date.now(),
    };
  }
}

type ValhallaManeuverJson = {
  type?: number;
  instruction?: string;
  street_names?: string[];
  begin_street_names?: string[];
  length?: number; // km or miles per trip.units
  time?: number; // seconds
  begin_shape_index?: number;
  bearing_after?: number;
  roundabout_exit_count?: number;
  toll?: boolean;
};

type ValhallaSummaryJson = {
  length?: number;
  time?: number;
  has_toll?: boolean;
};

type ValhallaResponseJson = {
  trip?: {
    status?: number;
    status_message?: string;
    units?: string;
    summary?: ValhallaSummaryJson;
    warnings?: Array<{ code?: number; text?: string }>;
    legs?: Array<{
      shape?: string;
      summary?: ValhallaSummaryJson;
      maneuvers?: ValhallaManeuverJson[];
    }>;
  };
};

type ValhallaErrorJson = {
  error_code?: number;
  error?: string;
  status_code?: number;
  status?: string;
  message?: string;
};

function mapValhallaManeuver(code: number | undefined): { maneuverType: ManeuverType; modifier: ManeuverModifier } {
  switch (code) {
    case 1:
    case 2:
    case 3:
      return { maneuverType: "depart", modifier: "straight" };
    case 4:
    case 5:
    case 6:
      return { maneuverType: "arrive", modifier: null };
    case 7:
    case 8:
      return { maneuverType: "continue", modifier: "straight" };
    case 9:
      return { maneuverType: "turn", modifier: "slight_right" };
    case 10:
      return { maneuverType: "turn", modifier: "right" };
    case 11:
      return { maneuverType: "turn", modifier: "sharp_right" };
    case 12:
    case 13:
      return { maneuverType: "uturn", modifier: "uturn" };
    case 14:
      return { maneuverType: "turn", modifier: "sharp_left" };
    case 15:
      return { maneuverType: "turn", modifier: "left" };
    case 16:
      return { maneuverType: "turn", modifier: "slight_left" };
    case 17:
    case 18:
    case 19:
      return { maneuverType: "on_ramp", modifier: code === 19 ? "left" : code === 18 ? "right" : "straight" };
    case 20:
    case 21:
      return { maneuverType: "off_ramp", modifier: code === 21 ? "left" : "right" };
    case 22:
    case 23:
    case 24:
      return { maneuverType: "fork", modifier: code === 24 ? "left" : code === 23 ? "right" : "straight" };
    case 25:
      return { maneuverType: "merge", modifier: "straight" };
    case 26:
    case 27:
      return { maneuverType: "roundabout", modifier: null };
    default:
      return { maneuverType: "continue", modifier: "straight" };
  }
}

export type ValhallaAuthScheme = "bearer" | "apikey";

export type ValhallaOptions = {
  /** Base Valhalla origin/prefix (e.g. https://transit.land/api/v2/routing/valhalla) or full /route URL. */
  baseUrl: string;
  apiKey?: string;
  /** Header scheme; Interline Transitland URLs always enforce `apikey` and never send `Authorization: Bearer`. */
  authScheme?: ValhallaAuthScheme;
  providerId?: string;
  fetchImpl?: FetchLike;
};

function resolveValhallaRouteUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  return clean.endsWith("/route") ? clean : `${clean}/route`;
}

function mapVehicleModeToValhallaCosting(profile: RouteRequest["profile"]): "auto" | "motorcycle" | "motor_scooter" {
  switch (profile) {
    case "motorcycle":
      return "motorcycle";
    case "motor_scooter":
      return "motor_scooter";
    case "car":
    default:
      return "auto";
  }
}

export class ValhallaRoutingProvider implements RoutingProvider {
  readonly id: string;

  constructor(private readonly opts: ValhallaOptions) {
    this.id = opts.providerId ?? (isTransitlandUrl(opts.baseUrl) ? "valhalla_transitland" : "valhalla");
  }

  async calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute> {
    const isTransitland = isTransitlandUrl(this.opts.baseUrl);
    if (isTransitland && !this.opts.apiKey?.trim()) {
      throw new RoutingError("routing_not_configured", "Interline Transitland API key is required", 503);
    }

    const costing = mapVehicleModeToValhallaCosting(req.profile);
    const body = {
      locations: [
        { lat: req.origin.lat, lon: req.origin.lng },
        { lat: req.destination.lat, lon: req.destination.lng },
      ],
      costing,
      costing_options: {
        [costing]: {
          use_tolls: req.avoidTolls ? 0 : 1,
        },
      },
      units: "km",
      language: "id-ID",
      shape_format: "polyline6",
      directions_type: "instructions",
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const authScheme: ValhallaAuthScheme = isTransitland ? "apikey" : (this.opts.authScheme ?? "bearer");
    if (this.opts.apiKey?.trim()) {
      if (authScheme === "apikey") {
        // Interline Transitland authenticates strictly with `apikey` header (never Authorization: Bearer)
        headers.apikey = this.opts.apiKey.trim();
      } else {
        headers.Authorization = `Bearer ${this.opts.apiKey.trim()}`;
      }
    }

    const res = await fetchWithBoundedRetry(
      this.opts.fetchImpl ?? fetch,
      resolveValhallaRouteUrl(this.opts.baseUrl),
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      },
    );

    if (res.status === 401 || res.status === 403) {
      throw new RoutingError("provider_unavailable", "Routing service authentication failed", 502);
    }
    if (res.status === 429) throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    if (res.status === 400 || res.status === 422) {
      const errJson = (await res.json().catch(() => null)) as ValhallaErrorJson | null;
      const errMsg = `${errJson?.error ?? ""} ${errJson?.status ?? ""} ${errJson?.message ?? ""}`;
      if (
        req.profile !== "car" &&
        (errJson?.error_code === 125 ||
          errJson?.error_code === 124 ||
          /\b(costing|motorcycle|motor_scooter)\b/i.test(errMsg))
      ) {
        throw new RoutingError(
          "motorcycle_profile_unsupported",
          "Configured Valhalla endpoint rejected the requested two-wheel costing model",
          422,
        );
      }
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    if (!res.ok) throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);

    const json = await parseJsonOrThrow<ValhallaResponseJson>(res);
    if (typeof json.trip?.status === "number" && json.trip.status !== 0) {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    const leg = json.trip?.legs?.[0];
    if (!leg?.shape || typeof leg.shape !== "string") {
      throw new RoutingError("no_route_found", "No route geometry returned", 422);
    }

    const coords = decodePolyline6(leg.shape);
    if (coords.length < 2) throw new RoutingError("no_route_found", "Insufficient route geometry", 422);

    const unitScaleM = (json.trip?.units ?? "").toLowerCase().startsWith("mi") ? 1609.344 : 1000;
    const totalDistanceM = finiteNonNeg(json.trip?.summary?.length ?? leg.summary?.length) * unitScaleM;
    const totalDurationS = finiteNonNeg(json.trip?.summary?.time ?? leg.summary?.time);

    const maneuvers = leg.maneuvers ?? [];
    const mapped: RouteStep[] = maneuvers.map((m, idx) => {
      const { maneuverType, modifier } = mapValhallaManeuver(m.type);
      const geomIdx = Math.min(coords.length - 1, Math.max(0, Math.round(finiteNonNeg(m.begin_shape_index))));
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName: (m.street_names?.[0] ?? m.begin_street_names?.[0] ?? "").trim().slice(0, 200),
        instruction: (m.instruction ?? "").trim().slice(0, 400),
        distanceM: finiteNonNeg(m.length) * unitScaleM,
        durationS: finiteNonNeg(m.time),
        location: coords[geomIdx],
        bearingAfterDeg: normalizeBearing(m.bearing_after),
        exitNumber:
          typeof m.roundabout_exit_count === "number" && m.roundabout_exit_count > 0
            ? Math.round(m.roundabout_exit_count)
            : null,
        geometryIndex: geomIdx,
      };
    });

    const steps = ensureRouteSteps(mapped, coords, totalDistanceM, totalDurationS);

    // Honest toll-avoidance reporting: Valhalla's `use_tolls: 0` is a soft preference, not a hard block.
    // Never claim tollAvoidanceEnforced=true unless the response explicitly confirms has_toll=false with no toll maneuvers or toll warnings.
    const summaryHasToll =
      typeof json.trip?.summary?.has_toll === "boolean"
        ? json.trip.summary.has_toll
        : typeof leg.summary?.has_toll === "boolean"
          ? leg.summary.has_toll
          : undefined;
    const anyManeuverToll = maneuvers.some((m) => m.toll === true);
    const hasToll: boolean | undefined =
      summaryHasToll !== undefined ? summaryHasToll || anyManeuverToll : anyManeuverToll ? true : undefined;
    const hasTollWarning = Boolean(json.trip?.warnings?.some((w) => /toll/i.test(w.text ?? "")));
    const tollAvoidanceEnforced = Boolean(req.avoidTolls && hasToll === false && !hasTollWarning);

    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      tollAvoidanceEnforced,
      ...(hasToll !== undefined ? { hasToll } : {}),
      distanceM: totalDistanceM,
      durationS: totalDurationS,
      coordinates: coords,
      steps: alignStepsToPolyline(coords, steps, mapped.length > 0),
      fetchedAtMs: Date.now(),
    };
  }
}

type OrsStepJson = {
  distance?: number;
  duration?: number;
  type?: number;
  instruction?: string;
  name?: string;
  way_points?: [number, number];
  exit_number?: number;
};

type OrsGeoJsonResponse = {
  features?: Array<{
    geometry?: { coordinates?: unknown };
    properties?: {
      summary?: { distance?: number; duration?: number };
      segments?: Array<{ steps?: OrsStepJson[] }>;
    };
  }>;
};

function mapOrsStepType(type: number | undefined): { maneuverType: ManeuverType; modifier: ManeuverModifier } {
  switch (type) {
    case 0:
      return { maneuverType: "turn", modifier: "left" };
    case 1:
      return { maneuverType: "turn", modifier: "right" };
    case 2:
      return { maneuverType: "turn", modifier: "sharp_left" };
    case 3:
      return { maneuverType: "turn", modifier: "sharp_right" };
    case 4:
      return { maneuverType: "turn", modifier: "slight_left" };
    case 5:
      return { maneuverType: "turn", modifier: "slight_right" };
    case 6:
      return { maneuverType: "continue", modifier: "straight" };
    case 7:
    case 8:
      return { maneuverType: "roundabout", modifier: null };
    case 9:
      return { maneuverType: "uturn", modifier: "uturn" };
    case 10:
      return { maneuverType: "arrive", modifier: null };
    case 11:
      return { maneuverType: "depart", modifier: "straight" };
    case 12:
      return { maneuverType: "fork", modifier: "slight_left" };
    case 13:
      return { maneuverType: "fork", modifier: "slight_right" };
    default:
      return { maneuverType: "continue", modifier: "straight" };
  }
}

export class OpenRouteServiceProvider implements RoutingProvider {
  readonly id = "ors";

  constructor(private readonly opts: { apiKey: string; baseUrl?: string; fetchImpl?: FetchLike }) {}

  async calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute> {
    // OpenRouteService v2 has no motorcycle/scooter profile (driving-car only); fail explicitly rather than silently using car routing.
    if (req.profile === "motorcycle" || req.profile === "motor_scooter") {
      throw new RoutingError(
        "motorcycle_profile_unsupported",
        "OpenRouteService does not support dedicated motorcycle or motor_scooter routing profiles",
        422,
      );
    }

    const base = (this.opts.baseUrl ?? "https://api.openrouteservice.org").replace(/\/$/, "");
    const payload = {
      coordinates: [
        [req.origin.lng, req.origin.lat],
        [req.destination.lng, req.destination.lat],
      ],
      instructions: true,
      language: "id",
      ...(req.avoidTolls ? { options: { avoid_features: ["tollways"] } } : {}),
    };

    const res = await fetchWithBoundedRetry(
      this.opts.fetchImpl ?? fetch,
      `${base}/v2/directions/driving-car/geojson`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/geo+json, application/json",
          Authorization: this.opts.apiKey,
        },
        body: JSON.stringify(payload),
        signal,
      },
    );

    if (res.status === 429) throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    if (res.status === 404 || res.status === 422 || res.status === 400) {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    if (!res.ok) throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);

    const json = await parseJsonOrThrow<OrsGeoJsonResponse>(res);
    const feat = json.features?.[0];
    const coords = sanitizeCoordinates(feat?.geometry?.coordinates);
    if (!feat || coords.length < 2) {
      throw new RoutingError("no_route_found", "No valid route geometry returned", 422);
    }

    const totalDistanceM = finiteNonNeg(feat.properties?.summary?.distance);
    const totalDurationS = finiteNonNeg(feat.properties?.summary?.duration);

    const rawSteps = feat.properties?.segments?.flatMap((s) => s.steps ?? []) ?? [];
    const mapped: RouteStep[] = rawSteps.map((s, idx) => {
      const { maneuverType, modifier } = mapOrsStepType(s.type);
      const geomIdx = Math.min(coords.length - 1, Math.max(0, Math.round(finiteNonNeg(s.way_points?.[0]))));
      const roadName = s.name && s.name !== "-" ? s.name.trim() : "";
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName,
        instruction: (s.instruction ?? "").trim(),
        distanceM: finiteNonNeg(s.distance),
        durationS: finiteNonNeg(s.duration),
        location: coords[geomIdx],
        bearingAfterDeg: null,
        exitNumber: typeof s.exit_number === "number" && s.exit_number > 0 ? Math.round(s.exit_number) : null,
        geometryIndex: geomIdx,
      };
    });

    const steps = ensureRouteSteps(mapped, coords, totalDistanceM, totalDurationS);

    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      tollAvoidanceEnforced: req.avoidTolls,
      distanceM: totalDistanceM,
      durationS: totalDurationS,
      coordinates: coords,
      steps: alignStepsToPolyline(coords, steps, mapped.length > 0),
      fetchedAtMs: Date.now(),
    };
  }
}

export function resolveRoutingProvider(
  e: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): RoutingProvider | null {
  const kind = (e.NAVIGATION_ROUTING_PROVIDER ?? "").trim().toLowerCase();
  const baseUrl = parseSafeProviderBaseUrl(e.NAVIGATION_ROUTING_BASE_URL);
  const apiKey = (e.NAVIGATION_ROUTING_API_KEY ?? "").trim() || undefined;
  const transitlandKey = apiKey || (e.TRANSITLAND_API_KEY ?? "").trim() || undefined;

  if (kind === "osrm" && baseUrl) {
    const motorcycleProfile = (e.NAVIGATION_OSRM_MOTORCYCLE_PROFILE ?? "").trim() || undefined;
    const motorScooterProfile = (e.NAVIGATION_OSRM_MOTOR_SCOOTER_PROFILE ?? "").trim() || undefined;
    return new OsrmRoutingProvider({
      baseUrl,
      carProfile: (e.NAVIGATION_OSRM_CAR_PROFILE ?? "").trim() || "driving",
      motorcycleProfile,
      motorScooterProfile,
      supportsExclude: (e.NAVIGATION_OSRM_SUPPORTS_EXCLUDE ?? "").toLowerCase() === "true",
      apiKey,
      fetchImpl,
    });
  }

  if (kind === "transitland" || kind === "valhalla_transitland" || kind === "interline") {
    if (!transitlandKey) return null;
    const customBase = e.NAVIGATION_ROUTING_BASE_URL?.trim();
    if (customBase && !baseUrl) return null;
    return new ValhallaRoutingProvider({
      baseUrl: baseUrl ?? INTERLINE_TRANSITLAND_VALHALLA_ROUTE_URL,
      apiKey: transitlandKey,
      authScheme: "apikey",
      providerId: "valhalla_transitland",
      fetchImpl,
    });
  }

  if (kind === "valhalla" && baseUrl) {
    if (isTransitlandUrl(baseUrl)) {
      // Interline Transitland hosted Valhalla requires an API key via `apikey` header (fail closed if absent)
      if (!transitlandKey) return null;
      return new ValhallaRoutingProvider({
        baseUrl,
        apiKey: transitlandKey,
        authScheme: "apikey",
        providerId: "valhalla_transitland",
        fetchImpl,
      });
    }
    const rawScheme = (e.NAVIGATION_VALHALLA_AUTH_SCHEME ?? "").trim().toLowerCase();
    return new ValhallaRoutingProvider({
      baseUrl,
      apiKey,
      authScheme: rawScheme === "apikey" ? "apikey" : "bearer",
      providerId: "valhalla",
      fetchImpl,
    });
  }

  if (kind === "ors" && apiKey) {
    const customOrsBase = e.NAVIGATION_ROUTING_BASE_URL?.trim();
    if (customOrsBase && !baseUrl) return null;
    return new OpenRouteServiceProvider({
      apiKey,
      baseUrl: baseUrl ?? "https://api.openrouteservice.org",
      fetchImpl,
    });
  }

  return null;
}
