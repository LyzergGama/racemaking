import { describe, expect, it } from "vitest";
import { calibrateClock, DELAYED_SYNC_WINDOW_MS, effectiveCutoffMs, remainingCutoffMs, remainingSyncWindowMs } from "./clock";

describe("timing clock calibration", () => {
  it("picks the lowest-RTT probe and computes accurate midpoint offset", async () => {
    const monoSeq = [100, 300, 400, 440, 500, 620]; // RTTs: 200ms, 40ms (best!), 120ms
    let idx = 0;
    const nowMono = () => monoSeq[idx++];

    // True server time = mono + 1_700_000_000_000
    const BASE = 1_700_000_000_000;
    let probe = 0;
    const fetchClock = async () => {
      const mid = probe === 0 ? 200 : probe === 1 ? 420 : 560;
      probe += 1;
      return new Date(BASE + mid).toISOString();
    };

    const cal = await calibrateClock(fetchClock, nowMono, 3);
    expect(cal.probes).toBe(3);
    expect(cal.rttMs).toBe(40);
    expect(cal.offsetMs).toBe(BASE);
    expect(cal.estimateServerMs(1000)).toBe(BASE + 1000);
  });

  it("tolerates partial probe failures and throws only if all probes fail", async () => {
    let n = 0;
    const cal = await calibrateClock(
      async () => {
        n += 1;
        if (n === 1) throw new Error("timeout");
        return "2026-12-29T10:00:00.000Z";
      },
      () => 1000,
      2,
    );
    expect(cal.probes).toBe(1);

    await expect(
      calibrateClock(
        async () => {
          throw new Error("offline");
        },
        () => 0,
        2,
      ),
    ).rejects.toThrow(/calibration failed/i);
  });

  it("computes effective cutoff and 30-minute delayed upload window cleanly", () => {
    const ends = "2026-12-29T12:00:00.000Z";
    const closedEarly = "2026-12-29T11:30:00.000Z";
    const cutoff = effectiveCutoffMs(ends, closedEarly);
    expect(cutoff).toBe(Date.parse(closedEarly));
    expect(effectiveCutoffMs(ends, null)).toBe(Date.parse(ends));

    expect(remainingCutoffMs(cutoff, cutoff - 5000)).toBe(5000);
    expect(remainingCutoffMs(cutoff, cutoff + 5000)).toBe(0);

    expect(remainingSyncWindowMs(cutoff, cutoff + 10 * 60 * 1000)).toBe(DELAYED_SYNC_WINDOW_MS - 10 * 60 * 1000);
    expect(remainingSyncWindowMs(cutoff, cutoff + DELAYED_SYNC_WINDOW_MS + 1)).toBe(0);
  });
});
