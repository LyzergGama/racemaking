import { DELAYED_SYNC_WINDOW_MS } from "./clock";
import { isPermanentSubmitError, type RpcErrorLike } from "./errors";
import type { LapVerdict, QueuedLapPacket } from "./types";

/**
 * Temporary offline lap packet queue backed by IndexedDB (with in-memory fallback).
 * Keys packets by (runId, idempotencyKey), retries up to cutoffAt + 30 min,
 * and IMMEDIATELY purges acknowledged, permanent-error, or expired packets so raw GPS never lingers (ADR 0019 §9).
 */

const DB_NAME = "racemaking_timing_queue_v1";
const STORE_NAME = "lap_packets";
const DB_VERSION = 1;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000, 30000];

export function packetKey(runId: string, idempotencyKey: string): string {
  return `${runId}:${idempotencyKey}`;
}

export interface LapQueueStorage {
  put(packet: QueuedLapPacket): Promise<void>;
  getAll(): Promise<QueuedLapPacket[]>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryLapQueueStorage implements LapQueueStorage {
  private readonly items = new Map<string, QueuedLapPacket>();

  async put(packet: QueuedLapPacket): Promise<void> {
    this.items.set(packet.key, { ...packet });
  }
  async getAll(): Promise<QueuedLapPacket[]> {
    return [...this.items.values()].sort((a, b) => a.capturedAtMs - b.capturedAtMs);
  }
  async delete(key: string): Promise<void> {
    this.items.delete(key);
  }
  async clear(): Promise<void> {
    this.items.clear();
  }
}

class IndexedDbLapQueueStorage implements LapQueueStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    });
    return this.dbPromise;
  }

  async put(packet: QueuedLapPacket): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(packet);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
    });
  }

  async getAll(): Promise<QueuedLapPacket[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as QueuedLapPacket[]) ?? [];
        resolve(rows.sort((a, b) => a.capturedAtMs - b.capturedAtMs));
      };
      req.onerror = () => reject(req.error ?? new Error("IndexedDB getAll failed"));
    });
  }

  async delete(key: string): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
    });
  }

  async clear(): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB clear failed"));
    });
  }
}

export function createDefaultQueueStorage(): LapQueueStorage {
  if (typeof indexedDB !== "undefined") {
    return new IndexedDbLapQueueStorage();
  }
  return new MemoryLapQueueStorage();
}

export type SubmitPacketOutcome =
  | { ok: true; verdict: LapVerdict }
  | { ok: false; error: RpcErrorLike; transient: boolean };

export type PacketSubmitter = (packet: QueuedLapPacket) => Promise<SubmitPacketOutcome>;

export type FlushReport = {
  acknowledged: Array<{ packet: QueuedLapPacket; verdict: LapVerdict }>;
  permanentlyFailed: Array<{ packet: QueuedLapPacket; error: RpcErrorLike }>;
  expiredPurged: QueuedLapPacket[];
  remainingCount: number;
};

export class LapUploadQueue {
  private readonly storage: LapQueueStorage;
  private readonly fallback = new MemoryLapQueueStorage();
  private useFallback = false;

  constructor(storage: LapQueueStorage = createDefaultQueueStorage()) {
    this.storage = storage;
  }

  private async exec<T>(fn: (s: LapQueueStorage) => Promise<T>): Promise<T> {
    if (this.useFallback) return fn(this.fallback);
    try {
      return await fn(this.storage);
    } catch {
      this.useFallback = true;
      return fn(this.fallback);
    }
  }

  async enqueue(packet: Omit<QueuedLapPacket, "key" | "attempts" | "lastError" | "nextRetryAtMs">): Promise<QueuedLapPacket> {
    const full: QueuedLapPacket = {
      ...packet,
      key: packetKey(packet.runId, packet.idempotencyKey),
      attempts: 0,
      lastError: null,
      nextRetryAtMs: 0,
    };
    await this.exec((s) => s.put(full));
    return full;
  }

  async listPending(runId?: string): Promise<QueuedLapPacket[]> {
    const all = await this.exec((s) => s.getAll());
    return runId ? all.filter((p) => p.runId === runId) : all;
  }

  async remove(runId: string, idempotencyKey: string): Promise<void> {
    await this.exec((s) => s.delete(packetKey(runId, idempotencyKey)));
  }

  async purgeExpired(nowServerMs: number): Promise<QueuedLapPacket[]> {
    const all = await this.exec((s) => s.getAll());
    const expired: QueuedLapPacket[] = [];
    for (const p of all) {
      if (nowServerMs > p.cutoffAtMs + DELAYED_SYNC_WINDOW_MS) {
        await this.exec((s) => s.delete(p.key));
        expired.push(p);
      }
    }
    return expired;
  }

  async flush(
    submit: PacketSubmitter,
    nowServerMs: number,
    nowMonoMs: number = typeof performance !== "undefined" ? performance.now() : Date.now(),
    forceRetry = false,
  ): Promise<FlushReport> {
    const expiredPurged = await this.purgeExpired(nowServerMs);
    const pending = await this.exec((s) => s.getAll());
    const acknowledged: FlushReport["acknowledged"] = [];
    const permanentlyFailed: FlushReport["permanentlyFailed"] = [];
    let remaining = 0;

    for (const packet of pending) {
      if (!forceRetry && packet.nextRetryAtMs > nowMonoMs) {
        remaining += 1;
        continue;
      }

      const res = await submit(packet);
      if (res.ok) {
        // Immediately purge raw GPS payload on server acknowledgment (valid, rejected, or idempotent replay).
        await this.exec((s) => s.delete(packet.key));
        acknowledged.push({ packet, verdict: res.verdict });
      } else if (!res.transient || isPermanentSubmitError(res.error)) {
        // Immediately purge unrecoverable packets (sync window closed, deleted session, invalid schema).
        await this.exec((s) => s.delete(packet.key));
        permanentlyFailed.push({ packet, error: res.error });
      } else {
        const attempts = packet.attempts + 1;
        const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
        await this.exec((s) =>
          s.put({
            ...packet,
            attempts,
            lastError: res.error?.message ?? "network_error",
            nextRetryAtMs: nowMonoMs + delay,
          }),
        );
        remaining += 1;
      }
    }

    return {
      acknowledged,
      permanentlyFailed,
      expiredPurged,
      remainingCount: remaining,
    };
  }
}
