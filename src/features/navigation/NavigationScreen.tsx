"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Car,
  CheckCircle2,
  Compass,
  Flag,
  Gauge,
  History,
  List,
  LocateFixed,
  Loader2,
  MapPin,
  Navigation as NavIcon,
  Radio,
  RefreshCw,
  Satellite,
  Search,
  Square,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useAppShellState } from "@/components/AppShellState";
import { useSwipeDownDismiss } from "@/components/BottomSheet";
import { cn } from "@/lib/cn";
import { hasEnded } from "@/features/directions/access";
import type { LiveSessionClient } from "@/features/live-session/client";
import { ParticipantDetailCard, SessionRosterList } from "@/features/live-session/SessionRosterPanel";
import type { LiveParticipantView } from "@/features/live-session/types";
import { useLiveSession } from "@/features/live-session/useLiveSession";
import type { PlaceSearchFetcher } from "@/features/search/client";
import type { PlaceSearchErrorCode } from "@/features/search/types";
import { usePlaceSearch } from "@/features/search/usePlaceSearch";
import { saveDriveRecording } from "@/features/telemetry/client";
import { DriveSummaryModal } from "@/features/telemetry/DriveSummaryModal";
import { DriveTelemetryEngine } from "@/features/telemetry/engine";
import {
  detectImuSupport,
  requestImuPermission,
  startImuCollector,
  type ImuCollectorHandle,
} from "@/features/telemetry/sensors";
import {
  formatDriveDistance,
  type DriveStatus,
  type DriveTelemetrySummary,
  type ImuPermissionState,
} from "@/features/telemetry/types";
import type { MapProviderConfig } from "@/lib/map/provider";
import type { MapStatus } from "@/features/map/discovery/mapStatus";
import { createNavigationApiClient, type NavigationApiClient } from "./client";
import { cardinalDirection, NavigationTracker } from "./geo";
import {
  NAV_GPS_STALE_TIMEOUT_MS,
  requestNavigationWakeLock,
  startNavigationGps,
  type NavigationWakeLockHandle,
} from "./gps";
import {
  formatEtaClock,
  formatNavDistance,
  formatNavDuration,
  formatSpeedKmh,
  formatStepInstruction,
} from "./instructions";
import { ManeuverIcon } from "./ManeuverIcon";
import type { CameraMode } from "./NavigationMapCanvas";
import type {
  GpsSignalState,
  LivePosition,
  NavigationDestination,
  NavigationErrorCode,
  NavigationPhase,
  NavigationProgress,
  NavigationRoute,
  SessionNavigationError,
  SessionNavigationTarget,
  VehicleMode,
} from "./types";

const NavigationMapCanvas = dynamic(
  () => import("./NavigationMapCanvas").then((m) => m.NavigationMapCanvas),
  { ssr: false },
);

const TACTICAL_GRID_STYLE = {
  backgroundImage:
    "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)",
  backgroundSize: "48px 48px",
};

type Props = {
  provider: MapProviderConfig | null;
  initialSessionTarget?: SessionNavigationTarget | null;
  initialSessionError?: SessionNavigationError | null;
  apiClient?: NavigationApiClient;
  gpsStarter?: typeof startNavigationGps;
  wakeLockRequester?: typeof requestNavigationWakeLock;
  liveSessionClient?: LiveSessionClient;
  driveSaver?: typeof saveDriveRecording;
};

const MAX_CONSECUTIVE_AUTO_REROUTE_FAILURES = 4;
const PERMANENT_REROUTE_ERRORS = new Set<NavigationErrorCode>([
  "no_route_found",
  "routing_not_configured",
  "motorcycle_profile_unsupported",
]);

function errorKeyForCode(code: NavigationErrorCode): string {
  switch (code) {
    case "routing_not_configured":
      return "err.routingNotConfigured";
    case "geocoder_not_configured":
      return "err.geocoderNotConfigured";
    case "motorcycle_profile_unsupported":
      return "err.motorcycleUnsupported";
    case "no_route_found":
      return "err.noRouteFound";
    case "rate_limited":
      return "err.rateLimited";
    case "network_error":
      return "err.network";
    case "invalid_request":
      return "err.invalidRequest";
    case "provider_unavailable":
    default:
      return "err.providerUnavailable";
  }
}

export function NavigationScreen({
  provider,
  initialSessionTarget = null,
  initialSessionError = null,
  apiClient,
  gpsStarter = startNavigationGps,
  wakeLockRequester = requestNavigationWakeLock,
  liveSessionClient,
  driveSaver = saveDriveRecording,
}: Props) {
  const t = useTranslations("navigation");
  const tMap = useTranslations("map");
  const tLive = useTranslations("liveSession");
  const tTel = useTranslations("telemetry");
  const searchInputId = useId();
  const searchListboxId = `${searchInputId}-listbox`;
  const shellStore = useAppShellState();
  const client = useMemo(() => apiClient ?? createNavigationApiClient(), [apiClient]);

  // Consume optional public searched place handed off in memory from /map ("Navigasi ke sini") — never via URL coords.
  const [initialHandedOffPlace] = useState<NavigationDestination | null>(() =>
    initialSessionTarget || initialSessionError ? null : shellStore.consumePendingNavPlace(),
  );

  // When launched from a session (?session=<uuid>), never automatically activate GPS or start navigation.
  const hasInitialSessionContext = Boolean(initialSessionTarget || initialSessionError);
  const initialVehicleMode: VehicleMode = initialSessionTarget?.defaultVehicleMode ?? "motorcycle";
  const initialAvoidTolls = initialVehicleMode !== "car";
  const initialDest = initialSessionTarget?.destination ?? initialHandedOffPlace ?? null;

  // Preloaded session destination context (server-authorized, never placed in URL)
  const [activeSessionTarget, setActiveSessionTarget] = useState<SessionNavigationTarget | null>(
    initialSessionTarget,
  );
  const [sessionError, setSessionError] = useState<SessionNavigationError | null>(initialSessionError);

  // Core navigation state
  const [phase, setPhase] = useState<NavigationPhase>(initialDest ? "preview" : "idle");
  const [vehicleMode, setVehicleMode] = useState<VehicleMode>(initialVehicleMode);
  const [avoidTolls, setAvoidTolls] = useState(initialAvoidTolls);
  const [destination, setDestination] = useState<NavigationDestination | null>(initialDest);
  const [route, setRoute] = useState<NavigationRoute | null>(null);
  const [progress, setProgress] = useState<NavigationProgress | null>(null);

  // Live GPS state (explicitly gated off on mount when launched with a session context)
  const [gpsEnabled, setGpsEnabled] = useState<boolean>(!hasInitialSessionContext);
  const [gpsState, setGpsState] = useState<GpsSignalState>(hasInitialSessionContext ? "idle" : "acquiring");
  const [position, setPosition] = useState<LivePosition | null>(null);
  const [gpsAttempt, setGpsAttempt] = useState(0);

  // Live Session Tracking (opt-in real-time location sharing, Garage vehicle markers & route monitoring)
  const liveSession = useLiveSession({
    sessionId: activeSessionTarget?.sessionId ?? null,
    enabled: Boolean(activeSessionTarget),
    rawPosition: position,
    plannedRouteCoords: activeSessionTarget?.plannedRouteCoords ?? route?.coordinates ?? null,
    client: liveSessionClient,
  });
  const [rosterDrawerOpen, setRosterDrawerOpen] = useState(false);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string | null>(null);
  const [focusPoint, setFocusPoint] = useState<{ lng: number; lat: number; seq: number } | null>(null);

  // Drive Telemetry state (strictly separate from Phase 8 RACE timing; consumes ONLY raw validated GPS + optional IMU)
  const [telemetryOptIn, setTelemetryOptIn] = useState(true);
  const [telemetryRecording, setTelemetryRecording] = useState(false);
  const [telemetryDistanceM, setTelemetryDistanceM] = useState(0);
  const [imuState, setImuState] = useState<ImuPermissionState>(() =>
    detectImuSupport() ? "idle" : "unsupported",
  );
  const [driveSummary, setDriveSummary] = useState<DriveTelemetrySummary | null>(null);
  const [driveSaving, setDriveSaving] = useState(false);
  const [savedDriveId, setSavedDriveId] = useState<string | null>(null);
  const [driveSaveError, setDriveSaveError] = useState<string | null>(null);
  const telemetryEngineRef = useRef<DriveTelemetryEngine>(new DriveTelemetryEngine());
  const telemetryRecordingRef = useRef(false);
  const imuCollectorRef = useRef<ImuCollectorHandle | null>(null);

  // Shared global place search hook backed by NavigationApiClient (MapTiler primary -> Photon fallback)
  const navSearchFetcher = useMemo<PlaceSearchFetcher>(
    () => async (req, signal) => {
      const res = await client.searchDestinations(req, signal);
      if (!res.ok) {
        const code: PlaceSearchErrorCode =
          res.code === "geocoder_not_configured" ||
          res.code === "rate_limited" ||
          res.code === "network_error" ||
          res.code === "invalid_request"
            ? res.code
            : "provider_unavailable";
        return { ok: false, code };
      }
      const first = res.data[0];
      return {
        ok: true,
        data: {
          results: res.data,
          provider: first?.source,
          attribution: first?.attribution,
        },
      };
    },
    [client],
  );
  const navProximity = useMemo(
    () => (position ? { lat: position.lat, lng: position.lng } : null),
    [position],
  );
  const search = usePlaceSearch({
    proximity: navProximity,
    limit: 6,
    debounceMs: 300,
    enabled: phase === "idle",
    fetcher: navSearchFetcher,
  });

  // Route, reroute, connectivity & lifecycle status
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<NavigationErrorCode | null>(null);
  const [rerouteError, setRerouteError] = useState<NavigationErrorCode | null>(null);
  const [reroutePaused, setReroutePaused] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [resumedFromBgNotice, setResumedFromBgNotice] = useState(false);

  // Map & cockpit UI controls
  const [mapStatus, setMapStatus] = useState<MapStatus>(provider ? "loading" : "ready");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>("heading_up");
  const [following, setFollowing] = useState(true);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [stepsDrawerOpen, setStepsDrawerOpen] = useState(false);
  const [wakeLockState, setWakeLockState] = useState<"idle" | "active" | "unsupported" | "inactive">("idle");

  // Mutable refs for asynchronous GPS & network callbacks
  const trackerRef = useRef<NavigationTracker | null>(null);
  const phaseRef = useRef<NavigationPhase>(initialDest ? "preview" : "idle");
  const destinationRef = useRef<NavigationDestination | null>(initialDest);
  const routeRef = useRef<NavigationRoute | null>(null);
  const positionRef = useRef<LivePosition | null>(null);
  const vehicleModeRef = useRef<VehicleMode>(initialVehicleMode);
  const avoidTollsRef = useRef<boolean>(initialAvoidTolls);
  const routeLoadingRef = useRef(false);
  const routeErrorRef = useRef<NavigationErrorCode | null>(null);
  const rerouteInFlightRef = useRef(false);
  const rerouteFailuresRef = useRef(0);
  const reroutePausedRef = useRef(false);
  const onRouteRecoveryCountRef = useRef(0);
  const isOfflineRef = useRef(false);
  const routeReqSeqRef = useRef(0);
  const rerouteReqSeqRef = useRef(0);
  const lastFixReceivedAtRef = useRef<number | null>(null);
  const tabHiddenRef = useRef(false);
  const routeAbortRef = useRef<AbortController | null>(null);
  const rerouteAbortRef = useRef<AbortController | null>(null);
  const wakeLockRef = useRef<NavigationWakeLockHandle | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
    destinationRef.current = destination;
    routeRef.current = route;
    positionRef.current = position;
    vehicleModeRef.current = vehicleMode;
    avoidTollsRef.current = avoidTolls;
    routeLoadingRef.current = routeLoading;
    routeErrorRef.current = routeError;
    reroutePausedRef.current = reroutePaused;
    isOfflineRef.current = isOffline;
    telemetryRecordingRef.current = telemetryRecording;
  });

  const releaseWakeLock = useCallback(async () => {
    const handle = wakeLockRef.current;
    wakeLockRef.current = null;
    if (handle) {
      await handle.release();
    }
    setWakeLockState("idle");
  }, []);

  const acquireWakeLock = useCallback(async () => {
    if (wakeLockRef.current?.active) return;
    const handle = await wakeLockRequester(undefined, () => {
      wakeLockRef.current = null;
      if (phaseRef.current === "navigating" || phaseRef.current === "rerouting") {
        setWakeLockState("inactive");
      }
    });
    if (phaseRef.current !== "navigating" && phaseRef.current !== "rerouting") {
      await handle.release();
      return;
    }
    wakeLockRef.current = handle;
    if (!handle.supported) {
      setWakeLockState("unsupported");
    } else if (handle.active) {
      setWakeLockState("active");
    } else {
      setWakeLockState("inactive");
    }
  }, [wakeLockRequester]);

  // Ensure wake lock, IMU collector, timers, and in-flight requests clean up on unmount
  useEffect(() => {
    return () => {
      routeAbortRef.current?.abort();
      rerouteAbortRef.current?.abort();
      imuCollectorRef.current?.stop();
      imuCollectorRef.current = null;
      const handle = wakeLockRef.current;
      wakeLockRef.current = null;
      if (handle) void handle.release();
    };
  }, []);

  // Calculate route for preview mode (strictly sequenced so stale responses cannot overwrite newer requests)
  const requestPreviewRoute = useCallback(
    async (
      originPos: LivePosition,
      dest: NavigationDestination,
      profile: VehicleMode,
      tolls: boolean,
    ) => {
      routeAbortRef.current?.abort();
      const controller = new AbortController();
      routeAbortRef.current = controller;
      const reqSeq = ++routeReqSeqRef.current;

      setRouteLoading(true);
      routeLoadingRef.current = true;
      setRouteError(null);
      routeErrorRef.current = null;

      try {
        const res = await client.calculateRoute(
          {
            origin: { lat: originPos.lat, lng: originPos.lng },
            destination: { lat: dest.lat, lng: dest.lng },
            profile,
            avoidTolls: tolls,
          },
          controller.signal,
        );
        if (controller.signal.aborted || routeReqSeqRef.current !== reqSeq || phaseRef.current !== "preview") {
          return;
        }
        setRouteLoading(false);
        routeLoadingRef.current = false;

        if (!res.ok) {
          setRoute(null);
          routeRef.current = null;
          setRouteError(res.code);
          routeErrorRef.current = res.code;
          return;
        }
        setRoute(res.data);
        routeRef.current = res.data;
        setRouteError(null);
        routeErrorRef.current = null;
        setFitTrigger((n) => n + 1);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || routeReqSeqRef.current !== reqSeq) return;
        setRouteLoading(false);
        routeLoadingRef.current = false;
        setRouteError("network_error");
        routeErrorRef.current = "network_error";
      }
    },
    [client],
  );

  // Automatic or manual reroute during active navigation (sequenced, backoff-capped, preserves active route on error)
  const triggerReroute = useCallback(
    async (originPos: LivePosition, dest: NavigationDestination, manual: boolean = false) => {
      if (!manual && (rerouteInFlightRef.current || reroutePausedRef.current || isOfflineRef.current)) {
        return;
      }
      if (manual) {
        rerouteFailuresRef.current = 0;
        reroutePausedRef.current = false;
        setReroutePaused(false);
      }
      rerouteInFlightRef.current = true;
      rerouteAbortRef.current?.abort();
      const controller = new AbortController();
      rerouteAbortRef.current = controller;
      const reqSeq = ++rerouteReqSeqRef.current;

      setPhase("rerouting");
      phaseRef.current = "rerouting";
      setRerouteError(null);

      try {
        const res = await client.calculateRoute(
          {
            origin: { lat: originPos.lat, lng: originPos.lng },
            destination: { lat: dest.lat, lng: dest.lng },
            profile: vehicleModeRef.current,
            avoidTolls: avoidTollsRef.current,
          },
          controller.signal,
        );
        if (controller.signal.aborted || rerouteReqSeqRef.current !== reqSeq) return;
        rerouteInFlightRef.current = false;

        if (phaseRef.current !== "rerouting" && phaseRef.current !== "navigating") return;

        if (!res.ok) {
          rerouteFailuresRef.current += 1;
          const permanent = PERMANENT_REROUTE_ERRORS.has(res.code);
          const paused = permanent || rerouteFailuresRef.current >= MAX_CONSECUTIVE_AUTO_REROUTE_FAILURES;
          reroutePausedRef.current = paused;
          setReroutePaused(paused);
          const backoffMs = Math.min(60_000, 10_000 * 2 ** Math.max(0, rerouteFailuresRef.current - 1));
          trackerRef.current?.markRerouteTriggered(positionRef.current?.monoMs ?? originPos.monoMs, backoffMs);
          setRerouteError(res.code);
          setPhase("navigating");
          phaseRef.current = "navigating";
          return;
        }

        rerouteFailuresRef.current = 0;
        reroutePausedRef.current = false;
        onRouteRecoveryCountRef.current = 0;
        setReroutePaused(false);

        const latestPos = positionRef.current ?? originPos;
        const tracker = trackerRef.current;
        if (tracker) {
          tracker.replaceRoute(res.data, latestPos.monoMs);
          setProgress(tracker.update(latestPos, Date.now()));
        } else {
          const fresh = new NavigationTracker(res.data);
          trackerRef.current = fresh;
          setProgress(fresh.update(latestPos, Date.now()));
        }
        setRoute(res.data);
        routeRef.current = res.data;
        setRerouteError(null);
        setPhase("navigating");
        phaseRef.current = "navigating";
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || rerouteReqSeqRef.current !== reqSeq) return;
        rerouteInFlightRef.current = false;
        if (phaseRef.current === "rerouting") {
          rerouteFailuresRef.current += 1;
          const paused = rerouteFailuresRef.current >= MAX_CONSECUTIVE_AUTO_REROUTE_FAILURES;
          reroutePausedRef.current = paused;
          setReroutePaused(paused);
          const backoffMs = Math.min(60_000, 10_000 * 2 ** Math.max(0, rerouteFailuresRef.current - 1));
          trackerRef.current?.markRerouteTriggered(positionRef.current?.monoMs ?? originPos.monoMs, backoffMs);
          setRerouteError("network_error");
          setPhase("navigating");
          phaseRef.current = "navigating";
        }
      }
    },
    [client],
  );

  // Track browser online/offline transitions cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOffline = () => {
      isOfflineRef.current = true;
      setIsOffline(true);
    };
    const handleOnline = () => {
      isOfflineRef.current = false;
      setIsOffline(false);
      rerouteFailuresRef.current = 0;
      reroutePausedRef.current = false;
      setReroutePaused(false);
      setRerouteError(null);
      // If active guidance is currently off-route when connection returns, trigger a clean recovery reroute
      if (phaseRef.current === "navigating" && positionRef.current && destinationRef.current && trackerRef.current) {
        const snap = trackerRef.current.update(positionRef.current, Date.now());
        if (snap.offRoute && !rerouteInFlightRef.current) {
          trackerRef.current.markRerouteTriggered(positionRef.current.monoMs);
          void triggerReroute(positionRef.current, destinationRef.current, false);
        }
      }
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [triggerReroute]);

  // Foreground-only continuous live GPS subscription (only runs once gpsEnabled is true)
  useEffect(() => {
    if (!gpsEnabled) return;

    const handle = gpsStarter({
      onPosition(pos, quality) {
        lastFixReceivedAtRef.current = Date.now();
        positionRef.current = pos;
        setPosition(pos);
        setGpsState(quality);
        setResumedFromBgNotice(false);

        // Feed ONLY actual raw validated GPS fixes into Drive Telemetry (never interpolated marker positions)
        if (telemetryRecordingRef.current) {
          if (telemetryEngineRef.current.pushGpsFix(pos)) {
            setTelemetryDistanceM(telemetryEngineRef.current.getLiveSnapshot(Date.now()).distanceM);
          }
        }

        // If user already chose a destination while waiting for initial GPS lock, compute route immediately
        if (
          phaseRef.current === "preview" &&
          destinationRef.current &&
          !routeRef.current &&
          !routeLoadingRef.current &&
          !routeErrorRef.current
        ) {
          void requestPreviewRoute(
            pos,
            destinationRef.current,
            vehicleModeRef.current,
            avoidTollsRef.current,
          );
        }

        // Advance active turn-by-turn navigation tracker
        if (
          (phaseRef.current === "navigating" || phaseRef.current === "rerouting") &&
          trackerRef.current
        ) {
          const nextProgress = trackerRef.current.update(pos, Date.now());
          setProgress(nextProgress);

          // If rider returned cleanly onto the original route while rerouting, cancel in-flight reroute!
          if (!nextProgress.offRoute && nextProgress.distanceToRouteM < 25) {
            onRouteRecoveryCountRef.current += 1;
            rerouteFailuresRef.current = 0;
            if (reroutePausedRef.current) {
              reroutePausedRef.current = false;
              setReroutePaused(false);
            }
            if (rerouteInFlightRef.current && onRouteRecoveryCountRef.current >= 2) {
              rerouteReqSeqRef.current += 1;
              rerouteAbortRef.current?.abort();
              rerouteInFlightRef.current = false;
              setRerouteError(null);
              setPhase("navigating");
              phaseRef.current = "navigating";
            }
          } else {
            onRouteRecoveryCountRef.current = 0;
          }

          if (nextProgress.arrived) {
            rerouteReqSeqRef.current += 1;
            rerouteAbortRef.current?.abort();
            rerouteInFlightRef.current = false;
            setRerouteError(null);
            setReroutePaused(false);
            setPhase("arrived");
            phaseRef.current = "arrived";
            setStepsDrawerOpen(false);
            void releaseWakeLock();
          } else if (
            nextProgress.shouldReroute &&
            phaseRef.current === "navigating" &&
            !rerouteInFlightRef.current &&
            !reroutePausedRef.current &&
            !isOfflineRef.current &&
            destinationRef.current
          ) {
            trackerRef.current.markRerouteTriggered(pos.monoMs);
            void triggerReroute(pos, destinationRef.current, false);
          }
        }
      },
      onSignalError(errState) {
        setGpsState(errState);
      },
      onVisibilityChange(hidden) {
        tabHiddenRef.current = hidden;
        if (hidden) {
          if (telemetryRecordingRef.current) {
            telemetryEngineRef.current.markPaused(Date.now(), "tab_backgrounded");
          }
        } else {
          lastFixReceivedAtRef.current = Date.now();
          if (telemetryRecordingRef.current) {
            telemetryEngineRef.current.markResumed(Date.now());
          }
          if (phaseRef.current === "navigating" || phaseRef.current === "rerouting") {
            setResumedFromBgNotice(true);
            void acquireWakeLock();
          }
        }
      },
    });

    const staleTimer = setInterval(() => {
      if (tabHiddenRef.current) return;
      const lastReceived = lastFixReceivedAtRef.current;
      if (lastReceived === null) return;
      if (Date.now() - lastReceived > NAV_GPS_STALE_TIMEOUT_MS) {
        setGpsState((curr) => (curr === "locked" || curr === "weak" ? "lost" : curr));
      }
    }, 3000);

    return () => {
      clearInterval(staleTimer);
      handle.stop();
    };
  }, [gpsEnabled, gpsStarter, gpsAttempt, requestPreviewRoute, triggerReroute, acquireWakeLock, releaseWakeLock]);

  // Enforce strict server-clock ends_at expiry when navigating to a preloaded session destination
  useEffect(() => {
    if (!activeSessionTarget) return;
    const mountedAt = Date.now();
    const serverBase = activeSessionTarget.serverNow;

    const checkExpiry = () => {
      const serverNowEst = serverBase + Math.max(0, Date.now() - mountedAt);
      if (!hasEnded(activeSessionTarget.endsAt, serverNowEst)) return;

      routeReqSeqRef.current += 1;
      rerouteReqSeqRef.current += 1;
      routeAbortRef.current?.abort();
      rerouteAbortRef.current?.abort();
      rerouteInFlightRef.current = false;
      trackerRef.current = null;
      imuCollectorRef.current?.stop();
      imuCollectorRef.current = null;
      if (telemetryRecordingRef.current) {
        telemetryRecordingRef.current = false;
        setTelemetryRecording(false);
      }
      setRosterDrawerOpen(false);
      setSelectedParticipantId(null);
      setRouteLoading(false);
      routeLoadingRef.current = false;
      setDestination(null);
      destinationRef.current = null;
      setRoute(null);
      routeRef.current = null;
      setProgress(null);
      setRouteError(null);
      routeErrorRef.current = null;
      setRerouteError(null);
      setStepsDrawerOpen(false);
      setPhase("idle");
      phaseRef.current = "idle";
      setGpsEnabled(false);
      setGpsState("idle");
      setPosition(null);
      positionRef.current = null;
      setActiveSessionTarget(null);
      setSessionError({ reason: "expired", backHref: activeSessionTarget.backHref });
      void releaseWakeLock();
    };

    checkExpiry();
    const timer = setInterval(checkExpiry, 1000);
    const onVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") checkExpiry();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [activeSessionTarget, releaseWakeLock]);

  const selectDestination = useCallback(
    (dest: NavigationDestination) => {
      search.clear();
      setActiveSessionTarget(null);
      setSessionError(null);
      setDestination(dest);
      destinationRef.current = dest;
      setRoute(null);
      routeRef.current = null;
      setRouteError(null);
      routeErrorRef.current = null;
      setProgress(null);
      setStepsDrawerOpen(false);
      setPhase("preview");
      phaseRef.current = "preview";

      const pos = positionRef.current;
      if (pos) {
        void requestPreviewRoute(pos, dest, vehicleModeRef.current, avoidTollsRef.current);
      }
    },
    [search, requestPreviewRoute],
  );

  const handleMapClickDestination = useCallback(
    (lng: number, lat: number) => {
      const label = t("mapPinLabel", { lat: lat.toFixed(5), lng: lng.toFixed(5) });
      selectDestination({ label, lat, lng, source: "map_pin" });
    },
    [selectDestination, t],
  );

  const handleVehicleModeChange = (nextMode: VehicleMode) => {
    const nextTolls = nextMode === "motorcycle" || nextMode === "motor_scooter";
    setVehicleMode(nextMode);
    vehicleModeRef.current = nextMode;
    setAvoidTolls(nextTolls);
    avoidTollsRef.current = nextTolls;
    if (phase === "preview" && destination && position) {
      void requestPreviewRoute(position, destination, nextMode, nextTolls);
    }
  };

  const handleAvoidTollsToggle = () => {
    const nextTolls = !avoidTolls;
    setAvoidTolls(nextTolls);
    avoidTollsRef.current = nextTolls;
    if (phase === "preview" && destination && position) {
      void requestPreviewRoute(position, destination, vehicleMode, nextTolls);
    }
  };

  const stopImuCollection = useCallback(() => {
    imuCollectorRef.current?.stop();
    imuCollectorRef.current = null;
  }, []);

  const persistDriveSummary = useCallback(
    async (summary: DriveTelemetrySummary) => {
      setDriveSaving(true);
      setDriveSaveError(null);
      const res = await driveSaver(summary);
      setDriveSaving(false);
      if (res.ok) {
        setSavedDriveId(res.driveId);
        return;
      }
      setDriveSaveError(
        res.code === "unauthenticated"
          ? "err.unauthenticated"
          : res.code === "limit"
            ? "err.limit"
            : "err.saveFailed",
      );
    },
    [driveSaver],
  );

  const finalizeDriveTelemetry = useCallback(
    (status: DriveStatus, autoSave: boolean, interruptionReason?: string | null) => {
      stopImuCollection();
      if (!telemetryRecordingRef.current) return null;
      telemetryRecordingRef.current = false;
      setTelemetryRecording(false);
      const title =
        activeSessionTarget?.sessionTitle ??
        destinationRef.current?.label ??
        tTel("defaultDriveTitle");
      const summary = telemetryEngineRef.current.finish(Date.now(), {
        title,
        status,
        sessionId: activeSessionTarget?.sessionId ?? null,
        interruptionReason: interruptionReason ?? null,
      });
      setDriveSummary(summary);
      setSavedDriveId(null);
      setDriveSaveError(null);
      if (autoSave) {
        void persistDriveSummary(summary);
      }
      return summary;
    },
    [activeSessionTarget, persistDriveSummary, stopImuCollection, tTel],
  );

  const handleRequestImuPermission = async () => {
    const nextState = await requestImuPermission();
    setImuState(nextState);
    telemetryEngineRef.current.setImuStatus(nextState !== "unsupported", nextState === "granted");
  };

  const handleToggleLiveSharing = async () => {
    if (!activeSessionTarget) return;
    if (!liveSession.sharingEnabled) {
      if (!gpsEnabled) {
        setGpsEnabled(true);
        setGpsState("acquiring");
        setGpsAttempt((n) => n + 1);
      }
      await liveSession.setSharingEnabled(true);
    } else {
      await liveSession.setSharingEnabled(false);
    }
  };

  const handleStartNavigation = () => {
    if (!route || !destination) return;
    const tracker = new NavigationTracker(route);
    trackerRef.current = tracker;
    rerouteFailuresRef.current = 0;
    reroutePausedRef.current = false;
    onRouteRecoveryCountRef.current = 0;
    setReroutePaused(false);
    setResumedFromBgNotice(false);

    // Start Drive Telemetry recording strictly upon explicit user Start Drive action
    if (telemetryOptIn) {
      const supported = detectImuSupport();
      const granted = imuState === "granted";
      telemetryEngineRef.current.start(Date.now(), {
        imuSupported: supported,
        imuPermissionGranted: granted,
      });
      telemetryRecordingRef.current = true;
      setTelemetryRecording(true);
      setTelemetryDistanceM(0);
      setDriveSummary(null);
      setSavedDriveId(null);
      setDriveSaveError(null);
      if (positionRef.current) {
        telemetryEngineRef.current.pushGpsFix(positionRef.current);
      }
      stopImuCollection();
      if (supported && granted) {
        imuCollectorRef.current = startImuCollector({
          onSample(sample) {
            telemetryEngineRef.current.pushImuSample(sample);
          },
        });
      }
    }

    const pos = positionRef.current;
    if (pos) {
      setProgress(tracker.update(pos, Date.now()));
    } else {
      const now = Date.now();
      const firstIdx = route.steps.length > 1 ? 1 : 0;
      setProgress({
        snapped: route.coordinates[0],
        segmentIndex: 0,
        alongDistanceM: 0,
        distanceToRouteM: 0,
        remainingDistanceM: route.distanceM,
        remainingDurationS: route.durationS,
        etaMs: now + Math.round(route.durationS * 1000),
        currentStepIndex: firstIdx,
        nextStepIndex: firstIdx + 1 < route.steps.length ? firstIdx + 1 : null,
        distanceToNextManeuverM: route.steps[0]?.distanceM ?? route.distanceM,
        offRoute: false,
        offRouteSustainedMs: 0,
        shouldReroute: false,
        arrived: false,
      });
    }
    setRerouteError(null);
    setFollowing(true);
    setStepsDrawerOpen(false);
    setPhase("navigating");
    phaseRef.current = "navigating";
    void acquireWakeLock();
  };

  /** Explicit user-triggered Finish action when approaching or at destination (NEVER automatic). */
  const handleFinishDrive = () => {
    rerouteReqSeqRef.current += 1;
    rerouteAbortRef.current?.abort();
    rerouteInFlightRef.current = false;
    trackerRef.current = null;
    setRerouteError(null);
    setReroutePaused(false);
    setStepsDrawerOpen(false);
    setPhase("arrived");
    phaseRef.current = "arrived";
    void releaseWakeLock();
    if (telemetryRecordingRef.current) {
      finalizeDriveTelemetry("finished", true);
    }
  };

  /** Stop active turn-by-turn guidance early and return to route preview (offers saving interrupted drive telemetry when travel occurred). */
  const handleStopGuidance = () => {
    if (telemetryRecordingRef.current) {
      const traveledM = telemetryEngineRef.current.getLiveSnapshot(Date.now()).distanceM;
      if (traveledM >= 50) {
        finalizeDriveTelemetry("interrupted", false, "stopped_early_by_user");
      } else {
        stopImuCollection();
        telemetryRecordingRef.current = false;
        setTelemetryRecording(false);
        telemetryEngineRef.current.reset();
      }
    }
    rerouteReqSeqRef.current += 1;
    rerouteAbortRef.current?.abort();
    rerouteInFlightRef.current = false;
    rerouteFailuresRef.current = 0;
    reroutePausedRef.current = false;
    trackerRef.current = null;
    setProgress(null);
    setRerouteError(null);
    setReroutePaused(false);
    setResumedFromBgNotice(false);
    setStepsDrawerOpen(false);
    setPhase("preview");
    phaseRef.current = "preview";
    setFitTrigger((n) => n + 1);
    void releaseWakeLock();
  };

  /** Cancel navigation completely and clear route & destination back to idle. */
  const handleCancelNavigation = () => {
    stopImuCollection();
    if (telemetryRecordingRef.current) {
      telemetryRecordingRef.current = false;
      setTelemetryRecording(false);
      telemetryEngineRef.current.reset();
    }
    if (liveSession.sharingEnabled) {
      void liveSession.setSharingEnabled(false);
    }
    search.clear();
    routeReqSeqRef.current += 1;
    rerouteReqSeqRef.current += 1;
    routeAbortRef.current?.abort();
    rerouteAbortRef.current?.abort();
    rerouteInFlightRef.current = false;
    rerouteFailuresRef.current = 0;
    reroutePausedRef.current = false;
    trackerRef.current = null;
    setRouteLoading(false);
    routeLoadingRef.current = false;
    setActiveSessionTarget(null);
    setDestination(null);
    destinationRef.current = null;
    setRoute(null);
    routeRef.current = null;
    setProgress(null);
    setRouteError(null);
    routeErrorRef.current = null;
    setRerouteError(null);
    setReroutePaused(false);
    setResumedFromBgNotice(false);
    setStepsDrawerOpen(false);
    setRosterDrawerOpen(false);
    setSelectedParticipantId(null);
    setPhase("idle");
    phaseRef.current = "idle";
    setFollowing(true);
    void releaseWakeLock();
  };

  const handleActivateGps = () => {
    setGpsEnabled(true);
    setGpsState("acquiring");
    setGpsAttempt((n) => n + 1);
  };

  const handleRetryGps = () => {
    setGpsEnabled(true);
    setGpsState("acquiring");
    setGpsAttempt((n) => n + 1);
  };

  const handleRecenter = () => {
    setFollowing(true);
    setFitTrigger((n) => n + 1);
  };

  const stepsDrawerRef = useRef<HTMLElement>(null);
  const closeStepsDrawer = useCallback(() => setStepsDrawerOpen(false), []);
  const stepsSwipeHandlers = useSwipeDownDismiss(stepsDrawerRef, closeStepsDrawer);

  // Close open navigation overlays on Escape for quick keyboard/mobile dismissal.
  useEffect(() => {
    if (!stepsDrawerOpen && !search.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (stepsDrawerOpen) setStepsDrawerOpen(false);
      else if (search.open) search.setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepsDrawerOpen, search]);

  const activeStep =
    route && progress ? route.steps[progress.currentStepIndex] ?? route.steps[route.steps.length - 1] : null;
  const nextStep =
    route && progress && progress.nextStepIndex !== null ? route.steps[progress.nextStepIndex] ?? null : null;

  const speedKmh = gpsState === "lost" ? 0 : formatSpeedKmh(position?.speedMps ?? null);
  const headingDeg = position?.headingDeg ?? null;
  const compassLabel = cardinalDirection(headingDeg);
  const headingDisplay = headingDeg !== null ? `${String(Math.round(headingDeg)).padStart(3, "0")}°` : "---";

  const isGuiding = phase === "navigating" || phase === "rerouting";
  const isApproachingDestination = Boolean(isGuiding && progress && progress.remainingDistanceM <= 150);
  const selectedParticipant: LiveParticipantView | null =
    liveSession.members.find((m) => m.userId === selectedParticipantId) ?? null;

  const gpsBadge = (() => {
    switch (gpsState) {
      case "locked":
        return {
          text: t("gps.locked", { acc: Math.round(position?.accuracyM ?? 0) }),
          cls: "border-acid/60 bg-obsidian/90 text-acid",
          error: false,
        };
      case "weak":
        return {
          text: t("gps.weak", { acc: Math.round(position?.accuracyM ?? 0) }),
          cls: "border-signal/70 bg-obsidian/90 text-signal",
          error: false,
        };
      case "idle":
        return {
          text: t("gps.idle"),
          cls: "border-line bg-obsidian/90 text-ash",
          error: false,
        };
      case "acquiring":
        return {
          text: t("gps.acquiring"),
          cls: "border-line bg-obsidian/90 text-bone",
          error: false,
        };
      case "denied":
        return {
          text: t("gps.denied"),
          cls: "border-signal bg-signal text-obsidian",
          error: true,
        };
      case "unsupported":
        return {
          text: t("gps.unsupported"),
          cls: "border-signal bg-signal text-obsidian",
          error: true,
        };
      case "insecure":
        return {
          text: t("gps.insecure"),
          cls: "border-signal bg-signal text-obsidian",
          error: true,
        };
      case "lost":
      default:
        return {
          text: t("gps.lost"),
          cls: "border-signal bg-obsidian/95 text-signal",
          error: true,
        };
    }
  })();

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-obsidian text-bone"
      style={{ "--map-bottom-inset": isGuiding || phase === "preview" ? "168px" : "24px" } as React.CSSProperties}
    >
      <h1 className="sr-only">{t("title")}</h1>

      {/* Map canvas or industrial tactical grid fallback */}
      <div className="absolute inset-0">
        {provider ? (
          <NavigationMapCanvas
            key={mapAttempt}
            provider={provider}
            position={position}
            gpsState={gpsState}
            destination={destination}
            route={route}
            progress={progress}
            phase={phase}
            cameraMode={cameraMode}
            following={following}
            fitTrigger={fitTrigger}
            remoteParticipants={liveSession.sharingMembers}
            onSelectParticipant={(member) => setSelectedParticipantId(member.userId)}
            focusPoint={focusPoint}
            onUserDrag={() => setFollowing(false)}
            onMapClickDestination={handleMapClickDestination}
            onStatus={setMapStatus}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-obsidian px-6 text-center" style={TACTICAL_GRID_STYLE}>
            <div className="max-w-sm border border-line bg-graphite/95 p-4">
              <div className="flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-widest text-signal">
                <NavIcon size={14} aria-hidden />
                <span>{t("mapNotConfiguredBadge")}</span>
              </div>
              <p className="mt-2 text-xs text-ash">{t("mapNotConfiguredHint")}</p>
            </div>
          </div>
        )}

        {provider && mapStatus === "failed" && (
          <div
            role="alert"
            className="absolute inset-x-4 top-28 z-20 mx-auto max-w-md border border-signal bg-obsidian/95 p-4"
          >
            <p className="font-display text-xl tracking-wide text-bone">{tMap("failed")}</p>
            <p className="mt-1 text-xs text-ash">{tMap("failedHint")}</p>
            <button
              type="button"
              onClick={() => {
                setMapStatus("loading");
                setMapAttempt((n) => n + 1);
              }}
              className="mt-3 min-h-10 border border-signal bg-signal px-4 font-display text-base tracking-wide text-obsidian"
            >
              {tMap("retry")}
            </button>
          </div>
        )}

        {provider && mapStatus === "degraded" && (
          <div
            role="status"
            className="pointer-events-none absolute left-1/2 top-24 z-20 -translate-x-1/2 border border-line bg-obsidian/90 px-3 py-1 font-mono text-[11px] text-bone"
          >
            {tMap("degraded")}
          </div>
        )}
      </div>

      {/* TOP REGION: IDLE SEARCH COCKPIT OR ACTIVE TURN-BY-TURN MANEUVER BANNER */}
      {phase === "idle" && (
        <section
          aria-label={t("searchSectionLabel")}
          className="pt-safe pointer-events-none absolute inset-x-0 top-0 z-20 p-3 md:p-4"
        >
          <div className="pointer-events-auto mx-auto max-w-xl border border-line bg-graphite/95 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <div className="flex items-center gap-2">
                <NavIcon size={16} className="text-signal" aria-hidden />
                <span className="font-display text-xl tracking-wider text-bone">{t("headerTitle")}</span>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/drives"
                  className="inline-flex min-h-7 items-center gap-1 border border-line bg-obsidian px-2 font-mono text-[10px] uppercase tracking-wider text-acid hover:border-acid"
                >
                  <History size={11} aria-hidden />
                  <span>{tTel("history.shortLink")}</span>
                </Link>
                {!gpsEnabled && (
                  <button
                    type="button"
                    onClick={handleActivateGps}
                    className="inline-flex min-h-7 items-center border border-signal bg-signal px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-obsidian"
                  >
                    {t("session.activateGpsShort")}
                  </button>
                )}
                <span
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest",
                    gpsBadge.cls,
                  )}
                >
                  <Satellite size={12} aria-hidden />
                  <span>{gpsBadge.text}</span>
                </span>
              </div>
            </div>

            {sessionError && (
              <div role="alert" className="border-b border-signal bg-obsidian p-3 text-xs">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-signal">{t(`session.err.${sessionError.reason}.title`)}</p>
                    <p className="mt-1 text-ash">{t(`session.err.${sessionError.reason}.body`)}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {sessionError.reason === "unauthenticated" && (
                        <Link
                          href="/login"
                          className="inline-flex min-h-9 items-center border border-signal bg-signal px-3 font-display text-base tracking-wide text-obsidian"
                        >
                          {t("session.signInAction")}
                        </Link>
                      )}
                      {sessionError.backHref && (
                        <Link
                          href={sessionError.backHref}
                          className="inline-flex min-h-9 items-center gap-1.5 border border-line bg-graphite px-3 font-mono text-[11px] uppercase tracking-wider text-bone hover:border-signal"
                        >
                          <ArrowLeft size={13} aria-hidden />
                          <span>{t("session.backToSession")}</span>
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => setSessionError(null)}
                        className="inline-flex min-h-9 items-center border border-line bg-obsidian px-3 font-mono text-[11px] uppercase tracking-wider text-ash hover:text-bone"
                      >
                        {t("session.dismissError")}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                if (search.open && search.activeIndex >= 0 && search.results[search.activeIndex]) {
                  selectDestination(search.results[search.activeIndex]);
                } else {
                  search.submit();
                }
              }}
              className="p-3"
            >
              <label htmlFor={searchInputId} className="sr-only">
                {t("searchLabel")}
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search
                    size={16}
                    aria-hidden
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ash"
                  />
                  <input
                    id={searchInputId}
                    type="text"
                    value={search.query}
                    onChange={(ev) => search.setQuery(ev.target.value)}
                    onFocus={() => {
                      if (search.results.length > 0 || search.error) search.setOpen(true);
                    }}
                    onKeyDown={(ev) => {
                      if (ev.key === "ArrowDown" && search.results.length > 0) {
                        ev.preventDefault();
                        search.setOpen(true);
                        search.setActiveIndex((search.activeIndex + 1) % search.results.length);
                      } else if (ev.key === "ArrowUp" && search.results.length > 0) {
                        ev.preventDefault();
                        search.setActiveIndex(
                          search.activeIndex <= 0 ? search.results.length - 1 : search.activeIndex - 1,
                        );
                      } else if (ev.key === "Escape" && search.open) {
                        ev.preventDefault();
                        search.setOpen(false);
                      }
                    }}
                    placeholder={t("searchPlaceholder")}
                    autoComplete="off"
                    className="min-h-11 w-full border border-line bg-obsidian pl-9 pr-9 text-sm text-bone transition-colors placeholder:text-ash focus:border-signal focus:outline-none"
                  />
                  {search.query && (
                    <button
                      type="button"
                      onClick={search.clear}
                      aria-label={t("clearSearch")}
                      className="rm-press absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center text-ash hover:text-bone"
                    >
                      <X size={16} aria-hidden />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={search.loading || search.query.trim().length < 2}
                  className="rm-press min-h-11 cursor-pointer border border-signal bg-signal px-4 font-display text-lg tracking-wide text-obsidian hover:bg-signal/90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {search.loading ? t("searchingShort") : t("searchAction")}
                </button>
              </div>

              {/* Vehicle Mode + Toll Avoidance Controls */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex border border-line bg-obsidian" role="group" aria-label={t("vehicleModeLabel")}>
                  <button
                    type="button"
                    aria-pressed={vehicleMode === "motorcycle"}
                    onClick={() => handleVehicleModeChange("motorcycle")}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 px-2.5 font-mono text-xs uppercase tracking-wider",
                      vehicleMode === "motorcycle" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                    )}
                  >
                    <Bike size={14} aria-hidden />
                    <span>{t("mode.motorcycle")}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={vehicleMode === "motor_scooter"}
                    onClick={() => handleVehicleModeChange("motor_scooter")}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 border-l border-line px-2.5 font-mono text-xs uppercase tracking-wider",
                      vehicleMode === "motor_scooter" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                    )}
                  >
                    <Bike size={14} aria-hidden />
                    <span>{t("mode.motorScooter")}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={vehicleMode === "car"}
                    onClick={() => handleVehicleModeChange("car")}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 border-l border-line px-2.5 font-mono text-xs uppercase tracking-wider",
                      vehicleMode === "car" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                    )}
                  >
                    <Car size={14} aria-hidden />
                    <span>{t("mode.car")}</span>
                  </button>
                </div>

                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-mono text-xs text-bone">
                  <input
                    type="checkbox"
                    checked={avoidTolls}
                    onChange={handleAvoidTollsToggle}
                    className="h-4 w-4 accent-signal"
                  />
                  <span>{t("avoidTolls")}</span>
                </label>
              </div>
            </form>

            {/* Search Dropdown / Results / Error */}
            {search.open && (
              <div className="rm-dropdown-in border-t border-line bg-obsidian/95">
                {search.loading && (
                  <div role="status" className="flex items-center gap-2 px-3 py-3 font-mono text-xs text-ash">
                    <Loader2 size={14} className="animate-spin text-signal" aria-hidden />
                    <span>{t("searching")}</span>
                  </div>
                )}

                {!search.loading && search.error && (
                  <div role="alert" className="space-y-2 p-3 text-xs text-bone">
                    <p className="font-semibold text-signal">{t(errorKeyForCode(search.error))}</p>
                    <p className="text-ash">{t("coordinateHint")}</p>
                    {search.error !== "geocoder_not_configured" && search.error !== "invalid_request" && (
                      <button
                        type="button"
                        onClick={search.retry}
                        className="rm-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 border border-signal bg-graphite px-3 font-mono text-[11px] uppercase tracking-wider text-signal hover:bg-signal hover:text-obsidian"
                      >
                        <RefreshCw size={12} aria-hidden />
                        <span>{tMap("retry")}</span>
                      </button>
                    )}
                  </div>
                )}

                {!search.loading && !search.error && search.hasSearched && search.results.length === 0 && search.query.trim().length >= 2 && (
                  <p className="px-3 py-3 text-xs text-ash">{t("searchEmpty")}</p>
                )}

                {!search.loading && search.results.length > 0 && (
                  <>
                    <ul
                      id={searchListboxId}
                      aria-label={t("searchResultsLabel")}
                      className="max-h-64 divide-y divide-line overflow-y-auto overscroll-contain"
                    >
                      {search.results.map((item, idx) => (
                        <li key={`${item.placeId ?? item.label}-${idx}`}>
                          <button
                            type="button"
                            onMouseEnter={() => search.setActiveIndex(idx)}
                            onClick={() => selectDestination(item)}
                            className={cn(
                              "rm-press flex min-h-12 w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-colors",
                              idx === search.activeIndex ? "bg-graphite" : "hover:bg-graphite",
                            )}
                          >
                            <MapPin size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-bone">
                                {item.name ?? item.label}
                              </span>
                              {item.subtitle && (
                                <span className="mt-0.5 block truncate font-mono text-[11px] text-ash">
                                  {item.subtitle}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {search.attribution && (
                      <div className="border-t border-line bg-graphite/90 px-3 py-1.5 font-mono text-[10px] text-ash">
                        {search.attribution}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* GPS permission/error banner in idle */}
            {(gpsState === "denied" || gpsState === "unsupported" || gpsState === "insecure" || gpsState === "lost") && (
              <div role="alert" className="flex items-center justify-between gap-3 border-t border-signal bg-obsidian p-3">
                <div className="flex items-start gap-2 text-xs">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                  <div>
                    <p className="font-semibold text-bone">{gpsBadge.text}</p>
                    <p className="mt-0.5 text-ash">
                      {gpsState === "denied"
                        ? t("gps.deniedHint")
                        : gpsState === "insecure"
                          ? t("gps.insecureHint")
                          : gpsState === "unsupported"
                            ? t("gps.unsupportedHint")
                            : t("gps.lostHint")}
                    </p>
                  </div>
                </div>
                {(gpsState === "denied" || gpsState === "lost") && (
                  <button
                    type="button"
                    onClick={handleRetryGps}
                    className="min-h-9 shrink-0 border border-signal bg-signal px-3 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian"
                  >
                    {t("retryGps")}
                  </button>
                )}
              </div>
            )}

            <div className="border-t border-line px-3 py-1.5 font-mono text-[10px] tracking-wider text-ash">
              {t("privacyNote")}
            </div>
          </div>
        </section>
      )}

      {/* TOP REGION: ACTIVE TURN-BY-TURN MANEUVER HUD */}
      {isGuiding && activeStep && progress && (
        <section
          aria-label={t("maneuverHudLabel")}
          className="pt-safe pointer-events-none absolute inset-x-0 top-0 z-20 p-2.5 md:p-4"
        >
          <div className="rm-dropdown-in rm-hud-panel rm-hud-brackets rm-hud-brackets-acid pointer-events-auto mx-auto max-w-2xl border-t-2 border-t-acid backdrop-blur-md">
            <div className="flex items-stretch">
              <div
                className={cn(
                  "flex w-20 shrink-0 flex-col items-center justify-center border-r border-line p-3 sm:w-24",
                  phase === "rerouting" ? "bg-signal text-obsidian rm-glow-signal" : "bg-acid text-obsidian rm-glow-acid",
                )}
              >
                <ManeuverIcon type={activeStep.maneuverType} modifier={activeStep.modifier} size={42} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center px-3.5 py-2.5 sm:px-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    data-testid="nav-maneuver-distance"
                    className="font-display text-4xl leading-none tracking-[0.05em] text-acid tabular-nums sm:text-5xl"
                  >
                    {formatNavDistance(progress.distanceToNextManeuverM)}
                  </span>
                  {activeStep.roadName && (
                    <span className="truncate border border-line bg-obsidian px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-bone">
                      {activeStep.roadName}
                    </span>
                  )}
                </div>
                <p
                  data-testid="nav-maneuver-instruction"
                  className="mt-1 text-base font-semibold leading-snug text-bone sm:text-lg"
                >
                  {formatStepInstruction(activeStep)}
                </p>
              </div>
            </div>

            {/* Lookahead next step */}
            {nextStep && (
              <div className="flex items-center gap-2 border-t border-line bg-obsidian/85 px-3.5 py-1.5 text-xs text-ash">
                <span className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("thenLabel")}</span>
                <ManeuverIcon type={nextStep.maneuverType} modifier={nextStep.modifier} size={15} className="shrink-0 text-bone" />
                <span className="truncate text-bone">{formatStepInstruction(nextStep)}</span>
              </div>
            )}

            {/* Rerouting active status */}
            {phase === "rerouting" && (
              <div
                role="status"
                aria-live="assertive"
                className="flex items-center gap-2 border-t border-signal bg-signal px-3.5 py-2 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian"
              >
                <Loader2 size={14} className="animate-spin" aria-hidden />
                <span>{t("reroutingStatus")}</span>
              </div>
            )}

            {/* Offline banner while actively guiding */}
            {isOffline && (
              <div
                role="status"
                className="flex items-center gap-2 border-t border-signal bg-obsidian px-3.5 py-2 text-xs text-signal"
              >
                <AlertTriangle size={14} className="shrink-0" aria-hidden />
                <span>{t("offlineBanner")}</span>
              </div>
            )}

            {/* Honest foreground-only reminder after returning from background/lock */}
            {resumedFromBgNotice && (
              <div
                role="status"
                className="border-t border-line bg-graphite px-3.5 py-1.5 font-mono text-[11px] text-bone"
              >
                {t("foregroundPausedNotice")}
              </div>
            )}

            {/* Honest toll-avoidance limitation warning when provider cannot enforce toll exclusion or route still uses a toll road */}
            {route && route.avoidTolls && !route.tollAvoidanceEnforced && (
              <div
                role="status"
                className="flex items-center gap-2 border-t border-signal bg-obsidian px-3.5 py-1.5 text-xs text-signal"
              >
                <AlertTriangle size={14} className="shrink-0" aria-hidden />
                <span>{route.hasToll ? t("routeContainsTollWarning") : t("tollNotEnforcedWarning")}</span>
              </div>
            )}

            {/* Reroute failure recovery banner (preserves active route) */}
            {rerouteError && phase === "navigating" && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 border-t border-signal bg-obsidian px-3.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="text-signal">{t(errorKeyForCode(rerouteError))}</p>
                  {reroutePaused && <p className="mt-0.5 text-ash">{t("reroutePausedHint")}</p>}
                </div>
                {position && destination && (
                  <button
                    type="button"
                    onClick={() => void triggerReroute(position, destination, true)}
                    className="rm-press rm-chamfer-sm min-h-8 shrink-0 touch-manipulation select-none border border-signal bg-signal px-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-obsidian"
                  >
                    {t("rerouteRetry")}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* FLOATING RIGHT COCKPIT INSTRUMENTATION (COMPASS, GPS PILL, LIVE SESSION, RE-CENTER, STEPS DRAWER) */}
      <div
        className={cn(
          "pointer-events-none absolute right-3 z-20 flex flex-col items-end gap-2 md:right-4",
          isGuiding ? "top-32 md:top-28" : "top-24 md:top-20",
        )}
      >
        {/* Interactive Compass / Camera Orientation Toggle */}
        <button
          type="button"
          onClick={() => setCameraMode((m) => (m === "heading_up" ? "north_up" : "heading_up"))}
          aria-label={t("compassToggleLabel", {
            mode: cameraMode === "heading_up" ? t("camera.headingUp") : t("camera.northUp"),
            heading: headingDisplay,
          })}
          className="rm-press rm-hud-panel pointer-events-auto flex min-h-12 min-w-12 cursor-pointer flex-col items-center justify-center px-2.5 py-1.5 text-bone hover:border-signal"
        >
          <Compass
            size={20}
            aria-hidden
            className={cn("transition-transform", cameraMode === "heading_up" ? "text-acid" : "text-signal")}
            style={{ transform: headingDeg !== null ? `rotate(${-headingDeg}deg)` : undefined }}
          />
          <span className="mt-0.5 font-mono text-[10px] leading-none tracking-wider text-bone tabular-nums">
            {compassLabel} {headingDisplay}
          </span>
          <span className={cn("font-mono text-[9px] font-semibold uppercase tracking-widest", cameraMode === "heading_up" ? "text-acid" : "text-signal")}>
            {cameraMode === "heading_up" ? "3D" : "N↑"}
          </span>
        </button>

        {/* GPS status pill during preview / active guidance */}
        {phase !== "idle" && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "pointer-events-auto flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider shadow-lg backdrop-blur-md",
              gpsBadge.cls,
            )}
          >
            <Satellite size={12} aria-hidden />
            <span>{gpsBadge.text}</span>
            {gpsBadge.error && (gpsState === "denied" || gpsState === "lost") && (
              <button
                type="button"
                onClick={handleRetryGps}
                aria-label={t("retryGps")}
                className="ml-1 underline"
              >
                <RefreshCw size={11} aria-hidden />
              </button>
            )}
          </div>
        )}

        {/* Step List Toggle during active guidance */}
        {isGuiding && route && (
          <button
            type="button"
            onClick={() => setStepsDrawerOpen((o) => !o)}
            aria-expanded={stepsDrawerOpen}
            aria-label={t("stepsListToggle")}
            className="rm-press rm-hud-panel pointer-events-auto flex min-h-11 cursor-pointer items-center gap-1.5 px-3 font-mono text-[11px] uppercase tracking-wider text-bone hover:border-signal"
          >
            <List size={15} aria-hidden />
            <span>{t("stepsShort")}</span>
          </button>
        )}

        {/* Live Session Tracking opt-in sharing & roster controls (active authorized session only) */}
        {activeSessionTarget && !liveSession.unauthorized && (
          <>
            <button
              type="button"
              onClick={() => void handleToggleLiveSharing()}
              disabled={liveSession.sharingPending}
              aria-pressed={liveSession.sharingEnabled}
              data-testid="live-sharing-toggle"
              className={cn(
                "rm-press rm-hud-panel pointer-events-auto flex min-h-11 cursor-pointer items-center gap-1.5 px-3 font-mono text-[11px] uppercase tracking-wider",
                liveSession.sharingEnabled
                  ? "border-acid bg-acid text-obsidian font-semibold"
                  : "text-bone hover:border-signal",
              )}
            >
              <Radio size={14} aria-hidden />
              <span>{liveSession.sharingEnabled ? tLive("sharingOnShort") : tLive("sharingOffShort")}</span>
            </button>
            <button
              type="button"
              onClick={() => setRosterDrawerOpen((o) => !o)}
              aria-expanded={rosterDrawerOpen}
              data-testid="live-roster-toggle"
              className="rm-press rm-hud-panel pointer-events-auto flex min-h-11 cursor-pointer items-center gap-1.5 px-3 font-mono text-[11px] uppercase tracking-wider text-bone hover:border-signal"
            >
              <Users size={14} aria-hidden />
              <span>
                {tLive("rosterButton", { n: liveSession.sharingMembers.length })}
              </span>
            </button>
          </>
        )}

        {/* Re-center button whenever user panned away */}
        {!following && position && (
          <button
            type="button"
            onClick={handleRecenter}
            className="rm-press rm-chamfer-sm pointer-events-auto flex min-h-11 cursor-pointer items-center gap-1.5 border border-acid bg-acid px-3.5 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian shadow-lg rm-glow-acid"
          >
            <LocateFixed size={15} aria-hidden />
            <span>{t("recenter")}</span>
          </button>
        )}
      </div>

      {/* LIVE SESSION ROUTE MONITORING ORGANIZER ALERTS */}
      {activeSessionTarget && liveSession.recentAlerts.length > 0 && (
        <div
          role="alert"
          className="pointer-events-none absolute inset-x-3 top-24 z-30 mx-auto max-w-xl space-y-1.5 md:top-28"
        >
          {liveSession.recentAlerts.slice(0, 2).map((alert, idx) => (
            <div
              key={`${alert.participantUserId}-${alert.kind}-${alert.detectedAtMs}`}
              className="pointer-events-auto flex items-center justify-between gap-2 border border-signal bg-obsidian/95 px-3 py-2 text-xs text-signal shadow-xl"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle size={14} aria-hidden />
                <span>
                  {alert.kind === "off_route"
                    ? tLive("alert.offRoute", {
                        name: alert.participantName,
                        dist: formatNavDistance(alert.distanceM),
                      })
                    : tLive("alert.behind", {
                        name: alert.participantName,
                        dist: formatNavDistance(alert.distanceM),
                      })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => liveSession.dismissAlert(idx)}
                aria-label={tLive("dismissAlert")}
                className="text-ash hover:text-bone"
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* LIVE SESSION ROSTER DRAWER */}
      {activeSessionTarget && rosterDrawerOpen && (
        <aside
          aria-label={tLive("rosterSectionTitle")}
          className="rm-sheet-enter absolute inset-x-3 bottom-40 top-24 z-30 mx-auto flex max-w-xl flex-col border border-line bg-obsidian/98 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between border-b border-line bg-graphite px-4 py-2.5">
            <span className="font-display text-xl tracking-wide text-bone">{tLive("rosterSectionTitle")}</span>
            <button
              type="button"
              onClick={() => setRosterDrawerOpen(false)}
              aria-label={tLive("closeDetail")}
              className="rm-press flex min-h-9 min-w-9 cursor-pointer items-center justify-center border border-line bg-obsidian text-bone hover:border-signal"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            <SessionRosterList
              members={liveSession.members}
              loading={liveSession.loading}
              failed={liveSession.failed}
              realtimeConnected={liveSession.realtimeConnected}
              selectedUserId={selectedParticipantId}
              onSelect={(member) => {
                setSelectedParticipantId(member.userId);
                setRosterDrawerOpen(false);
              }}
              onRefresh={() => void liveSession.refreshRoster()}
            />
          </div>
        </aside>
      )}

      {/* TAPPED PARTICIPANT DETAIL CARD */}
      {activeSessionTarget && selectedParticipant && (
        <div className="pointer-events-none absolute inset-x-3 bottom-44 z-30 mx-auto max-w-xl">
          <div className="pointer-events-auto">
            <ParticipantDetailCard
              member={selectedParticipant}
              onClose={() => setSelectedParticipantId(null)}
              onFocusMap={(member) => {
                if (!member.liveLocation) return;
                setFollowing(false);
                setFocusPoint({
                  lng: member.liveLocation.lng,
                  lat: member.liveLocation.lat,
                  seq: Date.now(),
                });
              }}
            />
          </div>
        </div>
      )}

      {/* FLOATING LEFT DIGITAL SPEEDOMETER DURING ACTIVE GUIDANCE */}
      {isGuiding && (
        <div
          aria-label={t("speedometerLabel")}
          className="rm-hud-panel rm-hud-brackets pointer-events-none absolute bottom-44 left-3 z-20 min-w-[78px] px-3 py-2 text-center md:bottom-36 md:left-4"
        >
          <div data-testid="nav-speed-kmh" className="font-display text-4xl leading-none tracking-wide text-bone tabular-nums">
            {speedKmh}
          </div>
          <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ash">KM/H</div>
          <div className="mt-1.5 h-1 w-full bg-obsidian" aria-hidden>
            <div
              className="h-full bg-signal transition-[width] duration-150"
              style={{ width: `${Math.min(100, Math.round((Number(speedKmh) || 0) / 1.8))}%` }}
            />
          </div>
        </div>
      )}

      {/* TURN-BY-TURN STEP LIST DRAWER OVERLAY */}
      {stepsDrawerOpen && route && (
        <aside
          ref={stepsDrawerRef}
          aria-label={t("stepsDrawerLabel")}
          className="rm-sheet-enter absolute inset-x-3 bottom-40 top-32 z-30 mx-auto flex max-w-xl flex-col border border-line bg-obsidian/98 shadow-2xl backdrop-blur-md transition-transform duration-150 ease-out"
        >
          <div
            {...stepsSwipeHandlers}
            className="shrink-0 touch-none select-none border-b border-line bg-graphite"
          >
            <div className="flex justify-center pt-2 md:hidden" aria-hidden>
              <span className="h-1 w-10 bg-line" />
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="font-display text-xl tracking-wide text-bone">{t("stepsDrawerTitle")}</span>
              <button
                type="button"
                onClick={() => setStepsDrawerOpen(false)}
                aria-label={t("closeSteps")}
                className="rm-press flex min-h-9 min-w-9 cursor-pointer items-center justify-center border border-line bg-obsidian text-bone hover:border-signal"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </div>
          <ol className="flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
            {route.steps.slice(progress?.currentStepIndex ?? 0).map((step) => (
              <li key={step.index} className="flex items-center gap-3 px-4 py-3">
                <ManeuverIcon type={step.maneuverType} modifier={step.modifier} size={22} className="shrink-0 text-acid" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-bone">{formatStepInstruction(step)}</p>
                  {step.roadName && <p className="font-mono text-[11px] text-ash">{step.roadName}</p>}
                </div>
                <span className="shrink-0 font-mono text-xs text-ash tabular-nums">
                  {formatNavDistance(step.distanceM)}
                </span>
              </li>
            ))}
          </ol>
        </aside>
      )}

      {/* BOTTOM DOCK: ROUTE PREVIEW */}
      {phase === "preview" && destination && (
        <section
          aria-label={t("previewSectionLabel")}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-3 md:p-4"
        >
          <div className="rm-sheet-enter pointer-events-auto mx-auto max-w-2xl border border-line bg-graphite/95 shadow-2xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-signal">
                    {activeSessionTarget
                      ? t(
                          activeSessionTarget.source === "meeting_point"
                            ? "session.badgeMeetingPoint"
                            : "session.badgeVenue",
                        )
                      : t("destinationLabel")}
                  </span>
                  {activeSessionTarget && (
                    <Link
                      href={activeSessionTarget.backHref}
                      className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-ash underline hover:text-bone"
                    >
                      <ArrowLeft size={11} aria-hidden />
                      <span>{t("session.backToSession")}</span>
                    </Link>
                  )}
                </div>
                <h2 className="truncate font-display text-2xl tracking-wide text-bone">{destination.label}</h2>
              </div>
              <button
                type="button"
                onClick={handleCancelNavigation}
                aria-label={t("cancelAction")}
                className="flex min-h-10 min-w-10 shrink-0 items-center justify-center border border-line bg-obsidian text-ash hover:text-bone"
              >
                <X size={18} aria-hidden />
              </button>
            </div>

            {/* Vehicle mode & avoid tolls switcher inside preview */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
              <div className="flex border border-line bg-obsidian" role="group" aria-label={t("vehicleModeLabel")}>
                <button
                  type="button"
                  aria-pressed={vehicleMode === "motorcycle"}
                  onClick={() => handleVehicleModeChange("motorcycle")}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 px-2.5 font-mono text-xs uppercase tracking-wider",
                    vehicleMode === "motorcycle" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                  )}
                >
                  <Bike size={14} aria-hidden />
                  <span>{t("mode.motorcycle")}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={vehicleMode === "motor_scooter"}
                  onClick={() => handleVehicleModeChange("motor_scooter")}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 border-l border-line px-2.5 font-mono text-xs uppercase tracking-wider",
                    vehicleMode === "motor_scooter" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                  )}
                >
                  <Bike size={14} aria-hidden />
                  <span>{t("mode.motorScooter")}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={vehicleMode === "car"}
                  onClick={() => handleVehicleModeChange("car")}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 border-l border-line px-2.5 font-mono text-xs uppercase tracking-wider",
                    vehicleMode === "car" ? "bg-acid text-obsidian font-semibold" : "text-ash hover:text-bone",
                  )}
                >
                  <Car size={14} aria-hidden />
                  <span>{t("mode.car")}</span>
                </button>
              </div>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-mono text-xs text-bone">
                <input
                  type="checkbox"
                  checked={avoidTolls}
                  onChange={handleAvoidTollsToggle}
                  className="h-4 w-4 accent-signal"
                />
                <span>{t("avoidTolls")}</span>
              </label>
            </div>

            <div className="p-4">
              {!position && !routeLoading && !routeError && !gpsEnabled && (
                <div className="space-y-3 border border-line bg-obsidian p-3">
                  <p className="text-xs text-ash">{t("session.readyHint")}</p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      onClick={handleActivateGps}
                      className="inline-flex min-h-12 flex-1 touch-manipulation select-none items-center justify-center gap-2 border border-signal bg-signal px-5 font-display text-xl tracking-wider text-obsidian hover:bg-signal/90"
                    >
                      <NavIcon size={18} aria-hidden />
                      <span>{t("session.activateGpsAction")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelNavigation}
                      className="min-h-12 touch-manipulation select-none border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-wider text-ash hover:text-bone"
                    >
                      {t("cancelAction")}
                    </button>
                  </div>
                </div>
              )}

              {!position &&
                !routeLoading &&
                !routeError &&
                gpsEnabled &&
                (gpsState === "denied" ||
                  gpsState === "unsupported" ||
                  gpsState === "insecure" ||
                  gpsState === "lost") && (
                  <div role="alert" className="border border-signal bg-obsidian p-3 text-xs">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-signal" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-signal">{gpsBadge.text}</p>
                        <p className="mt-1 text-ash">
                          {gpsState === "denied"
                            ? t("gps.deniedHint")
                            : gpsState === "insecure"
                              ? t("gps.insecureHint")
                              : gpsState === "unsupported"
                                ? t("gps.unsupportedHint")
                                : t("gps.lostHint")}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {(gpsState === "denied" || gpsState === "lost") && (
                        <button
                          type="button"
                          onClick={handleRetryGps}
                          className="min-h-10 border border-signal bg-signal px-4 font-mono text-xs font-semibold uppercase tracking-wider text-obsidian"
                        >
                          {t("retryGps")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleCancelNavigation}
                        className="min-h-10 border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-wider text-bone"
                      >
                        {t("cancelAction")}
                      </button>
                    </div>
                  </div>
                )}

              {!position &&
                !routeLoading &&
                !routeError &&
                gpsEnabled &&
                (gpsState === "acquiring" || gpsState === "idle") && (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-3 border border-line bg-obsidian p-3 text-xs"
                  >
                    <div className="flex items-center gap-2 text-bone">
                      <Loader2 size={15} className="animate-spin text-acid" aria-hidden />
                      <span>{t("waitingGpsForRoute")}</span>
                    </div>
                  </div>
                )}

              {routeLoading && (
                <div role="status" className="flex items-center gap-2.5 py-3 font-mono text-xs uppercase tracking-wider text-bone">
                  <Loader2 size={16} className="animate-spin text-signal" aria-hidden />
                  <span>{t("calculatingRoute")}</span>
                </div>
              )}

              {!routeLoading && routeError && (
                <div role="alert" className="border border-signal bg-obsidian p-3">
                  <p className="text-sm font-semibold text-signal">{t(errorKeyForCode(routeError))}</p>
                  <div className="mt-3 flex gap-2">
                    {position && (
                      <button
                        type="button"
                        onClick={() => void requestPreviewRoute(position, destination, vehicleMode, avoidTolls)}
                        className="min-h-10 border border-signal bg-signal px-4 font-display text-base tracking-wide text-obsidian"
                      >
                        {t("retryRoute")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCancelNavigation}
                      className="min-h-10 border border-line bg-graphite px-4 font-mono text-xs uppercase tracking-wider text-bone"
                    >
                      {t("cancelAction")}
                    </button>
                  </div>
                </div>
              )}

              {!routeLoading && route && (
                <>
                  {route.avoidTolls && !route.tollAvoidanceEnforced && (
                    <div
                      role="alert"
                      className="mb-3 flex items-start gap-2 border border-signal bg-obsidian px-3 py-2 text-xs text-signal"
                    >
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
                      <span>{route.hasToll ? t("routeContainsTollWarning") : t("tollNotEnforcedWarning")}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 border border-line bg-obsidian p-3">
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("metricDistance")}</div>
                      <div data-testid="preview-distance" className="font-display text-3xl leading-tight text-bone tabular-nums">
                        {formatNavDistance(route.distanceM)}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("metricDuration")}</div>
                      <div data-testid="preview-duration" className="font-display text-3xl leading-tight text-acid tabular-nums">
                        {formatNavDuration(route.durationS)}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-widest text-ash">{t("metricEta")}</div>
                      <div data-testid="preview-eta" className="font-display text-3xl leading-tight text-bone tabular-nums">
                        {formatEtaClock(route.fetchedAtMs + Math.round(route.durationS * 1000))}
                      </div>
                    </div>
                  </div>

                  {/* Drive Telemetry opt-in & optional IMU sensor control */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-line bg-obsidian/80 px-3 py-2 text-xs">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs text-bone">
                      <input
                        type="checkbox"
                        checked={telemetryOptIn}
                        onChange={(e) => setTelemetryOptIn(e.target.checked)}
                        className="h-4 w-4 accent-acid"
                      />
                      <Gauge size={13} className="text-acid" aria-hidden />
                      <span>{tTel("recordToggle")}</span>
                    </label>
                    {telemetryOptIn && imuState === "idle" && (
                      <button
                        type="button"
                        onClick={() => void handleRequestImuPermission()}
                        className="border border-line bg-graphite px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-bone hover:border-acid"
                      >
                        {tTel("enableImuAction")}
                      </button>
                    )}
                    {telemetryOptIn && imuState !== "idle" && (
                      <span className="font-mono text-[10px] uppercase tracking-wider text-ash">
                        {tTel(`imuState.${imuState}`)}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleStartNavigation}
                      className="rm-press rm-chamfer-sm min-h-12 flex-1 cursor-pointer touch-manipulation select-none border border-acid bg-acid px-5 font-display text-2xl tracking-[0.08em] text-obsidian hover:bg-acid/90 hover:rm-glow-acid"
                    >
                      {t("startAction")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setStepsDrawerOpen((o) => !o)}
                      className="rm-press min-h-12 cursor-pointer touch-manipulation select-none border border-line bg-obsidian px-4 font-mono text-xs uppercase tracking-wider text-bone hover:border-signal"
                    >
                      {t("previewSteps", { n: route.steps.length })}
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelNavigation}
                      className="rm-press min-h-12 cursor-pointer touch-manipulation select-none border border-line bg-obsidian px-4 font-mono text-xs uppercase tracking-wider text-ash hover:text-bone"
                    >
                      {t("cancelAction")}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {/* BOTTOM DOCK: ACTIVE GUIDANCE TELEMETRY + STOP / FINISH / CANCEL CONTROLS */}
      {isGuiding && progress && route && (
        <section
          aria-label={t("telemetryDockLabel")}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-2.5 md:p-4"
        >
          <div className="rm-sheet-enter rm-hud-panel rm-hud-brackets pointer-events-auto mx-auto max-w-2xl backdrop-blur-md">
            <div className="grid grid-cols-3 divide-x divide-line border-b border-line bg-obsidian/70">
              <div className="px-3 py-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ash">{t("remainingDistance")}</div>
                <div data-testid="nav-remaining-distance" className="font-display text-3xl leading-tight text-bone tabular-nums">
                  {formatNavDistance(progress.remainingDistanceM)}
                </div>
              </div>
              <div className="px-3 py-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ash">{t("remainingDuration")}</div>
                <div data-testid="nav-remaining-duration" className="font-display text-3xl leading-tight text-acid tabular-nums">
                  {formatNavDuration(progress.remainingDurationS)}
                </div>
              </div>
              <div className="px-3 py-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ash">{t("metricEta")}</div>
                <div data-testid="nav-eta" className="font-display text-3xl leading-tight text-bone tabular-nums">
                  {formatEtaClock(progress.etaMs)}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-ash">
                <Sun size={12} className={wakeLockState === "active" ? "text-acid" : "text-ash"} aria-hidden />
                <span className="truncate">
                  {wakeLockState === "active"
                    ? t("wakeLock.active")
                    : wakeLockState === "unsupported"
                      ? t("wakeLock.unsupported")
                      : t("wakeLock.inactive")}
                </span>
                {telemetryRecording && (
                  <span
                    data-testid="nav-telemetry-recording-badge"
                    className="inline-flex shrink-0 items-center gap-1 border border-acid/60 bg-acid/10 px-1.5 py-0.5 text-[9px] text-acid"
                  >
                    <Gauge size={10} aria-hidden />
                    <span>{tTel("recShort", { dist: formatDriveDistance(telemetryDistanceM) })}</span>
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                {isApproachingDestination ? (
                  <button
                    type="button"
                    onClick={handleFinishDrive}
                    data-testid="nav-finish-drive"
                    className="rm-press rm-chamfer-sm inline-flex min-h-11 cursor-pointer touch-manipulation select-none items-center gap-1.5 border border-acid bg-acid px-4 font-display text-lg tracking-[0.08em] text-obsidian hover:bg-acid/90 hover:rm-glow-acid"
                  >
                    <CheckCircle2 size={15} aria-hidden />
                    <span>{tTel("finishAction")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopGuidance}
                    className="rm-press inline-flex min-h-11 cursor-pointer touch-manipulation select-none items-center gap-1.5 border border-line bg-obsidian px-3.5 font-mono text-xs uppercase tracking-wider text-bone hover:border-signal"
                  >
                    <Square size={12} aria-hidden />
                    <span>{t("stopAction")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCancelNavigation}
                  className="rm-press rm-chamfer-sm inline-flex min-h-11 cursor-pointer touch-manipulation select-none items-center gap-1.5 border border-signal bg-signal px-4 font-display text-base tracking-[0.08em] text-obsidian hover:bg-signal/90 hover:rm-glow-signal"
                >
                  <X size={14} aria-hidden />
                  <span>{t("cancelAction")}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* BOTTOM DOCK: ARRIVAL CONFIRMATION (Finish is ALWAYS explicitly user-triggered, never automatic) */}
      {phase === "arrived" && destination && (
        <section
          aria-label={t("arrivedTitle")}
          role="status"
          aria-live="assertive"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-3 md:p-4"
        >
          <div className="rm-sheet-enter rm-hud-panel rm-hud-brackets rm-hud-brackets-acid pointer-events-auto mx-auto max-w-xl border-2 border-acid p-4 backdrop-blur-md">
            <div className="flex items-center gap-3">
              <div className="rm-chamfer-sm flex h-12 w-12 shrink-0 items-center justify-center bg-acid text-obsidian rm-glow-acid">
                <Flag size={26} strokeWidth={2.5} aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-display text-3xl leading-none tracking-[0.06em] text-acid">{t("arrivedTitle")}</p>
                <p className="mt-1 truncate text-sm text-bone">{destination.label}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {telemetryRecording ? (
                <>
                  <button
                    type="button"
                    onClick={handleFinishDrive}
                    data-testid="nav-finish-drive"
                    className="rm-press rm-chamfer-sm inline-flex min-h-11 cursor-pointer items-center gap-2 border border-acid bg-acid px-5 font-display text-xl tracking-[0.08em] text-obsidian hover:bg-acid/90 hover:rm-glow-acid"
                  >
                    <CheckCircle2 size={18} aria-hidden />
                    <span>{tTel("finishAndSaveAction")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelNavigation}
                    className="rm-press min-h-11 cursor-pointer border border-line bg-obsidian px-4 font-mono text-xs uppercase tracking-wider text-ash hover:text-bone"
                  >
                    {t("doneAction")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelNavigation}
                  className="rm-press rm-chamfer-sm min-h-11 cursor-pointer border border-acid bg-acid px-6 font-display text-xl tracking-[0.08em] text-obsidian hover:bg-acid/90 hover:rm-glow-acid"
                >
                  {t("doneAction")}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* DRIVE TELEMETRY FINAL SUMMARY MODAL */}
      {driveSummary && (
        <DriveSummaryModal
          summary={driveSummary}
          saving={driveSaving}
          savedDriveId={savedDriveId}
          saveError={driveSaveError}
          onSave={() => void persistDriveSummary(driveSummary)}
          onClose={() => {
            setDriveSummary(null);
            setSavedDriveId(null);
            setDriveSaveError(null);
          }}
        />
      )}
    </div>
  );
}
