import { haversineM } from "@/lib/geo/distance";
import type {
  LiveParticipantStatus,
  LiveParticipantView,
  RouteAlertKind,
  RouteMonitoringAlertEvent,
  SessionRosterMember,
} from "./types";

/**
 * Pure deterministic route monitoring engine for live group sessions.
 *
 * Design guarantees:
 *   - Operates strictly on ACTUAL raw GPS measurements (`live_location.lat/lng`), NEVER on interpolated marker positions.
 *   - Evaluates off-route deviation against planned route geometry with adaptive accuracy padding & persistence duration.
 *   - Evaluates lag/behind strictly via PROGRESS ALONG THE PLANNED ROUTE (never straight-line distance!).
 *   - Explicitly distinguishes intentional stops (`stopped`), weak GPS (`gps_weak`), temporary GPS loss (`stale`),
 *     disconnected riders (`disconnected`), and genuine moving deviations (`off_route` / `behind`).
 *   - Applies per-(participant, alertKind) cooldown deduplication to prevent organizer notification spam.
 */

export type RouteMonitoringConfig = {
  /** Base perpendicular distance (m) from planned route before off-route timer begins. */
  offRouteThresholdM: number;
  /** Cap for adaptive GPS-accuracy-adjusted off-route threshold (m). */
  offRouteMaxAdaptiveThresholdM: number;
  /** Sustained off-route duration (ms) required before flagging off_route / firing an alert. */
  offRoutePersistenceMs: number;
  /** Route-progress deficit (m) behind the group reference before lag timer begins. */
  behindLagThresholdM: number;
  /** Sustained lag duration (ms) required before flagging behind / firing an alert. */
  behindPersistenceMs: number;
  /** Speed (m/s) below which a rider may be intentionally stopped. */
  stationarySpeedThresholdMps: number;
  /** Movement radius (m) within which a rider is considered stationary. */
  stationaryMoveRadiusM: number;
  /** Minimum dwell time (ms) before classifying a rider as intentionally stopped. */
  stationaryPersistenceMs: number;
  /** Accuracy radius (m) above which GPS is treated as weak (suppressing false deviation alerts). */
  gpsWeakAccuracyM: number;
  /** Age of fix (ms) above which GPS is considered temporarily stale/lost. */
  gpsStaleTimeoutMs: number;
  /** Age of fix (ms) above which participant is considered disconnected. */
  disconnectedTimeoutMs: number;
  /** Cooldown (ms) per (participant, alertKind) between organizer alerts. */
  alertCooldownMs: number;
  /** Minimum planned route length (m) required before lag detection activates. */
  minRouteLengthForLagM: number;
};

export const DEFAULT_ROUTE_MONITORING_CONFIG: RouteMonitoringConfig = {
  offRouteThresholdM: 90,
  offRouteMaxAdaptiveThresholdM: 180,
  offRoutePersistenceMs: 12_000,
  behindLagThresholdM: 600,
  behindPersistenceMs: 20_000,
  stationarySpeedThresholdMps: 1.2,
  stationaryMoveRadiusM: 18,
  stationaryPersistenceMs: 15_000,
  gpsWeakAccuracyM: 60,
  gpsStaleTimeoutMs: 15_000,
  disconnectedTimeoutMs: 35_000,
  alertCooldownMs: 180_000,
  minRouteLengthForLagM: 400,
};

export type RouteProjection = {
  alongDistanceM: number;
  distanceToRouteM: number;
  totalRouteLengthM: number;
  progressRatio: number;
};

const DEG = Math.PI / 180;
const EARTH_R = 6371008.8;

/**
 * Projects a WGS84 point `[lng, lat]` onto a planned route polyline and returns
 * exact progress along the polyline (`alongDistanceM`) plus perpendicular distance (`distanceToRouteM`).
 */
export function projectPointOntoPolyline(
  point: [number, number],
  polyline: readonly [number, number][],
): RouteProjection | null {
  if (polyline.length < 2) return null;

  const refLatRad = point[1] * DEG;
  const cosLat = Math.max(0.05, Math.cos(refLatRad));
  const toXY = (c: [number, number]): [number, number] => [
    (c[0] - point[0]) * DEG * EARTH_R * cosLat,
    (c[1] - point[1]) * DEG * EARTH_R,
  ];

  let totalLengthM = 0;
  let bestDistM = Number.POSITIVE_INFINITY;
  let bestAlongM = 0;

  for (let i = 0; i < polyline.length - 1; i += 1) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const segLenM = haversineM(a, b);
    if (segLenM <= 0) continue;

    const [ax, ay] = toXY(a);
    const [bx, by] = toXY(b);
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / lenSq)) : 0;
    const projX = ax + dx * t;
    const projY = ay + dy * t;
    const distM = Math.hypot(projX, projY);

    if (distM < bestDistM) {
      bestDistM = distM;
      bestAlongM = totalLengthM + segLenM * t;
    }
    totalLengthM += segLenM;
  }

  if (totalLengthM <= 0 || !Number.isFinite(bestDistM)) return null;

  return {
    alongDistanceM: Math.round(bestAlongM * 10) / 10,
    distanceToRouteM: Math.round(bestDistM * 10) / 10,
    totalRouteLengthM: Math.round(totalLengthM * 10) / 10,
    progressRatio: Math.max(0, Math.min(1, bestAlongM / totalLengthM)),
  };
}

export function polylineTotalLengthM(polyline: readonly [number, number][]): number {
  let total = 0;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    total += haversineM(polyline[i], polyline[i + 1]);
  }
  return total;
}

type ParticipantTrackState = {
  offRouteSinceMs: number | null;
  behindSinceMs: number | null;
  stationarySinceMs: number | null;
  stationaryAnchor: [number, number] | null;
};

export type MonitoringEvaluationResult = {
  views: LiveParticipantView[];
  alerts: RouteMonitoringAlertEvent[];
  groupReferenceProgressM: number | null;
  plannedRouteLengthM: number | null;
};

export class RouteMonitorEngine {
  private readonly cfg: RouteMonitoringConfig;
  private readonly trackState = new Map<string, ParticipantTrackState>();
  private readonly alertCooldowns = new Map<string, number>();

  constructor(config: Partial<RouteMonitoringConfig> = {}) {
    this.cfg = { ...DEFAULT_ROUTE_MONITORING_CONFIG, ...config };
  }

  reset(): void {
    this.trackState.clear();
    this.alertCooldowns.clear();
  }

  /**
   * Evaluates all roster members at wall-clock timestamp `nowMs`.
   * Returns enriched participant views and newly triggered organizer alerts (strictly deduplicated).
   */
  evaluate(
    members: readonly SessionRosterMember[],
    plannedRouteCoords: readonly [number, number][] | null,
    nowMs: number,
    photoUrlByPath: ReadonlyMap<string, string> = new Map(),
  ): MonitoringEvaluationResult {
    const routeLenM =
      plannedRouteCoords && plannedRouteCoords.length >= 2 ? polylineTotalLengthM(plannedRouteCoords) : null;

    // Step 1: Resolve fresh/stale/weak/stationary status and raw route projection per member
    type Intermediate = {
      member: SessionRosterMember;
      fixAgeMs: number | null;
      disconnected: boolean;
      stale: boolean;
      gpsWeak: boolean;
      isStationary: boolean;
      routeProgressM: number | null;
      routeProgressRatio: number | null;
      offRouteDistanceM: number | null;
      rawOffRoute: boolean;
    };

    const activeUserIds = new Set<string>();
    const intermediates: Intermediate[] = members.map((member) => {
      activeUserIds.add(member.user_id);
      const loc = member.is_sharing ? member.live_location : null;
      if (!loc) {
        this.trackState.delete(member.user_id);
        return {
          member,
          fixAgeMs: null,
          disconnected: false,
          stale: false,
          gpsWeak: false,
          isStationary: false,
          routeProgressM: null,
          routeProgressRatio: null,
          offRouteDistanceM: null,
          rawOffRoute: false,
        };
      }

      const state = this.getOrCreateState(member.user_id);
      const fixTsMs = Date.parse(loc.fix_recorded_at);
      const fixAgeMs = Number.isFinite(fixTsMs) ? Math.max(0, nowMs - fixTsMs) : this.cfg.disconnectedTimeoutMs + 1;
      const disconnected = fixAgeMs > this.cfg.disconnectedTimeoutMs;
      const stale = !disconnected && fixAgeMs > this.cfg.gpsStaleTimeoutMs;
      const gpsWeak = !disconnected && !stale && loc.accuracy_m > this.cfg.gpsWeakAccuracyM;

      // Stationary / intentional stop classification (must NOT trigger off-route or behind false positives)
      let isStationary = loc.is_stationary;
      if (!disconnected && !stale && !gpsWeak) {
        const pt: [number, number] = [loc.lng, loc.lat];
        const lowSpeed = loc.speed_mps !== null && loc.speed_mps <= this.cfg.stationarySpeedThresholdMps;
        if (!state.stationaryAnchor) {
          state.stationaryAnchor = pt;
          state.stationarySinceMs = lowSpeed ? nowMs : null;
        } else {
          const movedM = haversineM(state.stationaryAnchor, pt);
          if (movedM <= this.cfg.stationaryMoveRadiusM && (lowSpeed || loc.speed_mps === null)) {
            if (state.stationarySinceMs === null) {
              state.stationarySinceMs = nowMs;
            }
            if (nowMs - state.stationarySinceMs >= this.cfg.stationaryPersistenceMs) {
              isStationary = true;
            }
          } else {
            state.stationaryAnchor = pt;
            state.stationarySinceMs = lowSpeed ? nowMs : null;
            isStationary = false;
          }
        }
      } else {
        // Temporary GPS loss or poor accuracy is NOT an intentional stop
        state.stationarySinceMs = null;
      }

      // Compute planned-route progress strictly from actual raw GPS coordinates
      let routeProgressM: number | null = loc.route_progress_m;
      let offRouteDistanceM: number | null = loc.off_route_distance_m;
      let routeProgressRatio: number | null = null;

      if (plannedRouteCoords && plannedRouteCoords.length >= 2) {
        const proj = projectPointOntoPolyline([loc.lng, loc.lat], plannedRouteCoords);
        if (proj) {
          if (routeProgressM === null) routeProgressM = proj.alongDistanceM;
          if (offRouteDistanceM === null) offRouteDistanceM = proj.distanceToRouteM;
          routeProgressRatio =
            proj.totalRouteLengthM > 0 ? Math.max(0, Math.min(1, routeProgressM / proj.totalRouteLengthM)) : null;
        }
      } else if (routeProgressM !== null && routeLenM && routeLenM > 0) {
        routeProgressRatio = Math.max(0, Math.min(1, routeProgressM / routeLenM));
      }

      const adaptiveThresholdM = Math.min(
        this.cfg.offRouteMaxAdaptiveThresholdM,
        Math.max(this.cfg.offRouteThresholdM, loc.accuracy_m * 1.5),
      );
      const rawOffRoute =
        offRouteDistanceM !== null &&
        offRouteDistanceM > adaptiveThresholdM &&
        !disconnected &&
        !stale &&
        !gpsWeak &&
        !isStationary;

      return {
        member,
        fixAgeMs,
        disconnected,
        stale,
        gpsWeak,
        isStationary,
        routeProgressM,
        routeProgressRatio,
        offRouteDistanceM,
        rawOffRoute,
      };
    });

    // Prune departed members
    for (const uid of this.trackState.keys()) {
      if (!activeUserIds.has(uid)) {
        this.trackState.delete(uid);
      }
    }

    // Step 2: Compute group reference progress ALONG THE PLANNED ROUTE from active, fresh, on-route members
    const referenceCandidates = intermediates
      .filter(
        (item) =>
          item.routeProgressM !== null &&
          !item.disconnected &&
          !item.stale &&
          !item.gpsWeak &&
          !item.rawOffRoute,
      )
      .map((item) => item.routeProgressM as number)
      .sort((a, b) => a - b);

    const routeLongEnoughForLag = routeLenM === null || routeLenM >= this.cfg.minRouteLengthForLagM;
    let groupReferenceProgressM: number | null = null;
    if (routeLongEnoughForLag && referenceCandidates.length >= 2) {
      // Upper-quartile (75th percentile) reference prevents one outlier sprinter from false-flagging the whole pack
      // while accurately representing the main moving pack / lead riders.
      const idx = Math.min(referenceCandidates.length - 1, Math.floor((referenceCandidates.length - 1) * 0.75));
      groupReferenceProgressM = referenceCandidates[idx];
    }

    // Step 3: Evaluate sustained off-route / behind persistence & emit deduplicated organizer alerts
    const alerts: RouteMonitoringAlertEvent[] = [];
    const views: LiveParticipantView[] = intermediates.map((item) => {
      const { member } = item;
      const loc = member.is_sharing ? member.live_location : null;
      const displayName = member.alias ?? member.username;
      const photoPath = member.vehicle_snapshot?.cover_photo_path ?? null;
      const vehiclePhotoUrl = photoPath ? (photoUrlByPath.get(photoPath) ?? null) : null;

      if (!loc) {
        return {
          userId: member.user_id,
          participantId: member.participant_id ?? null,
          role: member.role,
          username: member.username,
          displayName,
          isMe: member.is_me,
          arrivalVerified: Boolean(member.arrival_verified),
          joinedAt: member.joined_at ?? null,
          vehicleSnapshot: member.vehicle_snapshot,
          vehiclePhotoUrl,
          isSharing: false,
          liveLocation: null,
          status: "not_sharing",
          fixAgeMs: null,
          routeProgressM: null,
          routeProgressRatio: null,
          offRouteDistanceM: null,
          lagBehindM: null,
          headingDeg: null,
          speedKmh: null,
        };
      }

      const state = this.getOrCreateState(member.user_id);

      // Off-route persistence tracking (paused/reset on stops, stale GPS, or weak GPS)
      let confirmedOffRoute = false;
      if (item.rawOffRoute) {
        if (state.offRouteSinceMs === null) {
          state.offRouteSinceMs = nowMs;
        }
        if (nowMs - state.offRouteSinceMs >= this.cfg.offRoutePersistenceMs) {
          confirmedOffRoute = true;
        }
      } else {
        state.offRouteSinceMs = null;
      }

      // Progress-along-route lag tracking (NEVER straight-line distance!)
      const lagBehindM =
        groupReferenceProgressM !== null && item.routeProgressM !== null
          ? Math.max(0, Math.round(groupReferenceProgressM - item.routeProgressM))
          : null;

      const rawBehind =
        lagBehindM !== null &&
        lagBehindM >= this.cfg.behindLagThresholdM &&
        !confirmedOffRoute &&
        !item.disconnected &&
        !item.stale &&
        !item.gpsWeak &&
        !item.isStationary;

      let confirmedBehind = false;
      if (rawBehind) {
        if (state.behindSinceMs === null) {
          state.behindSinceMs = nowMs;
        }
        if (nowMs - state.behindSinceMs >= this.cfg.behindPersistenceMs) {
          confirmedBehind = true;
        }
      } else {
        state.behindSinceMs = null;
      }

      // Determine clear single status badge priority
      let status: LiveParticipantStatus = "sharing";
      if (item.disconnected) {
        status = "disconnected";
      } else if (item.stale) {
        status = "stale";
      } else if (item.gpsWeak) {
        status = "gps_weak";
      } else if (item.isStationary) {
        status = "stopped";
      } else if (confirmedOffRoute) {
        status = "off_route";
      } else if (confirmedBehind) {
        status = "behind";
      }

      // Emit organizer alert only for active participants (not self-organizer) with cooldown deduplication
      if (member.role === "participant") {
        if (confirmedOffRoute && item.offRouteDistanceM !== null) {
          this.maybeEmitAlert(
            alerts,
            member.user_id,
            displayName,
            "off_route",
            Math.max(1, Math.round(item.offRouteDistanceM)),
            nowMs,
          );
        } else if (confirmedBehind && lagBehindM !== null) {
          this.maybeEmitAlert(
            alerts,
            member.user_id,
            displayName,
            "behind",
            Math.max(1, Math.round(lagBehindM)),
            nowMs,
          );
        }
      }

      return {
        userId: member.user_id,
        participantId: member.participant_id ?? null,
        role: member.role,
        username: member.username,
        displayName,
        isMe: member.is_me,
        arrivalVerified: Boolean(member.arrival_verified),
        joinedAt: member.joined_at ?? null,
        vehicleSnapshot: member.vehicle_snapshot,
        vehiclePhotoUrl,
        isSharing: true,
        liveLocation: loc,
        status,
        fixAgeMs: item.fixAgeMs,
        routeProgressM: item.routeProgressM,
        routeProgressRatio: item.routeProgressRatio,
        offRouteDistanceM: item.offRouteDistanceM,
        lagBehindM,
        headingDeg: loc.heading_deg,
        speedKmh: loc.speed_mps !== null ? Math.round(loc.speed_mps * 3.6) : null,
      };
    });

    return {
      views,
      alerts,
      groupReferenceProgressM,
      plannedRouteLengthM: routeLenM,
    };
  }

  private getOrCreateState(userId: string): ParticipantTrackState {
    let st = this.trackState.get(userId);
    if (!st) {
      st = {
        offRouteSinceMs: null,
        behindSinceMs: null,
        stationarySinceMs: null,
        stationaryAnchor: null,
      };
      this.trackState.set(userId, st);
    }
    return st;
  }

  private maybeEmitAlert(
    out: RouteMonitoringAlertEvent[],
    userId: string,
    participantName: string,
    kind: RouteAlertKind,
    distanceM: number,
    nowMs: number,
  ): void {
    const key = `${userId}:${kind}`;
    const lastSent = this.alertCooldowns.get(key);
    if (lastSent !== undefined && nowMs - lastSent < this.cfg.alertCooldownMs) {
      return;
    }
    this.alertCooldowns.set(key, nowMs);
    out.push({
      participantUserId: userId,
      participantName,
      kind,
      distanceM,
      detectedAtMs: nowMs,
    });
  }
}
