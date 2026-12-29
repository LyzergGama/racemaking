// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiscoveryFetcher } from "./api";
import { nearbyResult, origin, session } from "./fixtures.test-util";
import type { DiscoveryLocationReader } from "./location";
import { resetDiscoveryOriginForTests } from "./originStore";
import { NO_FILTERS } from "./types";
import { useNearbyDiscovery } from "./useDiscovery";

afterEach(() => {
  cleanup();
  resetDiscoveryOriginForTests();
  vi.restoreAllMocks();
});

describe("useNearbyDiscovery", () => {
  it("acquires GPS once on entry and queries sessions_nearby with the fixed origin", async () => {
    const reader = vi.fn<DiscoveryLocationReader>(async () => ({ ok: true, origin: origin(-6.2, 106.82, 1000) }));
    const fetcher = vi.fn<DiscoveryFetcher>(async () => nearbyResult([session()]));

    const { result } = renderHook(() => useNearbyDiscovery(NO_FILTERS, "distance", true, { reader, fetcher }));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(reader).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.current.origin?.lat).toBe(-6.2);
    expect(result.current.state.result?.sessions).toHaveLength(1);
  });

  it("makes zero RPC calls when GPS is denied or unavailable, and recovers on retryLocation", async () => {
    let allow = false;
    const reader = vi.fn<DiscoveryLocationReader>(async () =>
      allow ? { ok: true, origin: origin(-6.2, 106.82, 2000) } : { ok: false, reason: "denied" },
    );
    const fetcher = vi.fn<DiscoveryFetcher>(async () => nearbyResult([session()]));

    const { result } = renderHook(() => useNearbyDiscovery(NO_FILTERS, "distance", true, { reader, fetcher }));
    await waitFor(() => expect(result.current.originState.status).toBe("error"));
    expect(result.current.originState.reason).toBe("denied");
    expect(result.current.origin).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();

    allow = true;
    act(() => result.current.retryLocation());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refreshLocation requests fresh GPS and re-queries the new origin", async () => {
    let seq = 0;
    const reader = vi.fn<DiscoveryLocationReader>(async () => ({ ok: true, origin: origin(-6.2 - seq * 0.5, 106.82, ++seq * 1000) }));
    const fetcher = vi.fn<DiscoveryFetcher>(async () => nearbyResult([session()]));

    const { result } = renderHook(() => useNearbyDiscovery(NO_FILTERS, "distance", true, { reader, fetcher }));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(fetcher).toHaveBeenCalledTimes(1);

    act(() => result.current.refreshLocation());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(reader).toHaveBeenCalledTimes(2);
    expect(result.current.origin?.lat).toBe(-6.7);
  });
});
