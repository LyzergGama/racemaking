import type { DiscoveryFetcher } from "./api";
import { requestKey, toNearbyRequest } from "./request";
import {
  DEFAULT_SORT,
  DiscoveryError,
  NO_FILTERS,
  filtersKey,
  type DiscoveryErrorKind,
  type DiscoveryFilters,
  type DiscoveryOrigin,
  type DiscoveryResult,
  type DiscoverySort,
} from "./types";

export type DiscoveryState = {
  status: "idle" | "loading" | "ready" | "error";
  /** Last good result for the active origin. Cleared whenever the origin changes or clears so sessions outside the active 100 km radius are never shown. */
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
  sort?: DiscoverySort;
  /** Delays before automatic retry 1, 2, ... of a transient failure. After the last one the state becomes "error". */
  retryDelaysMs?: readonly number[];
  timers?: Timers;
};

/**
 * Owns the request lifecycle for fixed-100km nearby discovery (ADR 0018):
 *  - Has NO viewport setter: map panning and zooming can never trigger discovery queries.
 *  - Makes zero RPC calls while origin is null/invalid (fail closed).
 *  - Clears prior results immediately when origin changes (Refresh Location) so out-of-radius sessions never linger.
 *  - Aborts in-flight requests and discards stale responses on supersede.
 *  - Deduplicates unchanged (origin + filters + sort) requests once succeeded or in flight.
 *  - Retries transient (network/server) failures with backoff against the latest origin, filters, and sort.
 */
export function createDiscoveryController(opts: ControllerOptions) {
  const timers = opts.timers ?? realTimers;
  const retryDelays = opts.retryDelaysMs ?? [800, 2400];
  let filters = opts.filters ?? NO_FILTERS;
  let sort: DiscoverySort = opts.sort ?? DEFAULT_SORT;
  let origin: DiscoveryOrigin | null = null;
  let originKey: string | null = null;
  let state: DiscoveryState = { status: "idle", result: null, retrying: false, error: null };
  let doneKey: string | null = null;
  let pendingKey: string | null = null;
  let seq = 0;
  let inflight: AbortController | null = null;
  let scheduleHandle: unknown = null;
  let retryHandle: unknown = null;
  let disposed = false;
  const listeners = new Set<(s: DiscoveryState) => void>();

  const set = (patch: Partial<DiscoveryState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };
  const cancelTimers = () => {
    if (scheduleHandle !== null) timers.clear(scheduleHandle);
    if (retryHandle !== null) timers.clear(retryHandle);
    scheduleHandle = retryHandle = null;
  };
  const abortInflight = () => {
    inflight?.abort();
    inflight = null;
  };

  async function execute(attempt: number, force: boolean) {
    if (disposed) return;
    const req = toNearbyRequest(origin);
    if (!req) {
      abortInflight();
      cancelTimers();
      doneKey = null;
      pendingKey = null;
      set({ status: "idle", result: null, retrying: false, error: null });
      return;
    }
    const key = requestKey(req, filters, sort);
    if (!force) {
      if (state.status === "ready" && key === doneKey) return;
      if (key === pendingKey && (inflight !== null || retryHandle !== null)) return;
    }
    abortInflight();
    if (retryHandle !== null) timers.clear(retryHandle);
    retryHandle = null;
    const mySeq = ++seq;
    pendingKey = key;
    const ac = new AbortController();
    inflight = ac;
    set({ status: "loading", retrying: attempt > 0, error: null });
    try {
      const result = await opts.fetcher(req, filters, sort, ac.signal);
      if (disposed || mySeq !== seq) return;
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

  const schedule = () => {
    if (disposed) return;
    if (scheduleHandle !== null) timers.clear(scheduleHandle);
    scheduleHandle = timers.set(() => {
      scheduleHandle = null;
      void execute(0, false);
    }, 0);
  };

  return {
    getState: () => state,
    subscribe(listener: (s: DiscoveryState) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    setOrigin(next: DiscoveryOrigin | null) {
      if (disposed) return;
      const req = toNearbyRequest(next);
      if (!req) {
        const hadSomething = originKey !== null || state.status !== "idle" || state.result !== null;
        origin = null;
        originKey = null;
        doneKey = null;
        pendingKey = null;
        seq++;
        cancelTimers();
        abortInflight();
        if (hadSomething) set({ status: "idle", result: null, retrying: false, error: null });
        return;
      }
      if (req.key === originKey) return;
      origin = next;
      originKey = req.key;
      doneKey = null;
      pendingKey = null;
      // Clear results from the previous origin immediately so out-of-radius sessions never appear under the new origin.
      if (state.result !== null) set({ result: null, error: null });
      schedule();
    },
    setFilters(next: DiscoveryFilters) {
      if (disposed || filtersKey(next) === filtersKey(filters)) return;
      filters = next;
      if (originKey !== null) schedule();
    },
    setSort(next: DiscoverySort) {
      if (disposed || next === sort) return;
      sort = next;
      if (originKey !== null) schedule();
    },
    /** Manual retry after an error: runs immediately against the current origin, filters, and sort. Zero calls if origin is null. */
    retry() {
      if (disposed || originKey === null) return;
      if (scheduleHandle !== null) timers.clear(scheduleHandle);
      scheduleHandle = null;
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
