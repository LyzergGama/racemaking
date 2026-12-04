import type { DiscoveryFetcher } from "./api";
import { requestKey, toDiscoveryRequest } from "./request";
import { DiscoveryError, filtersKey, NO_FILTERS, type DiscoveryErrorKind, type DiscoveryFilters, type DiscoveryResult, type Viewport } from "./types";
import { zoomTier } from "@/lib/geo/viewport";

export type DiscoveryState = {
  status: "idle" | "loading" | "ready" | "error";
  /** The last good result. It stays visible while a newer request loads or fails, so the map never blanks on a flaky connection. */
  result: DiscoveryResult | null;
  /** True while waiting to retry after a transient failure. */
  retrying: boolean;
  error: DiscoveryErrorKind | null;
};
export type Timers = { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export type ControllerOptions = {
  fetcher: DiscoveryFetcher;
  filters?: DiscoveryFilters;
  debounceMs?: number;
  /** Delays before automatic retry 1, 2, ... of a transient failure. After the last one the state becomes "error" and only retry() or a new viewport tries again. */
  retryDelaysMs?: readonly number[];
  timers?: Timers;
};

const emptyResult = (zoom: number): DiscoveryResult => (zoomTier(zoom) === "cells" ? { tier: "cells", cells: [], truncated: false, dropped: 0 } : { tier: "points", sessions: [], truncated: false, dropped: 0 });

/**
 * Owns the request lifecycle for map discovery:
 *  - viewport changes are debounced; filter changes run on the next tick;
 *  - a new request aborts the previous one and a response that is no longer current is discarded even if the fetcher ignores the signal;
 *  - an unchanged (snapped viewport + filters) request is not repeated once it has succeeded;
 *  - transient failures are retried with backoff against the *latest* viewport and filters; a newer request cancels a pending retry.
 */
export function createDiscoveryController(opts: ControllerOptions) {
  const timers = opts.timers ?? realTimers;
  const debounceMs = opts.debounceMs ?? 300;
  const retryDelays = opts.retryDelaysMs ?? [800, 2400];
  let filters = opts.filters ?? NO_FILTERS;
  let viewport: Viewport | null = null;
  let state: DiscoveryState = { status: "idle", result: null, retrying: false, error: null };
  let doneKey: string | null = null;
  let pendingKey: string | null = null;
  let seq = 0;
  let inflight: AbortController | null = null;
  let debounceHandle: unknown = null;
  let retryHandle: unknown = null;
  let disposed = false;
  const listeners = new Set<(s: DiscoveryState) => void>();

  const set = (patch: Partial<DiscoveryState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };
  const cancelTimers = () => {
    if (debounceHandle !== null) timers.clear(debounceHandle);
    if (retryHandle !== null) timers.clear(retryHandle);
    debounceHandle = retryHandle = null;
  };
  const abortInflight = () => {
    inflight?.abort();
    inflight = null;
  };

  async function execute(attempt: number, force: boolean) {
    if (disposed || !viewport) return;
    const req = toDiscoveryRequest(viewport);
    const key = req ? requestKey(req, filters) : null;
    if (!force && key !== null) {
      if (state.status === "ready" && key === doneKey) return; // already showing this exact snapped viewport + filters
      if (key === pendingKey && (inflight !== null || retryHandle !== null)) return; // the same request is already in flight or waiting to retry
    }
    abortInflight();
    if (retryHandle !== null) timers.clear(retryHandle);
    retryHandle = null;
    const mySeq = ++seq;
    if (!req || key === null) {
      // Nothing of the viewport lies inside the Indonesia envelope: the answer is empty without asking the server.
      doneKey = null;
      pendingKey = null;
      set({ status: "ready", result: emptyResult(viewport.zoom), retrying: false, error: null });
      return;
    }
    pendingKey = key;
    const ac = new AbortController();
    inflight = ac;
    set({ status: "loading", retrying: attempt > 0, error: null });
    try {
      const result = await opts.fetcher(req, filters, ac.signal);
      if (disposed || mySeq !== seq) return; // superseded while in flight
      inflight = null;
      pendingKey = null;
      doneKey = key;
      set({ status: "ready", result, retrying: false, error: null });
    } catch (e) {
      if (disposed || mySeq !== seq || ac.signal.aborted) return;
      inflight = null;
      const err = e instanceof DiscoveryError ? e : new DiscoveryError("network");
      if (err.kind === "aborted") return;
      if (err.retriable && attempt < retryDelays.length) {
        set({ status: "loading", retrying: true, error: null });
        retryHandle = timers.set(() => {
          retryHandle = null;
          if (mySeq === seq) void execute(attempt + 1, true);
        }, retryDelays[attempt]);
        return;
      }
      doneKey = null;
      pendingKey = null;
      set({ status: "error", retrying: false, error: err.kind });
    }
  }

  const schedule = (ms: number) => {
    if (disposed) return;
    if (debounceHandle !== null) timers.clear(debounceHandle);
    debounceHandle = timers.set(() => {
      debounceHandle = null;
      void execute(0, false);
    }, ms);
  };

  return {
    getState: () => state,
    subscribe(listener: (s: DiscoveryState) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Called on every map move end. */
    setViewport(v: Viewport) {
      viewport = v;
      schedule(debounceMs);
    },
    setFilters(next: DiscoveryFilters) {
      if (filtersKey(next) === filtersKey(filters)) return;
      filters = next;
      schedule(0);
    },
    /** Manual retry after an error: runs now against the current viewport and filters. */
    retry() {
      if (disposed) return;
      if (debounceHandle !== null) timers.clear(debounceHandle);
      debounceHandle = null;
      void execute(0, true);
    },
    dispose() {
      disposed = true;
      seq++;
      cancelTimers();
      abortInflight();
      listeners.clear();
    },
  };
}
export type DiscoveryController = ReturnType<typeof createDiscoveryController>;
