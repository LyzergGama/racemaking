import { haversineM } from "@/lib/geo/distance";
import type {
  ManeuverModifier,
  ManeuverType,
  NavigationErrorCode,
  NavigationRoute,
  RouteRequest,
  RouteStep,
} from "@/features/navigation/types";

/**
 * Replaceable server-side turn-by-turn routing provider layer for In-App GPS Navigation.
 *
 * Supported providers (configured strictly via server-only environment variables):
 *   - "osrm"     : OSRM v1 HTTP API (requires explicit NAVIGATION_ROUTING_BASE_URL)
 *   - "valhalla" : Valhalla /route API with native motorcycle & auto costing (requires explicit NAVIGATION_ROUTING_BASE_URL)
 *   - "ors"      : OpenRouteService v2 GeoJSON Directions API (requires NAVIGATION_ROUTING_API_KEY)
 *
 * Security & privacy:
 *   - API keys stay strictly server-side (never NEXT_PUBLIC_*).
 *   - Error messages NEVER include request URLs, coordinates, or keys.
 *   - Fails closed with `routing_not_configured` when no routing provider is explicitly configured;
 *     never silently sends user coordinates to an unconfigured third-party demo server.
 */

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

function parseHttpBaseUrl(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function normalizeBearing(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return ((raw % 360) + 360) % 360;
}

/**
 * Aligns each maneuver location monotonically to the closest vertex index on `coordinates`
 * so live step progression and distance-to-turn remain exact across any routing provider.
 */
export function alignStepsToPolyline(
  coordinates: readonly [number, number][],
  steps: RouteStep[],
): RouteStep[] {
  if (coordinates.length === 0 || steps.length === 0) return steps;
  let cursor = 0;
  return steps.map((step, i) => {
    if (i === 0) return { ...step, index: 0, geometryIndex: 0 };
    if (i === steps.length - 1 && step.maneuverType === "arrive") {
      return { ...step, index: i, geometryIndex: coordinates.length - 1 };
    }
    if (step.geometryIndex > cursor && step.geometryIndex < coordinates.length) {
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

/** Decodes Valhalla precision-6 encoded polyline into GeoJSON [lng, lat] pairs. */
export function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let idx = 0;
  let lat = 0;
  let lng = 0;
  while (idx < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(idx++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && idx < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(idx++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && idx < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e6, lat / 1e6]);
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
    location?: [number, number];
    bearing_after?: number;
    exit?: number;
  };
};

type OsrmResponseJson = {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: { type?: string; coordinates?: [number, number][] };
    legs?: Array<{ steps?: OsrmStepJson[] }>;
  }>;
};

export type OsrmOptions = {
  baseUrl: string;
  carProfile?: string;
  motorcycleProfile?: string;
  supportsExclude?: boolean;
  apiKey?: string;
  fetchImpl?: FetchLike;
};

export class OsrmRoutingProvider implements RoutingProvider {
  readonly id = "osrm";

  constructor(private readonly opts: OsrmOptions) {}

  async calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute> {
    const profile =
      req.profile === "motorcycle"
        ? (this.opts.motorcycleProfile ?? "driving")
        : (this.opts.carProfile ?? "driving");
    const coords = `${req.origin.lng.toFixed(6)},${req.origin.lat.toFixed(6)};${req.destination.lng.toFixed(6)},${req.destination.lat.toFixed(6)}`;
    const params = new URLSearchParams({
      overview: "full",
      geometries: "geojson",
      steps: "true",
      alternatives: "false",
    });
    if (req.avoidTolls && this.opts.supportsExclude) {
      params.set("exclude", "toll");
    }

    const url = `${this.opts.baseUrl.replace(/\/$/, "")}/route/v1/${encodeURIComponent(profile)}/${coords}?${params}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`;

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, { signal, headers });
    } catch {
      throw new RoutingError("provider_unavailable", "Routing service unreachable", 502);
    }

    if (res.status === 429) {
      throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    }
    if (res.status === 400 || res.status === 422) {
      throw new RoutingError("no_route_found", "No drivable route found between origin and destination", 422);
    }
    if (!res.ok) {
      throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);
    }

    const json = (await res.json()) as OsrmResponseJson;
    if (json.code === "NoRoute" || json.code === "NoSegment") {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    const route = json.routes?.[0];
    const line = route?.geometry?.coordinates;
    if (json.code !== "Ok" || !route || !Array.isArray(line) || line.length < 2) {
      throw new RoutingError("no_route_found", "No valid route geometry returned", 422);
    }

    const rawSteps = route.legs?.flatMap((l) => l.steps ?? []) ?? [];
    const mapped: RouteStep[] = rawSteps.map((s, idx) => {
      const modifier = mapOsrmModifier(s.maneuver?.modifier);
      const maneuverType = mapOsrmType(s.maneuver?.type, modifier);
      const loc = s.maneuver?.location;
      const location: [number, number] =
        Array.isArray(loc) && loc.length >= 2 && Number.isFinite(loc[0]) && Number.isFinite(loc[1])
          ? [loc[0], loc[1]]
          : line[Math.min(idx, line.length - 1)];
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName: (s.name ?? "").trim(),
        instruction: "",
        distanceM: Math.max(0, Number(s.distance ?? 0)),
        durationS: Math.max(0, Number(s.duration ?? 0)),
        location,
        bearingAfterDeg: normalizeBearing(s.maneuver?.bearing_after),
        exitNumber: typeof s.maneuver?.exit === "number" && s.maneuver.exit > 0 ? Math.round(s.maneuver.exit) : null,
        geometryIndex: 0,
      };
    });

    const ensuredSteps: RouteStep[] =
      mapped.length > 0
        ? mapped
        : [
            {
              index: 0,
              maneuverType: "depart",
              modifier: "straight",
              roadName: "",
              instruction: "",
              distanceM: Math.max(0, Number(route.distance ?? 0)),
              durationS: Math.max(0, Number(route.duration ?? 0)),
              location: line[0],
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
              location: line[line.length - 1],
              bearingAfterDeg: null,
              exitNumber: null,
              geometryIndex: line.length - 1,
            },
          ];

    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      distanceM: Math.max(0, Number(route.distance ?? 0)),
      durationS: Math.max(0, Number(route.duration ?? 0)),
      coordinates: line,
      steps: alignStepsToPolyline(line, ensuredSteps),
      fetchedAtMs: Date.now(),
    };
  }
}

type ValhallaManeuverJson = {
  type?: number;
  instruction?: string;
  street_names?: string[];
  length?: number; // km
  time?: number; // seconds
  begin_shape_index?: number;
  roundabout_exit_count?: number;
};

type ValhallaResponseJson = {
  trip?: {
    summary?: { length?: number; time?: number };
    legs?: Array<{ shape?: string; maneuvers?: ValhallaManeuverJson[] }>;
  };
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

export class ValhallaRoutingProvider implements RoutingProvider {
  readonly id = "valhalla";

  constructor(private readonly opts: { baseUrl: string; apiKey?: string; fetchImpl?: FetchLike }) {}

  async calculateRoute(req: RouteRequest, signal?: AbortSignal): Promise<NavigationRoute> {
    const costing = req.profile === "motorcycle" ? "motorcycle" : "auto";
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
      directions_options: {
        units: "kilometers",
        language: "id-ID",
      },
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`;

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(`${this.opts.baseUrl.replace(/\/$/, "")}/route`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      throw new RoutingError("provider_unavailable", "Routing service unreachable", 502);
    }

    if (res.status === 429) throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    if (res.status === 400 || res.status === 422) {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    if (!res.ok) throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);

    const json = (await res.json()) as ValhallaResponseJson;
    const leg = json.trip?.legs?.[0];
    if (!leg?.shape) throw new RoutingError("no_route_found", "No route geometry returned", 422);

    const coords = decodePolyline6(leg.shape);
    if (coords.length < 2) throw new RoutingError("no_route_found", "Insufficient route geometry", 422);

    const maneuvers = leg.maneuvers ?? [];
    const steps: RouteStep[] = maneuvers.map((m, idx) => {
      const { maneuverType, modifier } = mapValhallaManeuver(m.type);
      const geomIdx = Math.min(coords.length - 1, Math.max(0, m.begin_shape_index ?? 0));
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName: (m.street_names?.[0] ?? "").trim(),
        instruction: (m.instruction ?? "").trim(),
        distanceM: Math.max(0, Number(m.length ?? 0) * 1000),
        durationS: Math.max(0, Number(m.time ?? 0)),
        location: coords[geomIdx],
        bearingAfterDeg: null,
        exitNumber:
          typeof m.roundabout_exit_count === "number" && m.roundabout_exit_count > 0
            ? Math.round(m.roundabout_exit_count)
            : null,
        geometryIndex: geomIdx,
      };
    });

    const totalDistanceM = Math.max(0, Number(json.trip?.summary?.length ?? 0) * 1000);
    const totalDurationS = Math.max(0, Number(json.trip?.summary?.time ?? 0));
    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      distanceM: totalDistanceM,
      durationS: totalDurationS,
      coordinates: coords,
      steps: alignStepsToPolyline(coords, steps),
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
    geometry?: { coordinates?: [number, number][] };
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

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(`${base}/v2/directions/driving-car/geojson`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/geo+json, application/json",
          Authorization: this.opts.apiKey,
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch {
      throw new RoutingError("provider_unavailable", "Routing service unreachable", 502);
    }

    if (res.status === 429) throw new RoutingError("rate_limited", "Routing service rate limit reached", 429);
    if (res.status === 404 || res.status === 422 || res.status === 400) {
      throw new RoutingError("no_route_found", "No drivable route found", 422);
    }
    if (!res.ok) throw new RoutingError("provider_unavailable", `Routing provider returned HTTP ${res.status}`, 502);

    const json = (await res.json()) as OrsGeoJsonResponse;
    const feat = json.features?.[0];
    const coords = feat?.geometry?.coordinates;
    if (!feat || !Array.isArray(coords) || coords.length < 2) {
      throw new RoutingError("no_route_found", "No route geometry returned", 422);
    }

    const rawSteps = feat.properties?.segments?.flatMap((s) => s.steps ?? []) ?? [];
    const steps: RouteStep[] = rawSteps.map((s, idx) => {
      const { maneuverType, modifier } = mapOrsStepType(s.type);
      const geomIdx = Math.min(coords.length - 1, Math.max(0, s.way_points?.[0] ?? 0));
      const roadName = s.name && s.name !== "-" ? s.name.trim() : "";
      return {
        index: idx,
        maneuverType,
        modifier,
        roadName,
        instruction: (s.instruction ?? "").trim(),
        distanceM: Math.max(0, Number(s.distance ?? 0)),
        durationS: Math.max(0, Number(s.duration ?? 0)),
        location: coords[geomIdx],
        bearingAfterDeg: null,
        exitNumber: typeof s.exit_number === "number" && s.exit_number > 0 ? Math.round(s.exit_number) : null,
        geometryIndex: geomIdx,
      };
    });

    return {
      provider: this.id,
      profile: req.profile,
      avoidTolls: req.avoidTolls,
      distanceM: Math.max(0, Number(feat.properties?.summary?.distance ?? 0)),
      durationS: Math.max(0, Number(feat.properties?.summary?.duration ?? 0)),
      coordinates: coords,
      steps: alignStepsToPolyline(coords, steps),
      fetchedAtMs: Date.now(),
    };
  }
}

export function resolveRoutingProvider(
  e: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): RoutingProvider | null {
  const kind = (e.NAVIGATION_ROUTING_PROVIDER ?? "").trim().toLowerCase();
  const baseUrl = parseHttpBaseUrl(e.NAVIGATION_ROUTING_BASE_URL);
  const apiKey = (e.NAVIGATION_ROUTING_API_KEY ?? "").trim() || undefined;

  if (kind === "osrm" && baseUrl) {
    return new OsrmRoutingProvider({
      baseUrl,
      carProfile: (e.NAVIGATION_OSRM_CAR_PROFILE ?? "").trim() || "driving",
      motorcycleProfile: (e.NAVIGATION_OSRM_MOTORCYCLE_PROFILE ?? "").trim() || "driving",
      supportsExclude: (e.NAVIGATION_OSRM_SUPPORTS_EXCLUDE ?? "").toLowerCase() === "true",
      apiKey,
      fetchImpl,
    });
  }

  if (kind === "valhalla" && baseUrl) {
    return new ValhallaRoutingProvider({ baseUrl, apiKey, fetchImpl });
  }

  if (kind === "ors" && apiKey) {
    return new OpenRouteServiceProvider({
      apiKey,
      baseUrl: baseUrl ?? "https://api.openrouteservice.org",
      fetchImpl,
    });
  }

  return null;
}
