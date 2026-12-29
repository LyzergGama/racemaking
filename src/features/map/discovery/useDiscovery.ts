"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/browser";
import { createRpcFetcher, type DiscoveryFetcher, type RpcClient } from "./api";
import { createDiscoveryController, type DiscoveryController, type DiscoveryState } from "./controller";
import { readDiscoveryLocationOnce, type DiscoveryLocationReader } from "./location";
import { ensureDiscoveryOrigin, getOriginState, refreshDiscoveryOrigin, subscribeOrigin, type OriginState } from "./originStore";
import type { DiscoveryFilters, DiscoverySort } from "./types";

const IDLE_DISCOVERY: DiscoveryState = { status: "idle", result: null, retrying: false, error: null };
const IDLE_ORIGIN: OriginState = { status: "idle", origin: null, reason: null };

export type UseNearbyDiscoveryOptions = {
  reader?: DiscoveryLocationReader;
  fetcher?: DiscoveryFetcher;
};

/**
 * Shared nearby discovery hook used identically by MAP (/map) and SESSIONS (/sessions?tab=nearby) (ADR 0018).
 *  - Acquires one-shot foreground device GPS on entry (reusing any active in-memory session origin).
 *  - Makes zero RPC calls while location is unavailable/denied/failed.
 *  - Never attaches to map viewport/pan/zoom events.
 *  - Refresh Location explicitly requests fresh one-shot GPS and resets the 100 km boundary.
 */
export function useNearbyDiscovery(
  filters: DiscoveryFilters,
  sort: DiscoverySort,
  enabled: boolean,
  opts?: UseNearbyDiscoveryOptions,
) {
  const originState = useSyncExternalStore(subscribeOrigin, getOriginState, () => IDLE_ORIGIN);
  const [discoveryState, setDiscoveryState] = useState<DiscoveryState>(IDLE_DISCOVERY);
  const controller = useRef<DiscoveryController | null>(null);
  const latestFilters = useRef(filters);
  const latestSort = useRef(sort);
  const readerRef = useRef<DiscoveryLocationReader>(opts?.reader ?? readDiscoveryLocationOnce);
  const fetcherRef = useRef<DiscoveryFetcher | undefined>(opts?.fetcher);

  useEffect(() => {
    readerRef.current = opts?.reader ?? readDiscoveryLocationOnce;
    fetcherRef.current = opts?.fetcher;
  });

  useEffect(() => {
    latestFilters.current = filters;
    controller.current?.setFilters(filters);
  }, [filters]);

  useEffect(() => {
    latestSort.current = sort;
    controller.current?.setSort(sort);
  }, [sort]);

  // Create controller lifecycle (strictly decoupled from map camera).
  useEffect(() => {
    if (!enabled) return;
    let client: RpcClient | undefined;
    const fetcher = fetcherRef.current ?? createRpcFetcher(() => (client ??= createClient() as unknown as RpcClient));
    const c = createDiscoveryController({
      filters: latestFilters.current,
      sort: latestSort.current,
      fetcher,
    });
    controller.current = c;
    const unsubscribe = c.subscribe(setDiscoveryState);
    const current = getOriginState();
    if (current.status === "ready") {
      c.setOrigin(current.origin);
    } else if (current.status === "idle") {
      void ensureDiscoveryOrigin(readerRef.current);
    }
    return () => {
      unsubscribe();
      c.dispose();
      controller.current = null;
      setDiscoveryState(IDLE_DISCOVERY);
    };
  }, [enabled]);

  // Feed in-memory GPS origin updates into the controller; fail closed (null) on locating/error/idle.
  useEffect(() => {
    if (!enabled) return;
    controller.current?.setOrigin(originState.status === "ready" ? originState.origin : null);
  }, [enabled, originState]);

  const refreshLocation = useCallback(() => {
    if (!enabled) return;
    void refreshDiscoveryOrigin(readerRef.current);
  }, [enabled]);

  const retryLocation = useCallback(() => {
    if (!enabled) return;
    void refreshDiscoveryOrigin(readerRef.current);
  }, [enabled]);

  const retryDiscovery = useCallback(() => {
    controller.current?.retry();
  }, []);

  return {
    originState,
    origin: originState.status === "ready" ? originState.origin : null,
    state: discoveryState,
    refreshLocation,
    retryLocation,
    retryDiscovery,
  };
}
