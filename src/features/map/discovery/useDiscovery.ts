"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { createClient } from "@/lib/supabase/browser";
import { createRpcFetcher, type RpcClient } from "./api";
import { createDiscoveryController, type DiscoveryController, type DiscoveryState } from "./controller";
import type { DiscoveryFilters } from "./types";

const IDLE: DiscoveryState = { status: "idle", result: null, retrying: false, error: null };

/** Connects a loaded map to sessions_in_bounds: every move end sends the viewport to the controller; filter changes refetch. */
export function useDiscovery(map: MapLibreMap | null, filters: DiscoveryFilters, enabled: boolean) {
  const [state, setState] = useState<DiscoveryState>(IDLE);
  const controller = useRef<DiscoveryController | null>(null);
  const latestFilters = useRef(filters);
  useEffect(() => {
    latestFilters.current = filters;
    controller.current?.setFilters(filters);
  }, [filters]);

  useEffect(() => {
    if (!map || !enabled) return;
    let client: RpcClient | undefined;
    const c = createDiscoveryController({
      filters: latestFilters.current,
      fetcher: createRpcFetcher(() => (client ??= createClient() as unknown as RpcClient)),
    });
    controller.current = c;
    const unsubscribe = c.subscribe(setState);
    const push = () => {
      const b = map.getBounds();
      c.setViewport({ bbox: { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, zoom: map.getZoom() });
    };
    map.on("moveend", push);
    push();
    return () => {
      map.off("moveend", push);
      unsubscribe();
      c.dispose();
      controller.current = null;
      setState(IDLE);
    };
  }, [map, enabled]);

  return { state, retry: () => controller.current?.retry() };
}
