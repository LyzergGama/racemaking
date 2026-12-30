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
export const STEP_ADVANCE_TOLERANCE_M = 12;
export const STEP_TURN_ALIGNED_ADVANCE_M = 6;
export const MAX_CREDIBLE_PROGRESS_ACCURACY_M = 120;

export function normalizeHeading(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Returns shortest unsigned angular difference in degrees [0, 180] between two bearings. */
export function headingDeltaDeg(a: number, b: number): number {
  const diff = Math.abs(normalizeHeading(a) - normalizeHeading(b));
  return diff > 180 ? 360 - diff : diff;
}

/** Circularly blends previous and next heading by factor `alpha` in (0, 1]. */
export function smoothHeadingDeg(prev: number, next: number, alpha: number): number {
  const p = normalizeHeading(prev);
  const n = normalizeHeading(next);
  let delta = n - p;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return normalizeHeading(p + delta * alpha);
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

export type ProjectionOptions = {
  hintSegment?: number;
  hintAlongM?: number;
  headingDeg?: number | null;
  maxForwardJumpM?: number;
  maxBackwardJumpM?: number;
  corridorThresholdM?: number;
};

function directionPenaltyM(
  a: readonly [number, number],
  b: readonly [number, number],
  segLenM: number,
  headingDeg: number | null | undefined,
): number {
  if (headingDeg === null || headingDeg === undefined || !Number.isFinite(headingDeg) || segLenM < 3) {
    return 0;
  }
  const segBearing = bearingDeg(a, b);
  const delta = headingDeltaDeg(headingDeg, segBearing);
  // Strongly penalize opposite-direction parallel/return lanes (U-turns, divided highways, out-and-back routes)
  if (delta > 110) return 45;
  if (delta > 50) return ((delta - 50) / 60) * 14;
  return 0;
}

/**
 * Projects a WGS84 [lng, lat] point onto a polyline using a local equirectangular tangent plane.
 *
 * Map-matching protections:
 *   1. When progress hints (`hintAlongM` / `hintSegment`) are supplied, searches a physically reachable
 *      local window first so loops, U-turns, and overlapping roads cannot jump forward to the destination
 *      or backward to earlier legs.
 *   2. Applies a heading-alignment penalty when `headingDeg` is known so opposite-direction parallel lanes
 *      are rejected in favor of the matching travel direction.
 *   3. Falls back to global search only when no local segment lies within the active route corridor.
 */
export function projectOntoPolyline(
  point: [number, number],
  coords: readonly [number, number][],
  cumDist: readonly number[],
  hintOrOptions?: number | ProjectionOptions,
): PolylineProjection {
  const opts: ProjectionOptions =
    typeof hintOrOptions === "number" ? { hintSegment: hintOrOptions } : (hintOrOptions ?? {});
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

  type Candidate = {
    score: number;
    distM: number;
    seg: number;
    t: number;
    snapped: [number, number];
    alongM: number;
  };

  const evaluateSegment = (i: number, applyForwardContinuity: boolean): Candidate => {
    const a = toXY(coords[i]);
    const b = toXY(coords[i + 1]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lenSq)) : 0;
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const distM = Math.hypot(px, py);

    const segStartM = cumDist[i] ?? 0;
    const segEndM = cumDist[i + 1] ?? totalDistanceM;
    const segLenM = Math.max(0, segEndM - segStartM);
    const alongM = Math.min(totalDistanceM, Math.max(0, segStartM + t * segLenM));

    let score = distM + directionPenaltyM(coords[i], coords[i + 1], segLenM, opts.headingDeg);

    if (applyForwardContinuity && opts.hintAlongM !== undefined) {
      const deltaAlong = alongM - opts.hintAlongM;
      // Gentle penalty for small backward jitter; continuity preference for immediate forward segments
      if (deltaAlong < -8) {
        score += Math.min(20, Math.abs(deltaAlong) * 0.25);
      } else if (deltaAlong >= -8 && deltaAlong <= 120) {
        score = Math.max(0, score - 6);
      }
    } else if (applyForwardContinuity && opts.hintSegment !== undefined) {
      const isNearForward = i >= Math.max(0, opts.hintSegment - 1) && i <= opts.hintSegment + 12;
      if (isNearForward) score = Math.max(0, score - 8);
    }

    return {
      score,
      distM,
      seg: i,
      t,
      snapped: [
        coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
        coords[i][1] + t * (coords[i + 1][1] - coords[i][1]),
      ],
      alongM,
    };
  };

  let bestLocal: Candidate | null = null;
  const hasWindow = opts.hintAlongM !== undefined;
  const minAlong = hasWindow ? Math.max(0, opts.hintAlongM! - (opts.maxBackwardJumpM ?? 60)) : 0;
  const maxAlong = hasWindow
    ? Math.min(totalDistanceM, opts.hintAlongM! + (opts.maxForwardJumpM ?? 240))
    : totalDistanceM;
  const corridorThreshold = opts.corridorThresholdM ?? OFF_ROUTE_MAX_THRESHOLD_M;

  if (hasWindow) {
    for (let i = 0; i < coords.length - 1; i += 1) {
      const segStart = cumDist[i] ?? 0;
      const segEnd = cumDist[i + 1] ?? totalDistanceM;
      if (segEnd < minAlong || segStart > maxAlong) continue;
      const cand = evaluateSegment(i, true);
      if (!bestLocal || cand.score < bestLocal.score) {
        bestLocal = cand;
      }
    }
  }

  let chosen: Candidate | null =
    bestLocal && bestLocal.distM <= corridorThreshold ? bestLocal : null;

  // Global search only when no local hint was given OR vehicle is outside the local corridor
  if (!chosen) {
    let bestGlobal: Candidate | null = null;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const cand = evaluateSegment(i, !hasWindow);
      if (!bestGlobal || cand.score < bestGlobal.score) {
        bestGlobal = cand;
      }
    }
    // If both local and global are off-route, stay anchored to local progress rather than jumping randomly
    if (bestLocal && bestGlobal && bestGlobal.distM > corridorThreshold && bestLocal.distM <= bestGlobal.distM + 40) {
      chosen = bestLocal;
    } else {
      chosen = bestGlobal ?? bestLocal!;
    }
  }

  const remainingDistanceM = Math.max(0, totalDistanceM - chosen.alongM);

  return {
    snapped: chosen.snapped,
    segmentIndex: chosen.seg,
    distanceToRouteM: chosen.distM,
    alongDistanceM: chosen.alongM,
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
 * Evaluates windowed, heading-aware route progress, monotonic maneuver progression, dynamic ETA,
 * false-arrival-resistant destination detection, and sustained off-route detection with backoff cooldown.
 */
export class NavigationTracker {
  private route: NavigationRoute;
  private cumDist: number[];
  private lastSegmentIndex = 0;
  private lastAlongM = 0;
  private maxProgressAlongM = 0;
  private hasOnRouteLock = false;
  private lastUpdateMonoMs: number | null = null;
  private currentStepIndex: number;
  private offRouteSinceMonoMs: number | null = null;
  private offRouteFixCount = 0;
  private nextAllowedRerouteMonoMs = 0;

  constructor(route: NavigationRoute) {
    this.route = route;
    this.cumDist = buildCumulativeDistances(route.coordinates);
    this.currentStepIndex = this.initialStepIndex(route);
  }

  private initialStepIndex(route: NavigationRoute): number {
    if (route.steps.length <= 1) return 0;
    // Skip index 0 ("depart") when a subsequent maneuver exists
    return 1;
  }

  getRoute(): NavigationRoute {
    return this.route;
  }

  replaceRoute(nextRoute: NavigationRoute, monoMs: number): void {
    this.route = nextRoute;
    this.cumDist = buildCumulativeDistances(nextRoute.coordinates);
    this.lastSegmentIndex = 0;
    this.lastAlongM = 0;
    this.maxProgressAlongM = 0;
    this.hasOnRouteLock = false;
    this.lastUpdateMonoMs = monoMs;
    this.currentStepIndex = this.initialStepIndex(nextRoute);
    this.offRouteSinceMonoMs = null;
    this.offRouteFixCount = 0;
    this.nextAllowedRerouteMonoMs = monoMs + REROUTE_COOLDOWN_MS;
  }

  markRerouteTriggered(monoMs: number, cooldownMs: number = REROUTE_COOLDOWN_MS): void {
    this.nextAllowedRerouteMonoMs = monoMs + Math.max(REROUTE_COOLDOWN_MS, cooldownMs);
    this.offRouteSinceMonoMs = null;
    this.offRouteFixCount = 0;
  }

  resetOffRouteState(): void {
    this.offRouteSinceMonoMs = null;
    this.offRouteFixCount = 0;
  }

  update(pos: LivePosition, nowWallMs: number = Date.now()): NavigationProgress {
    const coords = this.route.coordinates;
    const steps = this.route.steps;
    const dtS =
      this.lastUpdateMonoMs !== null ? Math.max(0.5, Math.min(30, (pos.monoMs - this.lastUpdateMonoMs) / 1000)) : 2;
    this.lastUpdateMonoMs = pos.monoMs;

    // Off-route threshold widens gently with noisy urban GPS accuracy so weak fixes don't thrash rerouting
    const thresholdM = Math.min(
      OFF_ROUTE_MAX_THRESHOLD_M,
      Math.max(OFF_ROUTE_BASE_THRESHOLD_M, pos.accuracyM * 1.5),
    );

    const maxForwardJumpM = Math.max(180, dtS * 55);
    const proj = projectOntoPolyline([pos.lng, pos.lat], coords, this.cumDist, {
      hintSegment: this.hasOnRouteLock ? this.lastSegmentIndex : 0,
      hintAlongM: this.hasOnRouteLock ? this.lastAlongM : 0,
      headingDeg: pos.headingDeg,
      maxForwardJumpM: this.hasOnRouteLock ? maxForwardJumpM : Math.max(250, this.cumDist[this.cumDist.length - 1] * 0.25),
      maxBackwardJumpM: 60,
      corridorThresholdM: thresholdM,
    });

    const credibleAccuracy = pos.accuracyM <= OFF_ROUTE_MAX_FIX_ACCURACY_M;
    const usableProgressAccuracy = pos.accuracyM <= MAX_CREDIBLE_PROGRESS_ACCURACY_M;
    const offRoute = credibleAccuracy && proj.distanceToRouteM > thresholdM;

    if (!offRoute && usableProgressAccuracy) {
      this.hasOnRouteLock = true;
      this.lastSegmentIndex = proj.segmentIndex;
      this.lastAlongM = proj.alongDistanceM;
      if (proj.alongDistanceM > this.maxProgressAlongM) {
        this.maxProgressAlongM = proj.alongDistanceM;
      }
      this.offRouteSinceMonoMs = null;
      this.offRouteFixCount = 0;
    } else if (offRoute) {
      if (this.offRouteSinceMonoMs === null) {
        this.offRouteSinceMonoMs = pos.monoMs;
      }
      this.offRouteFixCount += 1;
    }

    const offRouteSustainedMs =
      offRoute && this.offRouteSinceMonoMs !== null ? Math.max(0, pos.monoMs - this.offRouteSinceMonoMs) : 0;

    // Advance upcoming maneuver step monotonically ONLY while reliably on-route (never while off-route or garbage GPS)
    if (!offRoute && usableProgressAccuracy) {
      while (this.currentStepIndex < steps.length - 1) {
        const currStep = steps[this.currentStepIndex];
        const stepGeomIdx = Math.min(this.cumDist.length - 1, Math.max(0, currStep.geometryIndex));
        const stepAlongM = this.cumDist[stepGeomIdx] ?? 0;
        const headingAlignedAfterTurn =
          pos.headingDeg !== null &&
          currStep.bearingAfterDeg !== null &&
          headingDeltaDeg(pos.headingDeg, currStep.bearingAfterDeg) <= 40;
        const advanceThreshold = headingAlignedAfterTurn ? STEP_TURN_ALIGNED_ADVANCE_M : STEP_ADVANCE_TOLERANCE_M;

        if (proj.alongDistanceM >= stepAlongM + advanceThreshold) {
          this.currentStepIndex += 1;
        } else {
          break;
        }
      }
    }

    const activeStep = steps[this.currentStepIndex];
    const activeStepGeomIdx = Math.min(
      this.cumDist.length - 1,
      Math.max(0, activeStep?.geometryIndex ?? coords.length - 1),
    );
    const activeStepAlongM = this.cumDist[activeStepGeomIdx] ?? proj.totalDistanceM;
    const distanceToNextManeuverM = Math.max(0, activeStepAlongM - proj.alongDistanceM);
    const nextStepIndex = this.currentStepIndex + 1 < steps.length ? this.currentStepIndex + 1 : null;

    // Arrival check: within 35 m of destination, <= 80 m remaining on polyline, credible accuracy,
    // and legitimate forward progress (prevents instant false arrival at the start of loop/out-and-back routes!)
    const destCoord = coords[coords.length - 1];
    const directDestDistM = haversineM([pos.lng, pos.lat], destCoord);
    const hasLegitimateProgress =
      proj.totalDistanceM <= 120 || this.maxProgressAlongM >= proj.totalDistanceM * 0.45;
    const arrived =
      !offRoute &&
      credibleAccuracy &&
      hasLegitimateProgress &&
      directDestDistM <= ARRIVAL_RADIUS_M &&
      proj.remainingDistanceM <= ARRIVAL_REMAINING_MAX_M;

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

    const cooldownReady = pos.monoMs >= this.nextAllowedRerouteMonoMs;
    const shouldReroute =
      !arrived &&
      offRoute &&
      cooldownReady &&
      (offRouteSustainedMs >= OFF_ROUTE_SUSTAIN_MS || this.offRouteFixCount >= 3);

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
