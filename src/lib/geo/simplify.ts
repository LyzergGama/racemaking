import { ROUTE_LIMITS } from "./constants";
import type { LonLat } from "./distance";
import { roundWaypoints, type Waypoint } from "./route";

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_M = 6_371_008.8;

/**
 * Perpendicular distance (in meters, local equirectangular projection) from point P to segment AB.
 */
function pointToSegmentDistM(p: LonLat, a: LonLat, b: LonLat): number {
  const meanLatRad = ((a[1] + b[1] + p[1]) / 3) * DEG_TO_RAD;
  const cosLat = Math.cos(meanLatRad);

  const ax = a[0] * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const ay = a[1] * DEG_TO_RAD * EARTH_RADIUS_M;
  const bx = b[0] * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const by = b[1] * DEG_TO_RAD * EARTH_RADIUS_M;
  const px = p[0] * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const py = p[1] * DEG_TO_RAD * EARTH_RADIUS_M;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/** Iterative Ramer-Douglas-Peucker simplification returning kept indices in ascending order. */
function douglasPeucker(pts: readonly Waypoint[], epsilonM: number): Waypoint[] {
  if (pts.length <= 2) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = pointToSegmentDistM(pts[i], pts[start], pts[end]);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilonM && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Waypoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]);
  }
  return out;
}

function dedupeConsecutive(pts: readonly Waypoint[]): Waypoint[] {
  if (pts.length === 0) return [];
  const out: Waypoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    if (pts[i][0] !== prev[0] || pts[i][1] !== prev[1]) {
      out.push(pts[i]);
    }
  }
  return out;
}

/**
 * Fits an arbitrary road-routed polyline (e.g. 200..3000+ vertices from Valhalla/OSRM)
 * into RaceMAKING's existing `public.routes` LineString/waypoints limit (2..100 vertices)
 * while preserving exact start/end coordinates and maximum road curvature fidelity.
 */
export function simplifyRouteWaypoints(
  coords: readonly LonLat[],
  maxPoints: number = ROUTE_LIMITS.maxWaypoints,
): Waypoint[] {
  const cap = Math.max(2, Math.floor(maxPoints));
  const rounded = dedupeConsecutive(roundWaypoints(coords));
  if (rounded.length <= cap) return rounded;

  // Binary search the smallest Douglas-Peucker epsilon (meters) that stays within `cap` vertices.
  let lo = 0;
  let hi = 2;
  let best = rounded;

  while (hi < 50_000) {
    const candidate = douglasPeucker(rounded, hi);
    if (candidate.length <= cap) {
      best = candidate;
      break;
    }
    lo = hi;
    hi *= 2;
  }

  if (best.length <= cap) {
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) / 2;
      const candidate = douglasPeucker(rounded, mid);
      if (candidate.length <= cap) {
        best = candidate;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return best;
  }

  // Fallback for degenerate geometries: uniform subsample locking exact start and end points.
  const sampled: Waypoint[] = [rounded[0]];
  const step = (rounded.length - 1) / (cap - 1);
  for (let i = 1; i < cap - 1; i++) {
    sampled.push(rounded[Math.round(i * step)]);
  }
  sampled.push(rounded[rounded.length - 1]);
  return dedupeConsecutive(sampled);
}

function shortPlaceName(label: string, maxLen: number): string {
  const primary = label.split(",")[0]?.trim() || label.trim();
  if (primary.length <= maxLen) return primary;
  return `${primary.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/** Suggests a clean default title (<= 80 chars) for an A-to-B generated route. */
export function suggestAtoBRouteTitle(originLabel: string, destLabel: string): string {
  const a = shortPlaceName(originLabel, 36);
  const b = shortPlaceName(destLabel, 36);
  const combined = `${a} → ${b}`;
  return combined.length <= 80 ? combined : combined.slice(0, 80).trimEnd();
}

/** Suggests concise editable route metadata (<= 500 chars) compatible with public.routes.description. */
export function suggestAtoBRouteDescription(params: {
  originLabel: string;
  destLabel: string;
  profileLabel: string;
  distanceLabel: string;
  durationLabel: string;
}): string {
  const raw = `Rute A ke B · ${params.profileLabel} · ${params.distanceLabel} · ±${params.durationLabel} (${shortPlaceName(params.originLabel, 80)} → ${shortPlaceName(params.destLabel, 80)})`;
  return raw.length <= 500 ? raw : `${raw.slice(0, 499).trimEnd()}…`;
}
