import { expect, test } from "vitest";
import type { DiscoveryFetcher } from "./api";
import { createDiscoveryController } from "./controller";
import { BANDUNG_ORIGIN, JAKARTA_ORIGIN, manualTimers, nearbyResult, origin, session, settle } from "./fixtures.test-util";
import { DiscoveryError, NO_FILTERS, type DiscoveryFilters, type DiscoveryResult, type DiscoverySort, type NearbyDiscoveryRequest } from "./types";

type Call = {
  req: NearbyDiscoveryRequest;
  filters: DiscoveryFilters;
  sort: DiscoverySort;
  signal: AbortSignal;
  resolve(r: DiscoveryResult): void;
  reject(e: unknown): void;
};

function harness(opts: { retryDelaysMs?: number[] } = {}) {
  const calls: Call[] = [];
  const fetcher: DiscoveryFetcher = (req, filters, sort, signal) => new Promise((resolve, reject) => void calls.push({ req, filters, sort, signal, resolve, reject }));
  const timers = manualTimers();
  const c = createDiscoveryController({ fetcher, timers, ...opts });
  return { calls, timers, c };
}

const marker = (id: string) => nearbyResult([session({ id })]);

test("makes zero RPC calls while origin is null or invalid (fail closed)", async () => {
  const { c, calls, timers } = harness();
  c.setFilters({ category: "convoy", vehicleKind: "car", within: "7d" });
  c.setSort("starts_at");
  c.retry();
  c.setOrigin(origin(NaN, 106.82));
  expect(timers.count()).toBe(0);
  expect(calls).toHaveLength(0);
  expect(c.getState()).toEqual({ status: "idle", result: null, retrying: false, error: null });
});

test("acquiring origin queries once with active filters and sort; identical origin does not re-query", async () => {
  const { c, calls, timers } = harness();
  c.setFilters({ category: "convoy", vehicleKind: "car", within: "7d" });
  c.setSort("starts_at");
  c.setOrigin(JAKARTA_ORIGIN);
  expect(timers.pending()).toEqual([0]);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(1);
  expect(calls[0].req.lat).toBe(JAKARTA_ORIGIN.lat);
  expect(calls[0].req.lng).toBe(JAKARTA_ORIGIN.lng);
  expect(calls[0].filters).toEqual({ category: "convoy", vehicleKind: "car", within: "7d" });
  expect(calls[0].sort).toBe("starts_at");

  calls[0].resolve(nearbyResult());
  await settle();
  expect(c.getState().status).toBe("ready");

  c.setOrigin({ ...JAKARTA_ORIGIN }); // same acquiredAt + coords -> no-op
  expect(timers.count()).toBe(0);
  expect(calls).toHaveLength(1);
});

test("Refresh Location (new origin) clears prior results immediately so out-of-radius sessions never linger", async () => {
  const { c, calls, timers } = harness();
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001"));
  await settle();
  expect(c.getState().result?.sessions[0].id).toBe("a0000000-0000-0000-0000-000000000001");

  c.setOrigin(BANDUNG_ORIGIN);
  expect(c.getState().result).toBeNull();
  timers.fire();
  await settle();
  expect(calls).toHaveLength(2);
  expect(calls[1].req.lat).toBe(BANDUNG_ORIGIN.lat);
});

test("clearing origin aborts in-flight request and clears results with zero further calls", async () => {
  const { c, calls, timers } = harness();
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  c.setOrigin(null);
  expect(calls[0].signal.aborted).toBe(true);
  expect(c.getState()).toEqual({ status: "idle", result: null, retrying: false, error: null });
  calls[0].resolve(nearbyResult());
  await settle();
  expect(c.getState().result).toBeNull();
});

test("changing filters or sort refetches for the same origin while keeping last good result visible", async () => {
  const { c, calls, timers } = harness();
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001"));
  await settle();

  c.setFilters({ ...NO_FILTERS, category: "convoy" });
  timers.fire();
  await settle();
  expect(calls).toHaveLength(2);
  expect(c.getState().status).toBe("loading");
  expect(c.getState().result?.sessions[0].id).toBe("a0000000-0000-0000-0000-000000000001");
  calls[1].resolve(marker("b0000000-0000-0000-0000-000000000001"));
  await settle();

  c.setSort("starts_at");
  timers.fire();
  await settle();
  expect(calls).toHaveLength(3);
  expect(calls[2].sort).toBe("starts_at");
});

test("a newer request aborts the in-flight one and its stale response or error is ignored", async () => {
  const { c, calls, timers } = harness();
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  c.setOrigin(BANDUNG_ORIGIN);
  timers.fire();
  await settle();
  expect(calls[0].signal.aborted).toBe(true);

  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001"));
  await settle();
  expect(c.getState().result).toBeNull();
  expect(c.getState().status).toBe("loading");

  calls[1].resolve(marker("b0000000-0000-0000-0000-000000000001"));
  await settle();
  expect(c.getState().result?.sessions[0].id).toBe("b0000000-0000-0000-0000-000000000001");
});

test("transient failures retry with backoff and recover; exhausted retries reach error and retry() recovers", async () => {
  const { c, calls, timers } = harness({ retryDelaysMs: [10, 20] });
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  calls[0].reject(new DiscoveryError("network"));
  await settle();
  expect(c.getState()).toEqual({ status: "loading", result: null, retrying: true, error: null });
  expect(timers.pending()).toEqual([10]);
  timers.fire();
  await settle();
  calls[1].reject(new DiscoveryError("server"));
  await settle();
  expect(timers.pending()).toEqual([20]);
  timers.fire();
  await settle();
  calls[2].reject(new DiscoveryError("server"));
  await settle();
  expect(c.getState().status).toBe("error");
  expect(c.getState().error).toBe("server");

  c.retry();
  await settle();
  expect(calls).toHaveLength(4);
  calls[3].resolve(nearbyResult());
  await settle();
  expect(c.getState().status).toBe("ready");
});

test("non-retriable errors do not schedule retries", async () => {
  for (const kind of ["invalid_input", "forbidden", "invalid_response"] as const) {
    const { c, calls, timers } = harness();
    c.setOrigin(JAKARTA_ORIGIN);
    timers.fire();
    await settle();
    calls[0].reject(new DiscoveryError(kind));
    await settle();
    expect(c.getState().status).toBe("error");
    expect(c.getState().error).toBe(kind);
    expect(timers.count()).toBe(0);
  }
});

test("dispose aborts in-flight work and silences all listeners", async () => {
  const { c, calls, timers } = harness();
  const seen: string[] = [];
  c.subscribe((s) => seen.push(s.status));
  c.setOrigin(JAKARTA_ORIGIN);
  timers.fire();
  await settle();
  c.dispose();
  expect(calls[0].signal.aborted).toBe(true);
  const before = seen.length;
  calls[0].resolve(nearbyResult());
  await settle();
  c.setOrigin(BANDUNG_ORIGIN);
  expect(seen).toHaveLength(before);
  expect(timers.count()).toBe(0);
});
