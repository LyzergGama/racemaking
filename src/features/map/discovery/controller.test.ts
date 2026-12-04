import { expect, test } from "vitest";
import type { DiscoveryFetcher } from "./api";
import { createDiscoveryController } from "./controller";
import { cellsResult, JAKARTA_Z12, JAKARTA_Z12_MOVED, manualTimers, pointsResult, session, settle, vp } from "./fixtures.test-util";
import { DiscoveryError, NO_FILTERS, type DiscoveryFilters, type DiscoveryRequest, type DiscoveryResult } from "./types";

type Call = { req: DiscoveryRequest; filters: DiscoveryFilters; signal: AbortSignal; resolve(r: DiscoveryResult): void; reject(e: unknown): void };
function harness(opts: { retryDelaysMs?: number[] } = {}) {
  const calls: Call[] = [];
  const fetcher: DiscoveryFetcher = (req, filters, signal) => new Promise((resolve, reject) => void calls.push({ req, filters, signal, resolve, reject }));
  const timers = manualTimers();
  const c = createDiscoveryController({ fetcher, timers, debounceMs: 300, ...opts });
  return { calls, timers, c };
}
const marker = (id: string) => pointsResult([session({ id })]);

test("rapid viewport changes are debounced into a single request", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  c.setViewport(JAKARTA_Z12_MOVED);
  c.setViewport(JAKARTA_Z12);
  expect(timers.count()).toBe(1);
  expect(timers.pending()).toEqual([300]);
  expect(calls).toHaveLength(0);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(1);
  expect(c.getState().status).toBe("loading");
});

test("the request carries the clamped bbox, integer zoom and the active filters", async () => {
  const { c, calls, timers } = harness();
  c.setFilters({ category: "convoy", vehicleKind: "car", within: "7d" });
  c.setViewport(vp(106.7, -6.3, 106.95, -6.1, 12.8));
  timers.fire(); // the viewport timer replaced the filter timer
  await settle();
  expect(calls[0].req.zoom).toBe(12);
  expect(calls[0].filters).toEqual({ category: "convoy", vehicleKind: "car", within: "7d" });
  expect(calls[0].req.bbox.west <= 106.7 && calls[0].req.bbox.east >= 106.95).toBe(true);
});

test("a newer request aborts the in-flight one and its late response is ignored", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  c.setViewport(JAKARTA_Z12_MOVED);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(2);
  expect(calls[0].signal.aborted).toBe(true);
  expect(calls[1].signal.aborted).toBe(false);
  calls[1].resolve(marker("b0000000-0000-0000-0000-000000000001"));
  await settle();
  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001")); // stale: must not overwrite
  await settle();
  const r = c.getState().result;
  expect(r?.tier === "points" && r.sessions[0].id).toBe("b0000000-0000-0000-0000-000000000001");
  expect(c.getState().status).toBe("ready");
});

test("a stale response that arrives before the current one does not show, and does not end loading", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  c.setViewport(JAKARTA_Z12_MOVED);
  timers.fire();
  await settle();
  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001")); // ignores the abort signal
  await settle();
  expect(c.getState().result).toBeNull();
  expect(c.getState().status).toBe("loading");
});

test("a stale failure does not put the screen into the error state", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  c.setViewport(JAKARTA_Z12_MOVED);
  timers.fire();
  await settle();
  calls[0].reject(new DiscoveryError("server"));
  await settle();
  expect(c.getState().status).toBe("loading");
  expect(timers.count()).toBe(0); // and no retry was scheduled for the stale request
});

test("the same snapped viewport and filters are not requested again after success", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].resolve(pointsResult());
  await settle();
  c.setViewport({ ...JAKARTA_Z12, bbox: { ...JAKARTA_Z12.bbox, west: JAKARTA_Z12.bbox.west + 0.0001 } }); // tiny pan, same snapped cell
  timers.fire();
  await settle();
  expect(calls).toHaveLength(1);
  expect(c.getState().status).toBe("ready");
});

test("a pan that lands on the request already in flight does not restart it", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(1);
  expect(calls[0].signal.aborted).toBe(false);
});

test("changing a filter refetches the same viewport with the new filter", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].resolve(pointsResult());
  await settle();
  c.setFilters({ ...NO_FILTERS, category: "convoy" });
  expect(timers.pending()).toEqual([0]);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(2);
  expect(calls[1].filters.category).toBe("convoy");
  c.setFilters({ ...NO_FILTERS, category: "convoy" }); // unchanged
  expect(timers.count()).toBe(0);
});

test("a transient failure is retried with backoff and then succeeds", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].reject(new DiscoveryError("network"));
  await settle();
  expect(c.getState()).toEqual({ status: "loading", result: null, retrying: true, error: null });
  expect(timers.pending()).toEqual([800]);
  timers.fire();
  await settle();
  expect(calls).toHaveLength(2);
  calls[1].resolve(pointsResult());
  await settle();
  expect(c.getState().status).toBe("ready");
  expect(c.getState().retrying).toBe(false);
});

test("after the retries are used up the state is error, and retry() recovers", async () => {
  const { c, calls, timers } = harness({ retryDelaysMs: [10, 20] });
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].reject(new DiscoveryError("server"));
  await settle();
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
  expect(timers.count()).toBe(0);
  c.retry();
  await settle();
  expect(calls).toHaveLength(4);
  calls[3].resolve(cellsResult());
  await settle();
  expect(c.getState().status).toBe("ready");
  expect(c.getState().error).toBeNull();
});

test("failures that cannot improve are not retried", async () => {
  for (const kind of ["invalid_input", "forbidden", "invalid_response"] as const) {
    const { c, calls, timers } = harness();
    c.setViewport(JAKARTA_Z12);
    timers.fire();
    await settle();
    calls[0].reject(new DiscoveryError(kind));
    await settle();
    expect(c.getState().status).toBe("error");
    expect(c.getState().error).toBe(kind);
    expect(timers.count()).toBe(0);
  }
});

test("an unexpected exception is treated as a transient network failure", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].reject(new TypeError("Failed to fetch"));
  await settle();
  expect(c.getState().retrying).toBe(true);
});

test("a pending retry always queries the latest viewport, never the one that failed", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].reject(new DiscoveryError("network"));
  await settle();
  expect(timers.pending()).toEqual([800]);
  c.setViewport(JAKARTA_Z12_MOVED); // adds a debounce timer; the retry is still pending until it fires
  expect(timers.count()).toBe(2);
  timers.fire(); // the pending retry for the OLD viewport (oldest timer) fires first
  await settle();
  // The retry always reads the latest viewport, so even when it fires first it requests the moved viewport, never the old one.
  expect(calls[calls.length - 1].req.bbox.west).toBeGreaterThan(107);
});

test("the last good result stays visible while loading and after an error", async () => {
  const { c, calls, timers } = harness({ retryDelaysMs: [] });
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  calls[0].resolve(marker("a0000000-0000-0000-0000-000000000001"));
  await settle();
  c.setViewport(JAKARTA_Z12_MOVED);
  timers.fire();
  await settle();
  expect(c.getState().status).toBe("loading");
  expect(c.getState().result?.tier).toBe("points");
  calls[1].reject(new DiscoveryError("server"));
  await settle();
  expect(c.getState().status).toBe("error");
  expect(c.getState().result?.tier).toBe("points");
});

test("a viewport entirely outside the Indonesia envelope is answered empty without a request", async () => {
  const { c, calls, timers } = harness();
  c.setViewport(vp(-0.2, 51.4, 0.1, 51.7, 12));
  timers.fire();
  await settle();
  expect(calls).toHaveLength(0);
  expect(c.getState().status).toBe("ready");
  const r = c.getState().result;
  expect(r?.tier === "points" && r.sessions.length).toBe(0);
});

test("an aborted error is ignored and dispose silences everything", async () => {
  const { c, calls, timers } = harness();
  const seen: string[] = [];
  c.subscribe((s) => seen.push(s.status));
  c.setViewport(JAKARTA_Z12);
  timers.fire();
  await settle();
  c.dispose();
  expect(calls[0].signal.aborted).toBe(true);
  const before = seen.length;
  calls[0].resolve(pointsResult());
  await settle();
  c.setViewport(JAKARTA_Z12_MOVED);
  expect(seen).toHaveLength(before);
  expect(timers.count()).toBe(0);
});
