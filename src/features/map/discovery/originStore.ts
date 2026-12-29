import { readDiscoveryLocationOnce, type DiscoveryLocationReader, type DiscoveryLocationReading, type LocationFailureReason } from "./location";
import type { DiscoveryOrigin } from "./types";

/**
 * Pure in-memory origin store shared between MAP and SESSIONS within the active browser session.
 * Never reads or writes localStorage, sessionStorage, cookies, IndexedDB, or URL query parameters.
 * Cleared automatically on full page reload.
 */
export type OriginState =
  | { status: "idle"; origin: null; reason: null }
  | { status: "locating"; origin: null; reason: null }
  | { status: "ready"; origin: DiscoveryOrigin; reason: null }
  | { status: "error"; origin: null; reason: LocationFailureReason };

const IDLE: OriginState = { status: "idle", origin: null, reason: null };

let state: OriginState = IDLE;
let inFlight: Promise<DiscoveryLocationReading> | null = null;
let generation = 0;
const listeners = new Set<(s: OriginState) => void>();

function emit(next: OriginState) {
  state = next;
  listeners.forEach((l) => l(state));
}

export function getOriginState(): OriginState {
  return state;
}

export function subscribeOrigin(listener: (s: OriginState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function runAcquire(reader: DiscoveryLocationReader): Promise<DiscoveryLocationReading> {
  if (inFlight) return inFlight;
  const myGen = ++generation;
  emit({ status: "locating", origin: null, reason: null });
  const p = reader()
    .catch((): DiscoveryLocationReading => ({ ok: false, reason: "unavailable" }))
    .then((reading) => {
      if (myGen !== generation) return reading;
      inFlight = null;
      if (reading.ok) {
        emit({ status: "ready", origin: reading.origin, reason: null });
      } else {
        emit({ status: "error", origin: null, reason: reading.reason });
      }
      return reading;
    });
  inFlight = p;
  return p;
}

/** Acquires one-shot GPS if no origin is currently loaded (or after an error). Reuses an active in-memory origin. */
export function ensureDiscoveryOrigin(reader: DiscoveryLocationReader = readDiscoveryLocationOnce): Promise<DiscoveryLocationReading> {
  if (state.status === "ready") return Promise.resolve({ ok: true, origin: state.origin });
  return runAcquire(reader);
}

/** Explicit Refresh Location (or retry after failure): always obtains a fresh one-shot GPS reading and resets the boundary. */
export function refreshDiscoveryOrigin(reader: DiscoveryLocationReader = readDiscoveryLocationOnce): Promise<DiscoveryLocationReading> {
  return runAcquire(reader);
}

/** Test-only helper to guarantee clean module memory between Vitest cases. */
export function resetDiscoveryOriginForTests() {
  generation++;
  inFlight = null;
  state = IDLE;
  listeners.clear();
}
