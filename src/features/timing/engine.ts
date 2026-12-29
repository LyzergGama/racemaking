import type {
  GeoJsonBoundary,
  GeoJsonLineString,
  GeoJsonPolygon,
  GpsQuality,
  RaceSessionConfig,
  TimingFix,
} from "./types";

/**
 * Pure deterministic closed-circuit crossing & lap state machine (ADR 0019 §3, §4).
 * Tangent-plane projection and segment intersection mirror public.race_segment_intersect_2d
 * and public.race_gate_frame in 20261230000002_race_timing_schema_and_validation.sql identically.
 */

export const EARTH_RADIUS_M = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;
const EPS = 1e-9;

export const MAX_LAP_FIXES = 600;
export const DEFAULT_MIN_CROSSING_COOLDOWN_MS = 5000;
export const MOVING_LOCK_THRESHOLD_MPS = 10 / 3.6; // 10 km/h safety lock threshold (ADR 0019 §10)
export const GATE_ACCURACY_MAX_M = 15;
export const LAP_ACCURACY_MAX_M = 25;
export const GPS_DROPOUT_MS = 5000;
export const GPS_CLOCK_DIVERGENCE_MS = 2000;
export const GAP_ANCHOR_THRESHOLD_MS = 2500;
export const OUTSIDE_VENUE_ABORT_MS = 15000;

export type SegmentIntersection =
  | { hit: true; alpha: number; beta: number }
  | { hit: false; alpha: null; beta: null };

export function segmentIntersect2D(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  g1x: number,
  g1y: number,
  g2x: number,
  g2y: number,
): SegmentIntersection {
  const rx = p2x - p1x;
  const ry = p2y - p1y;
  const sx = g2x - g1x;
  const sy = g2y - g1y;
  const qx = g1x - p1x;
  const qy = g1y - p1y;
  const denom = rx * sy - ry * sx;

  if (Math.abs(denom) < EPS) {
    return { hit: false, alpha: null, beta: null };
  }

  const a = (qx * sy - qy * sx) / denom;
  const b = (qx * ry - qy * rx) / denom;
  if (a >= -EPS && a <= 1 + EPS && b >= -EPS && b <= 1 + EPS) {
    return {
      hit: true,
      alpha: Math.min(1, Math.max(0, a)),
      beta: Math.min(1, Math.max(0, b)),
    };
  }
  return { hit: false, alpha: null, beta: null };
}

export type GateFrame = {
  originLng: number;
  originLat: number;
  cosLat: number;
  g1x: number;
  g1y: number;
  g2x: number;
  g2y: number;
  dirX: number;
  dirY: number;
};

export function projectToFrame(frame: Pick<GateFrame, "originLng" | "originLat" | "cosLat">, lng: number, lat: number): { x: number; y: number } {
  return {
    x: (lng - frame.originLng) * DEG_TO_RAD * EARTH_RADIUS_M * frame.cosLat,
    y: (lat - frame.originLat) * DEG_TO_RAD * EARTH_RADIUS_M,
  };
}

export function buildGateFrame(layout: GeoJsonLineString, gate: GeoJsonLineString): GateFrame {
  const g0 = gate.coordinates[0];
  const g1 = gate.coordinates[1];
  if (!g0 || !g1) throw new Error("start_finish_line must have at least 2 points");

  const originLng = (g0[0] + g1[0]) / 2;
  const originLat = (g0[1] + g1[1]) / 2;
  const cosLat = Math.cos(originLat * DEG_TO_RAD);
  const base = { originLng, originLat, cosLat };
  const pG1 = projectToFrame(base, g0[0], g0[1]);
  const pG2 = projectToFrame(base, g1[0], g1[1]);

  let dirX: number | null = null;
  let dirY: number | null = null;

  for (let i = 0; i < layout.coordinates.length - 1; i += 1) {
    const a = layout.coordinates[i];
    const b = layout.coordinates[i + 1];
    const pa = projectToFrame(base, a[0], a[1]);
    const pb = projectToFrame(base, b[0], b[1]);
    const ix = segmentIntersect2D(pa.x, pa.y, pb.x, pb.y, pG1.x, pG1.y, pG2.x, pG2.y);
    if (ix.hit) {
      const vx = pb.x - pa.x;
      const vy = pb.y - pa.y;
      const len = Math.hypot(vx, vy);
      if (len > 0) {
        dirX = vx / len;
        dirY = vy / len;
        break;
      }
    }
  }

  if (dirX === null || dirY === null) {
    throw new Error("start_finish_line does not intersect layout");
  }

  return {
    originLng,
    originLat,
    cosLat,
    g1x: pG1.x,
    g1y: pG1.y,
    g2x: pG2.x,
    g2y: pG2.y,
    dirX,
    dirY,
  };
}

function pointInRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInRings(lng: number, lat: number, rings: [number, number][][]): boolean {
  const [outer, ...holes] = rings;
  if (!outer || !pointInRing(lng, lat, outer)) return false;
  for (const hole of holes) {
    if (pointInRing(lng, lat, hole)) return false;
  }
  return true;
}

export function pointInPolygon(lng: number, lat: number, polygon: GeoJsonPolygon): boolean {
  return pointInRings(lng, lat, polygon.coordinates);
}

export function pointInBoundary(lng: number, lat: number, boundary: GeoJsonBoundary): boolean {
  if (boundary.type === "Polygon") {
    return pointInRings(lng, lat, boundary.coordinates);
  }
  for (const polyRings of boundary.coordinates) {
    if (pointInRings(lng, lat, polyRings)) return true;
  }
  return false;
}

/**
 * Caps a lap fix list to <= 600 points (matching server DB cap) while always preserving
 * the first 2 fixes (start crossing pair), last 2 fixes (finish crossing pair), and
 * endpoints bordering any interior gap > 2500 ms so uniform decimation never widens a
 * 3-4 s pause into a false > 5 s gps_dropout rejection.
 */
export function capLapFixes(fixes: readonly TimingFix[], maxCount = MAX_LAP_FIXES): TimingFix[] {
  const n = fixes.length;
  if (n <= maxCount) return [...fixes];
  if (maxCount < 4) return fixes.slice(0, maxCount);

  const anchors = new Set<number>([0, 1, n - 2, n - 1]);
  const gapPairs: Array<{ dt: number; left: number; right: number }> = [];
  for (let i = 2; i < n - 1; i += 1) {
    const dt = fixes[i].t_mono_ms - fixes[i - 1].t_mono_ms;
    if (dt > GAP_ANCHOR_THRESHOLD_MS) {
      gapPairs.push({ dt, left: i - 1, right: i });
    }
  }
  // Prioritize largest gaps if an extreme trace had dozens of gaps
  gapPairs.sort((a, b) => b.dt - a.dt);
  for (const g of gapPairs) {
    const needed = (anchors.has(g.left) ? 0 : 1) + (anchors.has(g.right) ? 0 : 1);
    if (anchors.size + needed <= maxCount) {
      anchors.add(g.left);
      anchors.add(g.right);
    }
  }

  const sortedAnchors = [...anchors].sort((a, b) => a - b);
  let remainingBudget = maxCount - sortedAnchors.length;
  if (remainingBudget <= 0) {
    return sortedAnchors.map((idx) => fixes[idx]);
  }

  // Distribute remaining budget across spans between consecutive anchors proportional to span length
  const spans: Array<{ start: number; end: number; avail: number; alloc: number; frac: number }> = [];
  let totalAvail = 0;
  for (let s = 0; s < sortedAnchors.length - 1; s += 1) {
    const start = sortedAnchors[s];
    const end = sortedAnchors[s + 1];
    const avail = Math.max(0, end - start - 1);
    if (avail > 0) {
      spans.push({ start, end, avail, alloc: 0, frac: 0 });
      totalAvail += avail;
    }
  }

  if (totalAvail > 0) {
    let assigned = 0;
    for (const sp of spans) {
      const exact = (sp.avail / totalAvail) * remainingBudget;
      sp.alloc = Math.min(sp.avail, Math.floor(exact));
      sp.frac = exact - sp.alloc;
      assigned += sp.alloc;
    }
    remainingBudget -= assigned;
    const byFrac = [...spans].sort((a, b) => b.frac - a.frac);
    for (const sp of byFrac) {
      if (remainingBudget <= 0) break;
      if (sp.alloc < sp.avail) {
        sp.alloc += 1;
        remainingBudget -= 1;
      }
    }
    for (const sp of spans) {
      for (let k = 1; k <= sp.alloc; k += 1) {
        const offset = Math.round((k * (sp.avail + 1)) / (sp.alloc + 1));
        const idx = Math.min(sp.end - 1, Math.max(sp.start + 1, sp.start + offset));
        anchors.add(idx);
      }
    }
  }

  return [...anchors].sort((a, b) => a - b).map((idx) => fixes[idx]);
}

export type TimingWarning = "poor_accuracy" | "gps_dropout" | "reverse_crossing" | "outside_venue" | "stale_fix" | "tab_backgrounded";

export type CompletedLapCandidate = {
  lapIndex: number;
  idempotencyKey: string;
  provisionalLapMs: number;
  startCrossMonoMs: number;
  endCrossMonoMs: number;
  fixes: TimingFix[];
};

export type EngineSnapshot = {
  state: "armed" | "running" | "paused" | "completed";
  firstCrossingMonoMs: number | null;
  currentLapStartMonoMs: number | null;
  lastFixMonoMs: number | null;
  currentLapNumber: number;
  completedLapCount: number;
  lastLapMs: number | null;
  bestLapMs: number | null;
  currentSpeedMps: number;
  isMoving: boolean;
  lastAccuracyM: number | null;
  gpsQuality: GpsQuality;
  warning: TimingWarning | null;
  outsideVenueElapsedMs: number;
  fixCountInCurrentLap: number;
};

export type EngineProcessResult = {
  snapshot: EngineSnapshot;
  firstCrossingTriggered: boolean;
  completedLap: CompletedLapCandidate | null;
  outsideVenueExceeded: boolean;
};

export type EngineOptions = {
  minCrossingCooldownMs?: number;
  uuidGenerator?: () => string;
};

function defaultUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Deterministic RFC4122 v4 fallback for environments without crypto.randomUUID
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export class LapTimingEngine {
  private readonly frame: GateFrame;
  private readonly boundary: GeoJsonBoundary;
  private readonly minCooldownMs: number;
  private readonly makeUuid: () => string;

  private state: "armed" | "running" | "paused" | "completed" = "armed";
  private prevFix: TimingFix | null = null;
  private prevProj: { x: number; y: number } | null = null;

  private firstCrossingMonoMs: number | null = null;
  private currentLapStartMonoMs: number | null = null;
  private lastCrossMonoMs: number | null = null;
  private lastCrossFixIdx = -99;
  private lastCrossAlpha = -1;
  private totalFixIndex = 0;

  private currentLapFixes: TimingFix[] = [];
  private completedLapCount = 0;
  private lastLapMs: number | null = null;
  private bestLapMs: number | null = null;

  private currentSpeedMps = 0;
  private lastAccuracyM: number | null = null;
  private gpsQuality: GpsQuality = "acquiring";
  private warning: TimingWarning | null = null;
  private outsideSinceMonoMs: number | null = null;

  constructor(config: Pick<RaceSessionConfig, "layout" | "start_finish_line" | "boundary">, options: EngineOptions = {}) {
    this.frame = buildGateFrame(config.layout, config.start_finish_line);
    this.boundary = config.boundary;
    this.minCooldownMs = options.minCrossingCooldownMs ?? DEFAULT_MIN_CROSSING_COOLDOWN_MS;
    this.makeUuid = options.uuidGenerator ?? defaultUuid;
  }

  getGateFrame(): GateFrame {
    return this.frame;
  }

  getSnapshot(): EngineSnapshot {
    const outsideElapsed =
      this.outsideSinceMonoMs !== null && this.prevFix !== null
        ? Math.max(0, this.prevFix.t_mono_ms - this.outsideSinceMonoMs)
        : 0;
    return {
      state: this.state,
      firstCrossingMonoMs: this.firstCrossingMonoMs,
      currentLapStartMonoMs: this.currentLapStartMonoMs,
      lastFixMonoMs: this.prevFix?.t_mono_ms ?? null,
      currentLapNumber: this.firstCrossingMonoMs === null ? 0 : this.completedLapCount + 1,
      completedLapCount: this.completedLapCount,
      lastLapMs: this.lastLapMs,
      bestLapMs: this.bestLapMs,
      currentSpeedMps: this.currentSpeedMps,
      isMoving: this.currentSpeedMps >= MOVING_LOCK_THRESHOLD_MPS,
      lastAccuracyM: this.lastAccuracyM,
      gpsQuality: this.gpsQuality,
      warning: this.warning,
      outsideVenueElapsedMs: outsideElapsed,
      fixCountInCurrentLap: this.currentLapFixes.length,
    };
  }

  markPausedForBackground(): EngineSnapshot {
    if (this.state === "armed" || this.state === "running") {
      this.state = "paused";
      this.warning = "tab_backgrounded";
    }
    return this.getSnapshot();
  }

  resumeFromBackground(): EngineSnapshot {
    if (this.state === "paused") {
      this.state = this.firstCrossingMonoMs !== null ? "running" : "armed";
    }
    return this.getSnapshot();
  }

  markGpsLost(): EngineSnapshot {
    this.currentSpeedMps = 0;
    this.gpsQuality = "lost";
    this.warning = "gps_dropout";
    return this.getSnapshot();
  }

  complete(): EngineSnapshot {
    this.state = "completed";
    this.currentSpeedMps = 0;
    return this.getSnapshot();
  }

  processFix(fix: TimingFix): EngineProcessResult {
    if (this.state === "completed") {
      return {
        snapshot: this.getSnapshot(),
        firstCrossingTriggered: false,
        completedLap: null,
        outsideVenueExceeded: false,
      };
    }

    if (this.state === "paused") {
      this.state = this.firstCrossingMonoMs !== null ? "running" : "armed";
    }

    // Reject non-monotonic, duplicate/stale cached, or clock-divergent browser fixes before mutating state
    if (this.prevFix !== null) {
      const dtMs = fix.t_mono_ms - this.prevFix.t_mono_ms;
      if (dtMs <= 0) {
        this.warning = "stale_fix";
        return { snapshot: this.getSnapshot(), firstCrossingTriggered: false, completedLap: null, outsideVenueExceeded: false };
      }
      const isDuplicateCached =
        fix.lat === this.prevFix.lat && fix.lng === this.prevFix.lng && fix.t_gps_ms === this.prevFix.t_gps_ms;
      const isBackwardGps = fix.t_gps_ms < this.prevFix.t_gps_ms;
      const isGpsDivergent = Math.abs((fix.t_gps_ms - this.prevFix.t_gps_ms) - dtMs) > GPS_CLOCK_DIVERGENCE_MS;
      if (isDuplicateCached || isBackwardGps || isGpsDivergent) {
        this.warning = "stale_fix";
        return { snapshot: this.getSnapshot(), firstCrossingTriggered: false, completedLap: null, outsideVenueExceeded: false };
      }
    }

    this.totalFixIndex += 1;
    const proj = projectToFrame(this.frame, fix.lng, fix.lat);
    this.lastAccuracyM = fix.acc_m;
    this.gpsQuality = fix.acc_m <= GATE_ACCURACY_MAX_M ? "locked" : "weak";

    // Venue containment monitor
    const insideVenue = pointInBoundary(fix.lng, fix.lat, this.boundary);
    let outsideVenueExceeded = false;
    if (!insideVenue) {
      if (this.outsideSinceMonoMs === null) this.outsideSinceMonoMs = fix.t_mono_ms;
      if (fix.t_mono_ms - this.outsideSinceMonoMs >= OUTSIDE_VENUE_ABORT_MS) {
        outsideVenueExceeded = true;
      }
      this.warning = "outside_venue";
    } else {
      this.outsideSinceMonoMs = null;
      this.warning = fix.acc_m > LAP_ACCURACY_MAX_M ? "poor_accuracy" : null;
    }

    let firstCrossingTriggered = false;
    let completedLap: CompletedLapCandidate | null = null;

    if (this.prevFix !== null && this.prevProj !== null) {
      const dtMs = fix.t_mono_ms - this.prevFix.t_mono_ms;
      const dx = proj.x - this.prevProj.x;
      const dy = proj.y - this.prevProj.y;
      const segLen = Math.hypot(dx, dy);
      this.currentSpeedMps = dtMs > 0 ? segLen / (dtMs / 1000) : 0;

      if (dtMs > GPS_DROPOUT_MS) {
        this.warning = "gps_dropout";
      }

      if (this.state === "running") {
        this.currentLapFixes.push(fix);
      }

      // Start/Finish gate intersection & direction check
      const ix = segmentIntersect2D(
        this.prevProj.x,
        this.prevProj.y,
        proj.x,
        proj.y,
        this.frame.g1x,
        this.frame.g1y,
        this.frame.g2x,
        this.frame.g2y,
      );

      if (ix.hit && segLen >= 1.0) {
        const isVertexTouchDup =
          this.totalFixIndex === this.lastCrossFixIdx + 1 && this.lastCrossAlpha > 0.999999 && ix.alpha < 0.000001;
        if (!isVertexTouchDup) {
          const dot = dx * this.frame.dirX + dy * this.frame.dirY;
          if (dot > 0) {
            const tCross = this.prevFix.t_mono_ms + ix.alpha * dtMs;
            const cooldownOk = this.lastCrossMonoMs === null || tCross - this.lastCrossMonoMs >= this.minCooldownMs;
            if (cooldownOk) {
              this.lastCrossFixIdx = this.totalFixIndex;
              this.lastCrossAlpha = ix.alpha;
              this.lastCrossMonoMs = tCross;

              if (this.firstCrossingMonoMs === null) {
                // First forward crossing: start continuous session timer & open Lap 1!
                this.firstCrossingMonoMs = tCross;
                this.currentLapStartMonoMs = tCross;
                this.state = "running";
                this.currentLapFixes = [this.prevFix, fix];
                firstCrossingTriggered = true;
              } else if (this.currentLapStartMonoMs !== null) {
                // Subsequent forward crossing: emit completed lap packet & immediately open Lap k+1!
                this.completedLapCount += 1;
                const provisionalLapMs = Math.max(1, Math.round(tCross - this.currentLapStartMonoMs));
                this.lastLapMs = provisionalLapMs;
                this.bestLapMs = this.bestLapMs === null ? provisionalLapMs : Math.min(this.bestLapMs, provisionalLapMs);
                completedLap = {
                  lapIndex: this.completedLapCount,
                  idempotencyKey: this.makeUuid(),
                  provisionalLapMs,
                  startCrossMonoMs: this.currentLapStartMonoMs,
                  endCrossMonoMs: tCross,
                  fixes: capLapFixes(this.currentLapFixes),
                };
                // Continuous Start/Finish: new lap starts from this exact crossing pair
                this.currentLapStartMonoMs = tCross;
                this.currentLapFixes = [this.prevFix, fix];
              }
            }
          } else {
            this.warning = "reverse_crossing";
          }
        }
      }
    }

    this.prevFix = fix;
    this.prevProj = proj;

    return {
      snapshot: this.getSnapshot(),
      firstCrossingTriggered,
      completedLap,
      outsideVenueExceeded,
    };
  }
}
