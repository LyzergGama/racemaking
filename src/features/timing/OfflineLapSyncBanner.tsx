"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefreshCw, WifiOff } from "lucide-react";
import { createTimingRpcClient, type TimingRpcClient } from "./client";
import { calibrateClock, type ClockCalibration } from "./clock";
import { mapTimingError } from "./errors";
import { LapUploadQueue } from "./queue";

/**
 * Zero-private-data client banner mounted on /sessions/results/[id] and /sessions/laps
 * so completed pre-cutoff laps queued while offline continue syncing during the 30-minute
 * delayed upload window even after strict private access expires at ends_at (ADR 0019 §9).
 */
export function OfflineLapSyncBanner({
  sessionId,
  rpcClient,
  uploadQueue,
}: {
  sessionId?: string;
  rpcClient?: TimingRpcClient;
  uploadQueue?: LapUploadQueue;
}) {
  const t = useTranslations();
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);
  const client = useMemo(() => rpcClient ?? createTimingRpcClient(), [rpcClient]);
  const queue = useMemo(() => uploadQueue ?? new LapUploadQueue(), [uploadQueue]);
  const calRef = useRef<ClockCalibration | null>(null);
  const flushingRef = useRef(false);

  const [pendingCount, setPendingCount] = useState(0);
  const [expiredCount, setExpiredCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const flush = useCallback(
    async (forceRetry = false) => {
      if (flushingRef.current) return;
      flushingRef.current = true;
      try {
        const all = await queue.listPending();
        const relevant = sessionId ? all.filter((p) => p.sessionId === sessionId) : all;
        if (relevant.length === 0) {
          setPendingCount(0);
          return;
        }

        // Calibrate against server clock before running expiry purge so skewed device wall clocks
        // can never prematurely delete valid offline laps before upload is even attempted (HIGH-5).
        if (!calRef.current) {
          try {
            calRef.current = await calibrateClock(() => client.getTimingClock(), undefined, 1);
          } catch {
            setPendingCount(relevant.length);
            return;
          }
        }

        setSyncing(true);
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
        if (report.expiredPurged.length > 0) {
          setExpiredCount((n) => n + report.expiredPurged.length);
        }
        if (report.permanentlyFailed.length > 0) {
          setErrorKey(mapTimingError(report.permanentlyFailed[0].error));
        }
        const after = await queue.listPending();
        const afterRelevant = sessionId ? after.filter((p) => p.sessionId === sessionId) : after;
        setPendingCount(afterRelevant.length);
        if (report.acknowledged.length > 0) {
          routerRef.current.refresh();
        }
      } finally {
        setSyncing(false);
        flushingRef.current = false;
      }
    },
    [client, queue, sessionId],
  );

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) void flush(true);
    }, 0);
    const onOnline = () => void flush(true);
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [flush]);

  if (pendingCount === 0 && expiredCount === 0 && !errorKey) return null;

  return (
    <div className="space-y-2" data-testid="offline-lap-sync-banner">
      {pendingCount > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite p-3">
          <span className="flex items-center gap-2 font-mono text-xs text-bone">
            <WifiOff size={14} className="text-signal" aria-hidden />
            {t("timing.pendingQueue", { n: pendingCount })}
          </span>
          <button
            type="button"
            onClick={() => void flush(true)}
            disabled={syncing}
            className="inline-flex min-h-10 items-center gap-1.5 border border-line px-3 font-mono text-xs uppercase tracking-widest text-bone disabled:opacity-40"
          >
            <RefreshCw size={13} aria-hidden />
            {t("timing.syncNow")}
          </button>
        </div>
      )}
      {expiredCount > 0 && (
        <p role="status" className="border border-signal bg-graphite p-3 text-xs text-signal">
          {t("timing.syncExpired", { n: expiredCount })}
        </p>
      )}
      {errorKey && (
        <p role="alert" className="border border-signal bg-graphite p-3 text-xs text-signal">
          {t(errorKey)}
        </p>
      )}
    </div>
  );
}
