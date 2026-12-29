import { describe, expect, it, vi } from "vitest";
import { DELAYED_SYNC_WINDOW_MS } from "./clock";
import { LapUploadQueue, MemoryLapQueueStorage, type LapQueueStorage } from "./queue";
import type { LapVerdict } from "./types";

const BASE_PACKET = {
  runId: "11111111-1111-4111-8111-111111111111",
  configId: "22222222-2222-4222-8222-222222222222",
  sessionId: "33333333-3333-4333-8333-333333333333",
  idempotencyKey: "44444444-4444-4444-8444-444444444444",
  lapIndex: 1,
  provisionalLapMs: 119048,
  fixes: [
    { t_mono_ms: 1000, t_gps_ms: 1735000001000, lat: -6.535, lng: 106.849, acc_m: 5 },
    { t_mono_ms: 2000, t_gps_ms: 1735000002000, lat: -6.535, lng: 106.851, acc_m: 5 },
  ],
  motionSummary: null,
  capturedAtMs: 1_700_000_000_000,
  cutoffAtMs: 1_700_000_600_000,
};

const VALID_VERDICT: LapVerdict = {
  lap_id: "55555555-5555-4555-8555-555555555555",
  lap_number: 1,
  server_lap_ms: 119048,
  lap_started_at: "2026-12-29T10:00:00.000Z",
  lap_ended_at: "2026-12-29T10:01:59.048Z",
  validation_status: "valid",
  verification_tier: "web_unverified",
  rejection_reasons: [],
  idempotent_replay: false,
};

describe("LapUploadQueue offline sync and raw-GPS purge", () => {
  it("immediately purges acknowledged packets on server verdict", async () => {
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    await queue.enqueue(BASE_PACKET);
    expect(await queue.listPending()).toHaveLength(1);

    const report = await queue.flush(
      async () => ({ ok: true, verdict: VALID_VERDICT }),
      BASE_PACKET.cutoffAtMs - 1000,
      1000,
    );
    expect(report.acknowledged).toHaveLength(1);
    expect(report.remainingCount).toBe(0);
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("retries transient network failures with backoff and purges once reconnected", async () => {
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    await queue.enqueue(BASE_PACKET);

    const submit = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { message: "network_error" }, transient: true })
      .mockResolvedValueOnce({ ok: true, verdict: VALID_VERDICT });

    const r1 = await queue.flush(submit, BASE_PACKET.cutoffAtMs + 60_000, 1000);
    expect(r1.acknowledged).toHaveLength(0);
    expect(r1.remainingCount).toBe(1);
    expect(submit).toHaveBeenCalledTimes(1);

    // Before backoff elapses (1000ms), flush skips without forceRetry
    const r2 = await queue.flush(submit, BASE_PACKET.cutoffAtMs + 60_500, 1500, false);
    expect(r2.remainingCount).toBe(1);
    expect(submit).toHaveBeenCalledTimes(1);

    // After backoff elapses, retry succeeds and purges immediately
    const r3 = await queue.flush(submit, BASE_PACKET.cutoffAtMs + 62_000, 2500, false);
    expect(r3.acknowledged).toHaveLength(1);
    expect(r3.remainingCount).toBe(0);
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("immediately purges permanent server errors (sync_window_closed) without retrying", async () => {
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    await queue.enqueue(BASE_PACKET);

    const report = await queue.flush(
      async () => ({ ok: false, error: { code: "23514", message: "sync_window_closed" }, transient: false }),
      BASE_PACKET.cutoffAtMs + 1000,
      1000,
    );
    expect(report.permanentlyFailed).toHaveLength(1);
    expect(report.remainingCount).toBe(0);
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("purges packets whose 30-minute delayed upload window has expired before attempting upload", async () => {
    const queue = new LapUploadQueue(new MemoryLapQueueStorage());
    await queue.enqueue(BASE_PACKET);
    const submit = vi.fn();

    const report = await queue.flush(submit, BASE_PACKET.cutoffAtMs + DELAYED_SYNC_WINDOW_MS + 1, 1000);
    expect(submit).not.toHaveBeenCalled();
    expect(report.expiredPurged).toHaveLength(1);
    expect(report.remainingCount).toBe(0);
    expect(await queue.listPending()).toHaveLength(0);
  });

  it("falls back seamlessly to memory storage if IndexedDB throws", async () => {
    const broken: LapQueueStorage = {
      put: async () => { throw new Error("IDB blocked"); },
      getAll: async () => { throw new Error("IDB blocked"); },
      delete: async () => { throw new Error("IDB blocked"); },
      clear: async () => { throw new Error("IDB blocked"); },
    };
    const queue = new LapUploadQueue(broken);
    await queue.enqueue(BASE_PACKET);
    expect(await queue.listPending(BASE_PACKET.runId)).toHaveLength(1);
  });
});
