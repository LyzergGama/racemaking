/**
 * RTT-midpoint clock calibration against PostgreSQL clock_timestamp() (ADR 0019 §4).
 * Uses performance.now() monotonic timestamps so device wall-clock edits cannot skew elapsed timing.
 */

export const DELAYED_SYNC_WINDOW_MS = 30 * 60 * 1000;

export type ClockCalibration = {
  /** Estimated server Unix epoch ms corresponding to monoMs = 0: serverMs ≈ monoMs + offsetMs. */
  offsetMs: number;
  /** Lowest observed round-trip time across probes. */
  rttMs: number;
  /** Number of successful probes used. */
  probes: number;
  /** Estimates current server Unix epoch ms for any monotonic timestamp. */
  estimateServerMs(monoMs: number): number;
};

export type FetchServerClock = () => Promise<string>;

export async function calibrateClock(
  fetchServerIso: FetchServerClock,
  nowMono: () => number = () => performance.now(),
  probeCount = 3,
): Promise<ClockCalibration> {
  let bestRtt = Number.POSITIVE_INFINITY;
  let bestOffset: number | null = null;
  let ok = 0;

  for (let i = 0; i < Math.max(1, probeCount); i += 1) {
    const t0 = nowMono();
    let iso: string;
    try {
      iso = await fetchServerIso();
    } catch {
      continue;
    }
    const t1 = nowMono();
    const serverMs = Date.parse(iso);
    if (!Number.isFinite(serverMs) || t1 < t0) continue;
    const rtt = t1 - t0;
    const midMono = (t0 + t1) / 2;
    ok += 1;
    if (rtt < bestRtt) {
      bestRtt = rtt;
      bestOffset = serverMs - midMono;
    }
  }

  if (bestOffset === null) {
    throw new Error("clock calibration failed");
  }

  const offsetMs = bestOffset;
  return {
    offsetMs,
    rttMs: Math.round(bestRtt),
    probes: ok,
    estimateServerMs: (monoMs: number) => monoMs + offsetMs,
  };
}

/** Computes effective cutoff timestamp ms = min(closed_at ?? session_ends_at, session_ends_at). */
export function effectiveCutoffMs(sessionEndsAt: string, closedAt: string | null): number {
  const endMs = Date.parse(sessionEndsAt);
  if (!closedAt) return endMs;
  const closeMs = Date.parse(closedAt);
  if (!Number.isFinite(closeMs)) return endMs;
  return Math.min(endMs, closeMs);
}

/** Remaining ms before session cutoff (0 once past cutoff). */
export function remainingCutoffMs(cutoffMs: number, estimatedServerNowMs: number): number {
  return Math.max(0, cutoffMs - estimatedServerNowMs);
}

/** Remaining ms in the 30-minute delayed upload window past cutoff (0 once closed). */
export function remainingSyncWindowMs(cutoffMs: number, estimatedServerNowMs: number): number {
  return Math.max(0, cutoffMs + DELAYED_SYNC_WINDOW_MS - estimatedServerNowMs);
}
