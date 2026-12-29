"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Flag, Gauge, RefreshCw, ShieldAlert, Square, Timer, WifiOff } from "lucide-react";
import { StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { cn } from "@/lib/cn";
import {
  requestScreenWakeLock,
  startForegroundGps,
  startMotionCollector,
  type ForegroundGpsHandle,
  type MotionCollectorHandle,
  type WakeLockHandle,
} from "./capture";
import { createTimingRpcClient, type TimingRpcClient } from "./client";
import { calibrateClock, effectiveCutoffMs, type ClockCalibration } from "./clock";
import { GPS_DROPOUT_MS, LapTimingEngine, type EngineSnapshot, type TimingWarning } from "./engine";
import { mapTimingError, rejectionReasonKey } from "./errors";
import { LapUploadQueue } from "./queue";
import {
  formatDeltaMs,
  formatLapMs,
  formatLiveMs,
  type CompatibleVehicle,
  type GpsQuality,
  type LapVerdict,
  type PersonalLap,
  type QueuedLapPacket,
  type RaceSessionConfig,
  type TimingRunPhase,
} from "./types";

export const HOLD_TO_STOP_MS = 1500;

type RunLapEntry = {
  idempotencyKey: string;
  lapIndex: number;
  provisionalLapMs: number;
  status: "pending" | "valid" | "rejected" | "failed";
  serverLapMs: number | null;
  rejectionReasons: string[];
};

export type RaceTimingHudProps = {
  config: RaceSessionConfig;
  vehicles: CompatibleVehicle[];
  initialLaps?: PersonalLap[];
  rpcClient?: TimingRpcClient;
  uploadQueue?: LapUploadQueue;
  gpsStarter?: typeof startForegroundGps;
  wakeLockRequester?: typeof requestScreenWakeLock;
  motionStarter?: typeof startMotionCollector;
};

/**
 * Passive zero-touch OLED dark closed-circuit lap timing HUD (ADR 0019 §3, §4, §9, §10, §11).
 * - Explicit rider opt-in (online pre-grid arming).
 * - Foreground GPS only, no background tracking, no moving map.
 * - Motion-locked controls (> 10 km/h) + stationary 1.5 s hold-to-stop gesture.
 * - Automatic GPS termination at session cutoff or >= 15 s sustained venue-boundary exit.
 * - Continuous Start/Finish session clock + automatic lap rollover.
 * - Temporary IndexedDB queue for offline completed lap packets with immediate purge on ack/expiry.
 */
export function RaceTimingHud({
  config,
  vehicles,
  initialLaps = [],
  rpcClient,
  uploadQueue,
  gpsStarter = startForegroundGps,
  wakeLockRequester = requestScreenWakeLock,
  motionStarter = startMotionCollector,
}: RaceTimingHudProps) {
  const t = useTranslations();
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const client = useMemo(() => rpcClient ?? createTimingRpcClient(), [rpcClient]);
  const queue = useMemo(() => uploadQueue ?? new LapUploadQueue(), [uploadQueue]);

  const engineRef = useRef<LapTimingEngine | null>(null);
  const gpsRef = useRef<ForegroundGpsHandle | null>(null);
  const wakeRef = useRef<WakeLockHandle | null>(null);
  const motionRef = useRef<MotionCollectorHandle | null>(null);
  const calRef = useRef<ClockCalibration | null>(null);
  const armMonoRef = useRef<number>(0);
  const runIdRef = useRef<string | null>(null);
  const lastFixWallMonoRef = useRef<number | null>(null);
  const autoStoppingRef = useRef<boolean>(false);
  const flushingRef = useRef<boolean>(false);
  const flushQueuedForceRef = useRef<boolean | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdStartRef = useRef<number | null>(null);
  const loadedMountSessionRef = useRef<string | null>(null);

  const [selectedVehicleId, setSelectedVehicleId] = useState<string>("");
  const [phase, setPhase] = useState<TimingRunPhase>("ready");
  const [runId, setRunId] = useState<string | null>(null);
  const [gpsQuality, setGpsQuality] = useState<GpsQuality>("idle");
  const [lastAccuracyM, setLastAccuracyM] = useState<number | null>(null);
  const [warning, setWarning] = useState<TimingWarning | null>(null);
  const [wakeWarning, setWakeWarning] = useState<"unsupported" | "denied" | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [outsideVenueStopped, setOutsideVenueStopped] = useState<boolean>(false);
  const [expiredNoticeCount, setExpiredNoticeCount] = useState<number>(0);

  const [isMoving, setIsMoving] = useState(false);
  const [currentLapNumber, setCurrentLapNumber] = useState(0);
  const [firstCrossingMonoMs, setFirstCrossingMonoMs] = useState<number | null>(null);
  const [currentLapStartMonoMs, setCurrentLapStartMonoMs] = useState<number | null>(null);
  const [displayNowMonoMs, setDisplayNowMonoMs] = useState<number>(0);

  const [runLaps, setRunLaps] = useState<RunLapEntry[]>([]);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [stopping, setStopping] = useState<boolean>(false);
  const [holdProgress, setHoldProgress] = useState<number>(0);

  const cutoffMs = useMemo(
    () => effectiveCutoffMs(config.session_ends_at, config.closed_at),
    [config.session_ends_at, config.closed_at],
  );

  // Authoritative best & last lap computed from server verdicts (falling back to provisional only while pending).
  const { bestLapMs, previousLapMs, validCount } = useMemo(() => {
    const validServer = runLaps
      .filter((l) => l.status === "valid" && l.serverLapMs !== null)
      .map((l) => l.serverLapMs as number);
    const prevValidInitial = initialLaps
      .filter((l) => l.validation_status === "valid")
      .map((l) => l.server_lap_ms);
    const allValid = [...validServer, ...prevValidInitial];
    const best = allValid.length > 0 ? Math.min(...allValid) : null;
    const latest = runLaps[0];
    const prev = latest ? (latest.serverLapMs ?? latest.provisionalLapMs) : (initialLaps[0]?.server_lap_ms ?? null);
    return { bestLapMs: best, previousLapMs: prev, validCount: allValid.length };
  }, [runLaps, initialLaps]);

  const applyVerdict = useCallback((packet: QueuedLapPacket, verdict: LapVerdict) => {
    setRunLaps((prev) => {
      const exists = prev.some((l) => l.idempotencyKey === packet.idempotencyKey);
      if (exists) {
        return prev.map((l) =>
          l.idempotencyKey === packet.idempotencyKey
            ? {
                ...l,
                status: verdict.validation_status,
                serverLapMs: verdict.server_lap_ms,
                rejectionReasons: verdict.rejection_reasons,
              }
            : l,
        );
      }
      // Pre-reload queued packet acknowledged on mount: surface immediately in HUD list (MEDIUM-5)
      return [
        {
          idempotencyKey: packet.idempotencyKey,
          lapIndex: verdict.lap_number,
          provisionalLapMs: packet.provisionalLapMs,
          status: verdict.validation_status,
          serverLapMs: verdict.server_lap_ms,
          rejectionReasons: verdict.rejection_reasons,
        },
        ...prev,
      ];
    });
  }, []);

  const flushPendingQueue = useCallback(
    async (forceRetry = false) => {
      if (flushingRef.current) {
        flushQueuedForceRef.current = Boolean(flushQueuedForceRef.current) || forceRetry;
        return;
      }
      flushingRef.current = true;
      setSyncing(true);
      try {
        // Ensure server-calibrated time before running expiry purge (prevents premature purge on skewed clocks)
        if (!calRef.current) {
          try {
            calRef.current = await calibrateClock(() => client.getTimingClock(), undefined, 1);
          } catch {
            const pending = await queue.listPending();
            const forSession = pending.filter((p) => p.sessionId === config.session_id);
            setPendingCount(forSession.length);
            return;
          }
        }

        const mono = typeof performance !== "undefined" ? performance.now() : Date.now();
        const serverNow = calRef.current.estimateServerMs(mono);
        const report = await queue.flush(
          async (packet) => {
            const res = await client.submitLapAttempt({
              runId: packet.runId,
              idempotencyKey: packet.idempotencyKey,
              fixes: packet.fixes,
              motionSummary: packet.motionSummary,
            });
            return res.ok
              ? { ok: true, verdict: res.data }
              : { ok: false, error: res.error, transient: res.transient };
          },
          serverNow,
          mono,
          forceRetry,
        );

        for (const item of report.acknowledged) {
          applyVerdict(item.packet, item.verdict);
        }
        if (report.acknowledged.length > 0) {
          routerRef.current.refresh();
        }
        for (const item of report.permanentlyFailed) {
          setRunLaps((prev) =>
            prev.map((l) =>
              l.idempotencyKey === item.packet.idempotencyKey ? { ...l, status: "failed" } : l,
            ),
          );
          setErrorKey(mapTimingError(item.error));
        }
        if (report.expiredPurged.length > 0) {
          setExpiredNoticeCount((n) => n + report.expiredPurged.length);
          const expiredKeys = new Set(report.expiredPurged.map((p) => p.idempotencyKey));
          setRunLaps((prev) =>
            prev.map((l) => (expiredKeys.has(l.idempotencyKey) ? { ...l, status: "failed" } : l)),
          );
        }
        setPendingCount(report.remainingCount);
      } finally {
        setSyncing(false);
        flushingRef.current = false;
        if (flushQueuedForceRef.current !== null) {
          const nextForce = flushQueuedForceRef.current;
          flushQueuedForceRef.current = null;
          void flushPendingQueue(nextForce);
        }
      }
    },
    [applyVerdict, client, config.session_id, queue],
  );

  const cancelHoldToStop = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    setHoldProgress(0);
  }, []);

  const stopHardware = useCallback(async () => {
    cancelHoldToStop();
    gpsRef.current?.stop();
    gpsRef.current = null;
    motionRef.current?.stop();
    motionRef.current = null;
    if (wakeRef.current) {
      await wakeRef.current.release();
      wakeRef.current = null;
    }
  }, [cancelHoldToStop]);

  // Clear any pending hold timer if movement starts or run leaves active phase (without sync setState in effect)
  const isMovingRef = useRef(false);
  useEffect(() => {
    isMovingRef.current = isMoving;
    if (isMoving || (phase !== "armed" && phase !== "running" && phase !== "paused")) {
      if (holdTimerRef.current !== null) {
        clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      holdStartRef.current = null;
    }
  }, [isMoving, phase]);

  // Cleanup hardware handles on unmount
  useEffect(() => {
    return () => {
      void stopHardware();
    };
  }, [stopHardware]);

  // 10 Hz passive live timer tick while running/armed + automatic GPS hardware cutoff & GPS-loss speed decay
  useEffect(() => {
    if (phase !== "running" && phase !== "armed" && phase !== "paused") return;
    const id = setInterval(() => {
      const mono = typeof performance !== "undefined" ? performance.now() : Date.now();
      const serverNow = calRef.current ? calRef.current.estimateServerMs(mono) : Date.now();
      if (serverNow >= cutoffMs) {
        void stopHardware();
        engineRef.current?.complete();
        setPhase("completed");
        setIsMoving(false);
        return;
      }
      // If GPS stops delivering fixes for > 5 s (e.g. covered pit garage), unlock motion lock so rider is never trapped (HIGH-5)
      if (lastFixWallMonoRef.current !== null && mono - lastFixWallMonoRef.current > GPS_DROPOUT_MS) {
        setIsMoving(false);
      }
      if (phase === "running") {
        setDisplayNowMonoMs(Math.max(0, mono - armMonoRef.current));
      }
    }, 100);
    return () => clearInterval(id);
  }, [phase, cutoffMs, stopHardware]);

  // Background queue flush on reconnect and every 10 seconds while packets remain
  useEffect(() => {
    const onOnline = () => {
      void flushPendingQueue(true);
    };
    window.addEventListener("online", onOnline);
    const id = setInterval(() => {
      if (pendingCount > 0) void flushPendingQueue(false);
    }, 10_000);
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(id);
    };
  }, [flushPendingQueue, pendingCount]);

  // Load any previously queued packets for this session once on mount
  useEffect(() => {
    if (loadedMountSessionRef.current === config.session_id) return;
    loadedMountSessionRef.current = config.session_id;
    void (async () => {
      const pending = await queue.listPending();
      const forSession = pending.filter((p) => p.sessionId === config.session_id);
      if (forSession.length > 0) {
        setPendingCount(forSession.length);
        void flushPendingQueue(true);
      }
    })();
  }, [config.session_id, flushPendingQueue, queue]);

  const applyEngineSnapshot = useCallback((snap: EngineSnapshot) => {
    if (snap.isMoving) cancelHoldToStop();
    setIsMoving(snap.isMoving);
    setLastAccuracyM(snap.lastAccuracyM);
    setGpsQuality(snap.gpsQuality);
    setWarning(snap.warning);
    setCurrentLapNumber(snap.currentLapNumber);
    setFirstCrossingMonoMs(snap.firstCrossingMonoMs);
    setCurrentLapStartMonoMs(snap.currentLapStartMonoMs);
    if (snap.state === "running") setPhase("running");
    else if (snap.state === "paused") setPhase("paused");
    else if (snap.state === "armed") setPhase("armed");
  }, [cancelHoldToStop]);

  const handleStopTiming = useCallback(async () => {
    if (isMovingRef.current || stopping) return;
    setStopping(true);
    try {
      await stopHardware();
      engineRef.current?.complete();
      setPhase("completed");
      setIsMoving(false);
      if (runIdRef.current) {
        const res = await client.finishRaceRun(runIdRef.current);
        if (!res.ok) {
          setErrorKey(mapTimingError(res.error));
        }
      }
      await flushPendingQueue(true);
    } finally {
      setStopping(false);
    }
  }, [client, flushPendingQueue, stopHardware, stopping]);

  const startHoldToStop = useCallback(() => {
    if (isMovingRef.current || stopping || holdStartRef.current !== null) return;
    const started = Date.now();
    holdStartRef.current = started;
    setHoldProgress(1);
    holdTimerRef.current = setInterval(() => {
      if (holdStartRef.current === null || isMovingRef.current) {
        cancelHoldToStop();
        return;
      }
      const elapsed = Date.now() - holdStartRef.current;
      const pct = Math.min(100, Math.round((elapsed / HOLD_TO_STOP_MS) * 100));
      setHoldProgress(pct);
      if (elapsed >= HOLD_TO_STOP_MS) {
        cancelHoldToStop();
        void handleStopTiming();
      }
    }, 50);
  }, [cancelHoldToStop, handleStopTiming, stopping]);

  const handleArmTiming = async () => {
    if (!config.session_id) {
      setErrorKey("timing.err.sessionDeleted");
      return;
    }
    setPhase("arming");
    setErrorKey(null);
    setWakeWarning(null);
    setOutsideVenueStopped(false);
    autoStoppingRef.current = false;
    lastFixWallMonoRef.current = null;

    try {
      calRef.current = await calibrateClock(() => client.getTimingClock());
    } catch {
      setPhase("error");
      setErrorKey("timing.err.clockFailed");
      return;
    }

    const startRes = await client.startRaceRun(config.session_id, selectedVehicleId || null);
    if (!startRes.ok) {
      setPhase("error");
      setErrorKey(mapTimingError(startRes.error));
      return;
    }

    const activeRunId = startRes.data.run_id;
    runIdRef.current = activeRunId;
    setRunId(activeRunId);
    armMonoRef.current = typeof performance !== "undefined" ? performance.now() : Date.now();
    setDisplayNowMonoMs(0);
    setRunLaps([]);

    const engine = new LapTimingEngine(config);
    engineRef.current = engine;
    setPhase("armed");
    setGpsQuality("acquiring");

    const wake = await wakeLockRequester();
    wakeRef.current = wake;
    if (!wake.supported) setWakeWarning("unsupported");
    else if (!wake.active) setWakeWarning("denied");

    motionRef.current = motionStarter();

    gpsRef.current = gpsStarter({
      armMonoMs: armMonoRef.current,
      onFix: (fix) => {
        lastFixWallMonoRef.current = typeof performance !== "undefined" ? performance.now() : Date.now();
        setDisplayNowMonoMs(fix.t_mono_ms);
        const result = engine.processFix(fix);
        applyEngineSnapshot(result.snapshot);

        if (result.completedLap) {
          const lap = result.completedLap;
          const motionSummary = motionRef.current?.drainSummary() ?? null;
          setRunLaps((prev) => [
            {
              idempotencyKey: lap.idempotencyKey,
              lapIndex: lap.lapIndex,
              provisionalLapMs: lap.provisionalLapMs,
              status: "pending",
              serverLapMs: null,
              rejectionReasons: [],
            },
            ...prev,
          ]);
          const monoNow = typeof performance !== "undefined" ? performance.now() : Date.now();
          const serverNow = calRef.current ? calRef.current.estimateServerMs(monoNow) : Date.now();
          void (async () => {
            await queue.enqueue({
              runId: activeRunId,
              configId: config.config_id,
              sessionId: config.session_id!,
              idempotencyKey: lap.idempotencyKey,
              lapIndex: lap.lapIndex,
              provisionalLapMs: lap.provisionalLapMs,
              fixes: lap.fixes,
              motionSummary,
              capturedAtMs: serverNow,
              cutoffAtMs: cutoffMs,
            });
            setPendingCount((c) => c + 1);
            await flushPendingQueue(true);
          })();
        }

        // ADR 0019 §3 & §9: sustained >= 15 s exit outside approved venue boundary immediately stops foreground GPS (HIGH-3)
        if (result.outsideVenueExceeded && !autoStoppingRef.current) {
          autoStoppingRef.current = true;
          setOutsideVenueStopped(true);
          void (async () => {
            await stopHardware();
            engine.complete();
            setPhase("completed");
            setIsMoving(false);
            if (runIdRef.current) {
              await client.finishRaceRun(runIdRef.current);
            }
            await flushPendingQueue(true);
          })();
        }
      },
      onQualityError: (q) => {
        if (q === "lost") {
          const snap = engine.markGpsLost();
          applyEngineSnapshot(snap);
          return;
        }
        setGpsQuality(q);
        if (q === "denied" || q === "unsupported" || q === "insecure") {
          setIsMoving(false);
          setPhase("error");
          void stopHardware();
        }
      },
      onVisibilityChange: (hidden) => {
        if (hidden) {
          const snap = engine.markPausedForBackground();
          applyEngineSnapshot(snap);
        } else {
          const snap = engine.resumeFromBackground();
          applyEngineSnapshot(snap);
          // Re-acquire Wake Lock upon foreground resume
          void (async () => {
            const w = await wakeLockRequester();
            wakeRef.current = w;
          })();
        }
      },
    });
  };

  const sessionElapsedMs =
    firstCrossingMonoMs !== null ? Math.max(0, displayNowMonoMs - firstCrossingMonoMs) : 0;
  const currentLapElapsedMs =
    currentLapStartMonoMs !== null ? Math.max(0, displayNowMonoMs - currentLapStartMonoMs) : 0;

  const isActiveRun = phase === "armed" || phase === "running" || phase === "paused";
  const gpsLabel =
    gpsQuality === "locked" || gpsQuality === "weak"
      ? t(`timing.gps.${gpsQuality}`, { m: Math.round(lastAccuracyM ?? 0) })
      : t(`timing.gps.${gpsQuality}`);

  return (
    <section
      aria-label={t("timing.title")}
      data-testid="race-timing-hud"
      className="space-y-4 border border-line bg-obsidian p-4 text-bone"
    >
      {/* Header & verification badge */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Timer size={18} className="text-acid" aria-hidden />
            <h2 className="font-display text-3xl leading-none tracking-wide">{t("timing.title")}</h2>
            <span
              data-testid="timing-phase-badge"
              className={cn(
                "border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest",
                phase === "running"
                  ? "border-acid bg-acid text-obsidian"
                  : phase === "armed"
                    ? "border-acid text-acid"
                    : phase === "paused" || phase === "error"
                      ? "border-signal text-signal"
                      : "border-line text-ash",
              )}
            >
              {t(`timing.state.${phase}`)}
            </span>
          </div>
          <p className="font-mono text-xs text-ash">
            {t("timing.hud.snapshotMeta", {
              venue: config.venue_name,
              track: config.track_name,
              length: Math.round(config.layout_length_m),
            })}
          </p>
        </div>
        <VerificationBadge label={t("timing.provisionalBadge")} />
      </div>

      {/* Pre-grid setup (ready / completed / error) */}
      {!isActiveRun && (
        <div className="space-y-3">
          <div role="note" className="space-y-1 border border-line bg-graphite/70 p-3 text-xs text-ash">
            <p className="font-semibold text-bone">{t("timing.safetyNote")}</p>
            <p>{t("timing.provisionalNote")}</p>
          </div>

          <label className="block space-y-1">
            <TechLabel>{t("timing.vehicleLabel")}</TechLabel>
            <select
              value={selectedVehicleId}
              onChange={(e) => setSelectedVehicleId(e.target.value)}
              disabled={phase === "arming"}
              className="min-h-11 w-full border border-line bg-graphite px-3 font-mono text-sm text-bone"
            >
              <option value="">{t("timing.vehicleNone")}</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handleArmTiming}
            disabled={phase === "arming"}
            data-testid="arm-timing-btn"
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 border border-acid bg-acid px-4 font-display text-2xl tracking-wider text-obsidian disabled:opacity-40"
          >
            <Flag size={18} aria-hidden />
            {phase === "arming" ? t("timing.arming") : t("timing.arm")}
          </button>
        </div>
      )}

      {/* Active OLED Dark Passive HUD (armed / running / paused) */}
      {isActiveRun && (
        <div className="space-y-4">
          {/* GPS quality & Wake Lock telemetry strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite px-3 py-2 font-mono text-xs">
            <span
              data-testid="gps-quality-indicator"
              className={cn(
                "flex items-center gap-1.5",
                gpsQuality === "locked"
                  ? "text-acid"
                  : gpsQuality === "weak" || gpsQuality === "acquiring"
                    ? "text-bone"
                    : "text-signal",
              )}
            >
              <Gauge size={14} aria-hidden />
              {gpsLabel}
            </span>
            <TechLabel>{t("timing.noMapNote")}</TechLabel>
          </div>

          {wakeWarning && (
            <p role="status" className="flex items-start gap-2 border border-signal bg-graphite p-2.5 text-xs text-signal">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden />
              <span>{t(wakeWarning === "unsupported" ? "timing.wakeLockUnsupported" : "timing.wakeLockDenied")}</span>
            </p>
          )}

          {warning && (
            <p role="alert" data-testid="timing-warning" className="flex items-start gap-2 border border-signal bg-graphite p-2.5 text-xs text-signal">
              <ShieldAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
              <span>{t(`timing.warn.${warning}`)}</span>
            </p>
          )}

          {/* Primary passive lap display */}
          <div className="border border-line bg-black p-5 text-center">
            {phase === "armed" ? (
              <div className="space-y-2 py-4">
                <p className="font-display text-3xl tracking-wide text-acid">{t("timing.state.armed")}</p>
                <p className="text-sm text-ash">{t("timing.hud.waitingStart")}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between font-mono text-xs text-ash">
                  <span>{t("timing.hud.lapCount", { n: Math.max(1, currentLapNumber) })}</span>
                  <span>
                    {t("timing.hud.sessionTimer")}: {formatLiveMs(sessionElapsedMs)}
                  </span>
                </div>
                <p
                  data-testid="live-lap-timer"
                  className="font-mono text-5xl font-bold tracking-tight tabular-nums text-bone sm:text-6xl"
                >
                  {formatLiveMs(currentLapElapsedMs)}
                </p>
                <TechLabel>{t("timing.hud.currentLap")}</TechLabel>
              </div>
            )}
          </div>

          {/* Previous / Best / Count grid */}
          <div className="grid grid-cols-3 gap-2">
            <div className="border border-line bg-graphite p-3">
              <TechLabel>{t("timing.hud.previousLap")}</TechLabel>
              <p data-testid="previous-lap-value" className="mt-1 font-mono text-lg font-semibold tabular-nums text-bone">
                {formatLapMs(previousLapMs)}
              </p>
            </div>
            <div className="border border-line bg-graphite p-3">
              <TechLabel>{t("timing.hud.bestLap")}</TechLabel>
              <p data-testid="best-lap-value" className="mt-1 font-mono text-lg font-semibold tabular-nums text-acid">
                {formatLapMs(bestLapMs)}
              </p>
            </div>
            <div className="border border-line bg-graphite p-3">
              <TechLabel>{t("timing.hud.completedCount")}</TechLabel>
              <p data-testid="lap-count-value" className="mt-1 font-mono text-lg font-semibold tabular-nums text-bone">
                {runLaps.length} ({validCount})
              </p>
            </div>
          </div>

          {/* Stationary-only 1.5 s hold-to-stop control (ADR 0019 §11 Rule 4) */}
          <div className="space-y-2">
            {isMoving && (
              <p role="status" data-testid="motion-lock-banner" className="font-mono text-xs text-signal">
                {t("timing.movingLocked")}
              </p>
            )}
            <button
              type="button"
              disabled={isMoving || stopping}
              data-testid="stop-timing-btn"
              onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                startHoldToStop();
              }}
              onPointerUp={cancelHoldToStop}
              onPointerLeave={cancelHoldToStop}
              onPointerCancel={cancelHoldToStop}
              onBlur={cancelHoldToStop}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                  e.preventDefault();
                  startHoldToStop();
                }
              }}
              onKeyUp={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  cancelHoldToStop();
                }
              }}
              className="relative inline-flex min-h-12 w-full select-none items-center justify-center gap-2 overflow-hidden border border-signal px-4 font-display text-xl tracking-wide text-signal disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-0 bg-signal/25 transition-[width] duration-75"
                style={{ width: `${holdProgress}%` }}
              />
              <span
                role="progressbar"
                aria-label={t("timing.holdToStop")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={holdProgress}
                className="sr-only"
              />
              <Square size={16} className="relative z-10" aria-hidden />
              <span className="relative z-10">
                {stopping
                  ? t("timing.stopping")
                  : holdProgress > 0
                    ? t("timing.holdingToStop")
                    : t("timing.holdToStop")}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Error & offline sync notices */}
      {outsideVenueStopped && (
        <p role="alert" data-testid="outside-venue-stopped" className="border border-signal bg-graphite p-3 text-sm text-signal">
          {t("timing.outsideVenueStopped")}
        </p>
      )}

      {errorKey && (
        <p role="alert" data-testid="timing-error" className="border border-signal bg-graphite p-3 text-sm text-signal">
          {t(errorKey)}
        </p>
      )}

      {expiredNoticeCount > 0 && (
        <p role="status" className="border border-signal bg-graphite p-3 text-xs text-signal">
          {t("timing.syncExpired", { n: expiredNoticeCount })}
        </p>
      )}

      {pendingCount > 0 && (
        <div
          role="status"
          data-testid="offline-queue-banner"
          className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite p-3"
        >
          <span className="flex items-center gap-2 font-mono text-xs text-bone">
            <WifiOff size={14} className="text-signal" aria-hidden />
            {t("timing.pendingQueue", { n: pendingCount })}
          </span>
          <button
            type="button"
            onClick={() => void flushPendingQueue(true)}
            disabled={syncing}
            className="inline-flex min-h-10 items-center gap-1.5 border border-line px-3 font-mono text-xs uppercase tracking-widest text-bone disabled:opacity-40"
          >
            <RefreshCw size={13} aria-hidden />
            {t("timing.syncNow")}
          </button>
        </div>
      )}

      {/* Recent laps in this run */}
      {runLaps.length > 0 && (
        <div className="space-y-2 border-t border-line pt-3">
          <TechLabel>{t("timing.hud.recentLaps")}</TechLabel>
          <ul className="space-y-2" data-testid="run-laps-list">
            {runLaps.map((lap) => {
              const shownMs = lap.serverLapMs ?? lap.provisionalLapMs;
              const delta =
                lap.status === "valid" && bestLapMs !== null && lap.serverLapMs !== null && lap.serverLapMs !== bestLapMs
                  ? formatDeltaMs(lap.serverLapMs - bestLapMs)
                  : null;
              return (
                <li
                  key={lap.idempotencyKey}
                  className="space-y-1 border border-line bg-graphite/60 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-ash">#{lap.lapIndex}</span>
                      {lap.status === "valid" ? (
                        <StatusPill>{t("timing.hud.valid")}</StatusPill>
                      ) : lap.status === "pending" ? (
                        <VerificationBadge label={t("timing.hud.pendingServer")} />
                      ) : (
                        <span className="border border-signal px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest text-signal">
                          {t("timing.hud.rejected")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 font-mono text-sm tabular-nums">
                      {delta && <span className="text-xs text-ash">{delta}</span>}
                      <span className={lap.status === "valid" ? "text-acid" : "text-bone"}>
                        {formatLapMs(shownMs)}
                      </span>
                    </div>
                  </div>
                  {lap.status === "rejected" && lap.rejectionReasons.length > 0 && (
                    <ul className="space-y-0.5 pl-4 text-xs text-signal">
                      {lap.rejectionReasons.map((r) => (
                        <li key={r}>{t(rejectionReasonKey(r))}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Link to dedicated anonymous results board */}
      {config.session_id && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {runId && <TechLabel>RUN {runId.slice(0, 8)}</TechLabel>}
          <Link
            href={`/sessions/results/${config.session_id}`}
            className="inline-flex min-h-11 items-center font-mono text-xs uppercase tracking-widest text-signal underline"
          >
            {t("timing.hud.viewResults")}
          </Link>
        </div>
      )}
    </section>
  );
}
