"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LivePosition } from "@/features/navigation/types";
import { createBrowserLiveSessionClient, type LiveSessionClient } from "./client";
import { RouteMonitorEngine, type RouteMonitoringConfig } from "./monitoring";
import type {
  LiveLocationSnapshot,
  LiveParticipantView,
  RealtimeLiveLocationRow,
  RouteMonitoringAlertEvent,
  SessionRosterMember,
  SessionRosterPayload,
} from "./types";

const PUBLISH_MIN_INTERVAL_MS = 1200;
const ROSTER_REFRESH_MS = 20_000;
const STALE_EVAL_TICK_MS = 4_000;

export type UseLiveSessionOptions = {
  sessionId: string | null;
  enabled: boolean;
  /** Latest ACTUAL raw GPS fix (NEVER an interpolated map marker position). */
  rawPosition?: LivePosition | null;
  /** Optional planned route polyline `[lng, lat][]` for route monitoring. */
  plannedRouteCoords?: readonly [number, number][] | null;
  /** Optional override client for testing. */
  client?: LiveSessionClient;
  /** Optional custom monitoring thresholds. */
  monitoringConfig?: Partial<RouteMonitoringConfig>;
};

export type UseLiveSessionResult = {
  loading: boolean;
  failed: boolean;
  unauthorized: boolean;
  realtimeConnected: boolean;
  isOrganizer: boolean;
  sessionStatus: string | null;
  sharingEnabled: boolean;
  sharingPending: boolean;
  sharingError: string | null;
  setSharingEnabled: (next: boolean) => Promise<void>;
  members: LiveParticipantView[];
  sharingMembers: LiveParticipantView[];
  recentAlerts: RouteMonitoringAlertEvent[];
  dismissAlert: (index: number) => void;
  refreshRoster: () => Promise<void>;
};

function rowToLocation(row: RealtimeLiveLocationRow): LiveLocationSnapshot {
  return {
    lat: row.lat,
    lng: row.lng,
    accuracy_m: row.accuracy_m,
    heading_deg: row.heading_deg,
    speed_mps: row.speed_mps,
    route_progress_m: row.route_progress_m,
    off_route_distance_m: row.off_route_distance_m,
    is_off_route: row.is_off_route,
    is_behind: row.is_behind,
    is_stationary: row.is_stationary,
    fix_recorded_at: row.fix_recorded_at,
    updated_at: row.updated_at,
  };
}

/**
 * Manages live session roster, Supabase Realtime location broadcasts, explicit opt-in location publishing,
 * Garage vehicle photo signing, and deterministic route monitoring (off-route & progress-along-route lag).
 *
 * Strict privacy & engineering guarantees:
 *   - Location sharing defaults to OFF and only publishes after explicit user opt-in (`setSharingEnabled(true)`).
 *   - Publishes strictly ACTUAL validated GPS fixes (`rawPosition`), NEVER interpolated coordinates.
 *   - Stops publishing and calls `stop_live_location` when toggled off, on unmount, or when session expires.
 */
export function useLiveSession({
  sessionId,
  enabled,
  rawPosition = null,
  plannedRouteCoords = null,
  client: injectedClient,
  monitoringConfig,
}: UseLiveSessionOptions): UseLiveSessionResult {
  const client = useMemo<LiveSessionClient | null>(() => {
    if (injectedClient) return injectedClient;
    if (!enabled || !sessionId) return null;
    try {
      return createBrowserLiveSessionClient();
    } catch {
      return null;
    }
  }, [injectedClient, enabled, sessionId]);

  const isActive = Boolean(sessionId && enabled && client);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [roster, setRoster] = useState<SessionRosterPayload | null>(null);
  const [views, setViews] = useState<LiveParticipantView[]>([]);

  const [sharingEnabled, setSharingEnabledState] = useState(false);
  const [sharingPending, setSharingPending] = useState(false);
  const [sharingError, setSharingError] = useState<string | null>(null);
  const [recentAlerts, setRecentAlerts] = useState<RouteMonitoringAlertEvent[]>([]);

  const sharingEnabledRef = useRef(false);
  const lastPublishAtRef = useRef(0);
  const lastFixMonoPublishedRef = useRef<number | null>(null);
  const signedPathsRef = useRef<Set<string>>(new Set());
  const monitorRef = useRef<RouteMonitorEngine | null>(null);
  const monitoringConfigRef = useRef(monitoringConfig);
  const rosterRef = useRef<SessionRosterPayload | null>(null);
  const liveOverridesRef = useRef<Map<string, LiveLocationSnapshot | null>>(new Map());
  const photoUrlsRef = useRef<Map<string, string>>(new Map());
  const plannedRouteRef = useRef(plannedRouteCoords);

  useEffect(() => {
    sharingEnabledRef.current = sharingEnabled;
    monitoringConfigRef.current = monitoringConfig;
    plannedRouteRef.current = plannedRouteCoords;
  });

  const evaluateNow = useCallback(() => {
    const currentRoster = rosterRef.current;
    if (!currentRoster || !sessionId || !client) {
      setViews([]);
      return;
    }
    if (!monitorRef.current) {
      monitorRef.current = new RouteMonitorEngine(monitoringConfigRef.current);
    }

    const list: SessionRosterMember[] = [];
    if (currentRoster.organizer) list.push(currentRoster.organizer);
    for (const p of currentRoster.participants) list.push(p);

    const overrides = liveOverridesRef.current;
    const merged: SessionRosterMember[] = list.map((member) => {
      if (!overrides.has(member.user_id)) return member;
      const override = overrides.get(member.user_id);
      if (override === null || override === undefined) {
        return { ...member, is_sharing: false, live_location: null };
      }
      const baseTs = member.live_location ? Date.parse(member.live_location.updated_at) : 0;
      const overTs = Date.parse(override.updated_at);
      if (Number.isFinite(baseTs) && Number.isFinite(overTs) && baseTs > overTs) {
        return member;
      }
      return { ...member, is_sharing: true, live_location: override };
    });

    const result = monitorRef.current.evaluate(
      merged,
      plannedRouteRef.current,
      Date.now(),
      photoUrlsRef.current,
    );
    setViews(result.views);

    if (
      currentRoster.status === "in_progress" &&
      currentRoster.is_organizer &&
      result.alerts.length > 0
    ) {
      setRecentAlerts((prev) => [...result.alerts, ...prev].slice(0, 6));
      for (const alert of result.alerts) {
        void client.reportRouteAlert({
          sessionId,
          participantUserId: alert.participantUserId,
          alertKind: alert.kind,
          distanceM: alert.distanceM,
          cooldownSeconds: 180,
        });
      }
    }
  }, [sessionId, client]);

  const signMissingPhotos = useCallback(
    async (payload: SessionRosterPayload) => {
      if (!client) return;
      const paths: string[] = [];
      for (const p of payload.participants) {
        const path = p.vehicle_snapshot?.cover_photo_path;
        if (path && !signedPathsRef.current.has(path)) {
          paths.push(path);
        }
      }
      if (paths.length === 0) return;
      for (const p of paths) signedPathsRef.current.add(p);
      const signed = await client.signVehiclePhotos(paths);
      if (signed.size === 0) return;
      const next = new Map(photoUrlsRef.current);
      for (const [k, v] of signed) next.set(k, v);
      photoUrlsRef.current = next;
      evaluateNow();
    },
    [client, evaluateNow],
  );

  const applyRosterResult = useCallback(
    (res: { roster: SessionRosterPayload | null; failed: boolean }) => {
      setLoading(false);
      if (res.failed) {
        setFailed(true);
        return;
      }
      setFailed(false);
      if (!res.roster) {
        setUnauthorized(true);
        rosterRef.current = null;
        setRoster(null);
        setViews([]);
        if (sharingEnabledRef.current) {
          setSharingEnabledState(false);
          sharingEnabledRef.current = false;
        }
        return;
      }
      setUnauthorized(false);
      rosterRef.current = res.roster;
      setRoster(res.roster);
      evaluateNow();
      void signMissingPhotos(res.roster);
    },
    [evaluateNow, signMissingPhotos],
  );

  const refreshRoster = useCallback(async () => {
    if (!sessionId || !enabled || !client) return;
    setLoading(true);
    const res = await client.getSessionRoster(sessionId);
    applyRosterResult(res);
  }, [sessionId, enabled, client, applyRosterResult]);

  // Initial load, periodic roster sync (catches new joins/removals/vehicle switches), and Realtime subscription
  useEffect(() => {
    if (!sessionId || !enabled || !client) {
      rosterRef.current = null;
      liveOverridesRef.current = new Map();
      monitorRef.current?.reset();
      return;
    }

    let active = true;
    liveOverridesRef.current = new Map();
    monitorRef.current?.reset();
    void client.getSessionRoster(sessionId).then((res) => {
      if (active) applyRosterResult(res);
    });

    const unsubscribe = client.subscribeLiveLocations(sessionId, {
      onUpsert(row) {
        if (!active) return;
        const next = new Map(liveOverridesRef.current);
        next.set(row.user_id, rowToLocation(row));
        liveOverridesRef.current = next;
        evaluateNow();
      },
      onDelete(userId) {
        if (!active) return;
        const next = new Map(liveOverridesRef.current);
        next.set(userId, null);
        liveOverridesRef.current = next;
        evaluateNow();
      },
      onStatusChange(connected) {
        if (active) setRealtimeConnected(connected);
      },
    });

    const rosterTimer = setInterval(() => {
      if (!active) return;
      void client.getSessionRoster(sessionId).then((res) => {
        if (active) applyRosterResult(res);
      });
    }, ROSTER_REFRESH_MS);

    const staleTimer = setInterval(() => {
      if (active) evaluateNow();
    }, STALE_EVAL_TICK_MS);

    return () => {
      active = false;
      clearInterval(rosterTimer);
      clearInterval(staleTimer);
      unsubscribe();
      if (sharingEnabledRef.current) {
        sharingEnabledRef.current = false;
        void client.stopLiveLocation(sessionId);
      }
    };
  }, [sessionId, enabled, client, applyRosterResult, evaluateNow]);

  // Re-evaluate route projection whenever planned route changes
  useEffect(() => {
    if (!isActive) return;
    const timer = setTimeout(() => {
      evaluateNow();
    }, 0);
    return () => clearTimeout(timer);
  }, [isActive, plannedRouteCoords, evaluateNow]);

  // Publish caller's own ACTUAL raw GPS fix when opt-in sharing is enabled (never interpolated coords!)
  useEffect(() => {
    if (!sessionId || !enabled || !client || !sharingEnabled || !rawPosition) return;
    if (rawPosition.accuracyM > 500) return;
    if (lastFixMonoPublishedRef.current === rawPosition.monoMs) return;

    const nowMs = Date.now();
    if (nowMs - lastPublishAtRef.current < PUBLISH_MIN_INTERVAL_MS) return;

    // Never publish stale fixes older than 20s
    if (nowMs - rawPosition.timestampMs > 20_000) return;

    lastPublishAtRef.current = nowMs;
    lastFixMonoPublishedRef.current = rawPosition.monoMs;

    const myView = views.find((v) => v.isMe);
    const isStationary =
      rawPosition.speedMps !== null ? rawPosition.speedMps <= 1.0 : myView?.status === "stopped";

    void client
      .upsertLiveLocation({
        sessionId,
        lat: rawPosition.lat,
        lng: rawPosition.lng,
        accuracyM: rawPosition.accuracyM,
        headingDeg: rawPosition.headingDeg,
        speedMps: rawPosition.speedMps,
        fixRecordedAtIso: new Date(rawPosition.timestampMs).toISOString(),
        isOffRoute: myView?.status === "off_route",
        isBehind: myView?.status === "behind",
        isStationary,
      })
      .then((res) => {
        if (res.unauthorized) {
          setSharingEnabledState(false);
          sharingEnabledRef.current = false;
          setSharingError("liveSession.err.unauthorized");
        } else if (!res.ok) {
          setSharingError("liveSession.err.publishFailed");
        } else {
          setSharingError(null);
        }
      });
  }, [sessionId, enabled, client, sharingEnabled, rawPosition, views]);

  const setSharingEnabled = useCallback(
    async (next: boolean) => {
      if (!sessionId || !client) return;
      setSharingPending(true);
      setSharingError(null);
      if (!next) {
        setSharingEnabledState(false);
        sharingEnabledRef.current = false;
        lastFixMonoPublishedRef.current = null;
        await client.stopLiveLocation(sessionId);
        setSharingPending(false);
        return;
      }

      setSharingEnabledState(true);
      sharingEnabledRef.current = true;
      lastPublishAtRef.current = 0;
      lastFixMonoPublishedRef.current = null;
      setSharingPending(false);
    },
    [sessionId, client],
  );

  const dismissAlert = useCallback((index: number) => {
    setRecentAlerts((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  const activeViews = useMemo(() => (isActive ? views : []), [isActive, views]);
  const sharingMembers = useMemo(
    () => activeViews.filter((m) => m.isSharing && m.liveLocation !== null),
    [activeViews],
  );

  return {
    loading: isActive && loading,
    failed: isActive && failed,
    unauthorized: isActive && unauthorized,
    realtimeConnected: isActive && realtimeConnected,
    isOrganizer: isActive && Boolean(roster?.is_organizer),
    sessionStatus: isActive ? (roster?.status ?? null) : null,
    sharingEnabled: isActive && sharingEnabled,
    sharingPending: isActive && sharingPending,
    sharingError: isActive ? sharingError : null,
    setSharingEnabled,
    members: activeViews,
    sharingMembers,
    recentAlerts: isActive ? recentAlerts : [],
    dismissAlert,
    refreshRoster,
  };
}
