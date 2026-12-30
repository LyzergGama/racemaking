import { haversineM, type LonLat } from "@/lib/geo/distance";
import type { LivePosition, NavigationProgress, NavigationRoute } from "./types";

const EARTH_RADIUS_M = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const ARRIVAL_RADIUS_M = 35;
export const ARRIVAL_REMAINING_MAX_M = 80;
export const OFF_ROUTE_BASE_THRESHOLD_M = 45;
export const OFF_ROUTE_MAX_THRESHOLD_M = 90;
export const OFF_ROUTE_MAX_FIX_ACCURACY_M = 60;
export const OFF_ROUTE_SUSTAIN_MS = 4000;
export const REROUTE_COOLDOWN_MS = 10_000;
export const STEP_ADVANCE_TOLERANCE_M = 15;

export function normalizeHeading(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Computes initial great-circle bearing in degrees [0, 360) from point `a` to point `b`. */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const lat1 = a[1] * DEG_TO_RAD;
  const lat2 = b[1] * DEG_TO_RAD;
  const dLon = (b[0] - a[0]) * DEG_TO_RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return normalizeHeading(Math.atan2(y, x) * RAD_TO_DEG);
}

/** Returns compact 8-point automotive compass label for degrees [0, 360). */
export function cardinalDirection(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return "--";
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
  return dirs[Math.round(normalizeHeading(deg) / 45) % 8];
}

export function buildCumulativeDistances(coords: readonly [number, number][]): number[] {
  const out = new Array<number>(coords.length);
  if (coords.length === 0) return out;
  out[0] = 0;
  for (let i = 1; i < coords.length; i += 1) {
    out[i] = out[i - 1] + haversineM(coords[i - 1], coords[i]);
  }
  return out;
}

export type PolylineProjection = {
  snapped: [number, number];
  segmentIndex: number;
  distanceToRouteM: number;
  alongDistanceM: number;
  remainingDistanceM: number;
  totalDistanceM: number;
};

/**
 * Projects a WGS84 [lng, lat] point onto a polyline using a local equirectangular tangent plane.
 * When `hintSegment` is provided, applies a small continuity bias to nearby forward segments
 * so self-crossing overpasses or out-and-back loops track smoothly without jumping backward.
 */
export function projectOntoPolyline(
  point: [number, number],
  coords: readonly [number, number][],
  cumDist: readonly number[],
  hintSegment?: number,
): PolylineProjection {
  const totalDistanceM = cumDist.length > 0 ? cumDist[cumDist.length - 1] : 0;
  if (coords.length < 2) {
    const fallback = coords[0] ?? point;
    return {
      snapped: [fallback[0], fallback[1]],
      segmentIndex: 0,
      distanceToRouteM: haversineM(point, fallback),
      alongDistanceM: 0,
      remainingDistanceM: 0,
      totalDistanceM,
    };
  }

  const refLng = point[0];
  const refLat = point[1];
  const cosLat = Math.cos(refLat * DEG_TO_RAD);
  const toXY = (c: readonly [number, number]) => ({
    x: (c[0] - refLng) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat,
    y: (c[1] - refLat) * DEG_TO_RAD * EARTH_RADIUS_M,
  });

  let bestScore = Number.POSITIVE_INFINITY;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestSeg = 0;
  let bestT = 0;
  let bestSnapped: [number, number] = [coords[0][0], coords[0][1]];

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = toXY(coords[i]);
    const b = toXY(coords[i + 1]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lenSq)) : 0;
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const distM = Math.hypot(px, py);

    // Continuity bias (12 m) for nearby forward segments on overlapping routes
    const isNearForward = hintSegment !== undefined && i >= Math.max(0, hintSegment - 1) && i <= hintSegment + 15;
    const score = isNearForward ? Math.max(0, distM - 12) : distM;

    if (score < bestScore) {
      bestScore = score;
      bestDist = distM;
      bestSeg = i;
      bestT = t;
      bestSnapped = [
        coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
        coords[i][1] + t * (coords[i + 1][1] - coords[i][1]),
      ];
    }
  }

  const segLen = (cumDist[bestSeg + 1] ?? totalDistanceM) - (cumDist[bestSeg] ?? 0);
  const alongDistanceM = Math.min(totalDistanceM, Math.max(0, (cumDist[bestSeg] ?? 0) + bestT * segLen));
  const remainingDistanceM = Math.max(0, totalDistanceM - alongDistanceM);

  return {
    snapped: bestSnapped,
    segmentIndex: bestSeg,
    distanceToRouteM: bestDist,
    alongDistanceM,
    remainingDistanceM,
    totalDistanceM,
  };
}

/** Splits route geometry into passed (dimmed) and remaining (active) polylines at the snapped vehicle position. */
export function splitRouteAtProgress(
  coords: readonly [number, number][],
  segmentIndex: number,
  snapped: [number, number],
): { passed: [number, number][]; remaining: [number, number][] } {
  if (coords.length < 2) {
    return { passed: [], remaining: [...coords] };
  }
  const clamped = Math.max(0, Math.min(coords.length - 2, segmentIndex));
  const passed: [number, number][] = [...coords.slice(0, clamped + 1), snapped];
  const remaining: [number, number][] = [snapped, ...coords.slice(clamped + 1)];
  return { passed, remaining };
}

/** Computes bounding box [[minLng, minLat], [maxLng, maxLat]] for fitBounds. */
export function polylineBounds(coords: readonly [number, number][]): [[number, number], [number, number]] {
  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLng)) {
    return [
      [106.7, -6.4],
      [107.0, -6.1],
    ];
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

/**
 * Pure deterministic turn-by-turn navigation tracker.
 * Evaluates snapped route progress, upcoming maneuver step progression, dynamic ETA,
 * arrival detection, and sustained off-route detection with reroute cooldown.
 */
export class NavigationTracker {
  private route: NavigationRoute;
  private cumDist: number[];
  private lastSegmentIndex = 0;
  private currentStepIndex: number;
  private offRouteSinceMonoMs: number | null = null;
  private offRouteFixCount = 0;
  private lastRerouteMonoMs: number | null = null;

  constructor(route: NavigationRoute) {
    this.route = route;
    this.cumDist = buildCumulativeDistances(route.coordinates);
    this.currentStepIndex = route.steps.length > 1 ? 1 : 0;
  }

  getRoute(): NavigationRoute {
    return this.route;
  }

  replaceRoute(nextRoute: NavigationRoute, monoMs: number): void {
    this.route = nextRoute;
    this.cumDist = buildCumulativeDistances(nextRoute.coordinates);
    this.lastSegmentIndex = 0;
    this.currentStepIndex = nextRoute.steps.length > 1 ? 1 : 0;
    this.offRouteSinceMonoMs = null;
    this.offRouteFixCount = 0;
    this.lastRerouteMonoMs = monoMs;
  }

  markRerouteTriggered(monoMs: number): void {
    this.lastRerouteMonoMs = monoMs;
    this.offRouteSinceMonoMs = null;
    this.offRouteFixCount = 0;
  }

  update(pos: LivePosition, nowWallMs: number = Date.now()): NavigationProgress {
    const coords = this.route.coordinates;
    const steps = this.route.steps;
    const proj = projectOntoPolyline([pos.lng, pos.lat], coords, this.cumDist, this.lastSegmentIndex);

    // Off-route threshold widens gently with noisy urban GPS accuracy so weak fixes don't thrash rerouting
    const thresholdM = Math.min(
      OFF_ROUTE_MAX_THRESHOLD_M,
      Math.max(OFF_ROUTE_BASE_THRESHOLD_M, pos.accuracyM * 1.5),
    );
    const credibleAccuracy = pos.accuracyM <= OFF_ROUTE_MAX_FIX_ACCURACY_M;
    const offRoute = credibleAccuracy && proj.distanceToRouteM > thresholdM;

    if (!offRoute) {
      this.lastSegmentIndex = proj.segmentIndex;
      this.offRouteSinceMonoMs = null;
      this.offRouteFixCount = 0;
    } else {
      if (this.offRouteSinceMonoMs === null) {
        this.offRouteSinceMonoMs = pos.monoMs;
      }
      this.offRouteFixCount += 1;
    }

    const offRouteSustainedMs =
      offRoute && this.offRouteSinceMonoMs !== null ? Math.max(0, pos.monoMs - this.offRouteSinceMonoMs) : 0;

    // Advance upcoming maneuver step monotonically as the vehicle passes each step's maneuver vertex
    while (this.currentStepIndex < steps.length - 1) {
      const stepGeomIdx = Math.min(this.cumDist.length - 1, Math.max(0, steps[this.currentStepIndex].geometryIndex));
      const stepAlongM = this.cumDist[stepGeomIdx] ?? 0;
      if (proj.alongDistanceM >= stepAlongM + STEP_ADVANCE_TOLERANCE_M) {
        this.currentStepIndex += 1;
      } else {
        break;
      }
    }

    const activeStep = steps[this.currentStepIndex];
    const activeStepGeomIdx = Math.min(this.cumDist.length - 1, Math.max(0, activeStep?.geometryIndex ?? coords.length - 1));
    const activeStepAlongM = this.cumDist[activeStepGeomIdx] ?? proj.totalDistanceM;
    const distanceToNextManeuverM = Math.max(0, activeStepAlongM - proj.alongDistanceM);
    const nextStepIndex = this.currentStepIndex + 1 < steps.length ? this.currentStepIndex + 1 : null;

    // Arrival check: within 35 m of final coordinate AND within 80 m of remaining polyline length
    const destCoord = coords[coords.length - 1];
    const directDestDistM = haversineM([pos.lng, pos.lat], destCoord);
    const arrived = directDestDistM <= ARRIVAL_RADIUS_M && proj.remainingDistanceM <= ARRIVAL_REMAINING_MAX_M;

    // Dynamic remaining duration & ETA (blending route baseline pace with live speed gently)
    const remainingFraction = proj.totalDistanceM > 1 ? proj.remainingDistanceM / proj.totalDistanceM : 0;
    const baselineRemS = Math.max(0, this.route.durationS * remainingFraction);
    let remainingDurationS = baselineRemS;
    if (
      !arrived &&
      pos.speedMps !== null &&
      Number.isFinite(pos.speedMps) &&
      pos.speedMps >= 2.0 &&
      pos.accuracyM <= 25 &&
      baselineRemS > 10
    ) {
      const liveEstimateS = proj.remainingDistanceM / pos.speedMps;
      const clampedLiveS = Math.max(baselineRemS * 0.45, Math.min(baselineRemS * 2.2, liveEstimateS));
      remainingDurationS = baselineRemS * 0.75 + clampedLiveS * 0.25;
    }
    if (arrived) remainingDurationS = 0;

    const etaMs = nowWallMs + Math.round(remainingDurationS * 1000);

    const cooldownReady =
      this.lastRerouteMonoMs === null || pos.monoMs - this.lastRerouteMonoMs >= REROUTE_COOLDOWN_MS;
    const shouldReroute =
      !arrived && offRoute && cooldownReady && (offRouteSustainedMs >= OFF_ROUTE_SUSTAIN_MS || this.offRouteFixCount >= 3);

    return {
      snapped: proj.snapped,
      segmentIndex: proj.segmentIndex,
      alongDistanceM: proj.alongDistanceM,
      distanceToRouteM: proj.distanceToRouteM,
      remainingDistanceM: arrived ? 0 : proj.remainingDistanceM,
      remainingDurationS,
      etaMs,
      currentStepIndex: this.currentStepIndex,
      nextStepIndex,
      distanceToNextManeuverM: arrived ? 0 : distanceToNextManeuverM,
      offRoute,
      offRouteSustainedMs,
      shouldReroute,
      arrived,
    };
  }
}
