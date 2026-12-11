
// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useVenueGeometry } from "./useVenueGeometry";

afterEach(() => {
  cleanup();
});

const poly = {
  type: "Polygon",
  coordinates: [
    [
      [106.0, -6.0],
      [106.1, -6.0],
      [106.1, -5.9],
      [106.0, -5.9],
      [106.0, -6.0],
    ],
  ],
};

const payload = {
  venue: { name: "Sirkuit A", province: "Jawa Barat" },
  boundary: poly,
  track: null,
};

const client = (res: { data: unknown; error: unknown }) => {
  const rpc = vi.fn(async () => res);
  return {
    rpc: rpc as unknown as (
      fn: string,
      a: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: unknown }>,
    spy: rpc,
  };
};

describe("useVenueGeometry", () => {
  it("does not call the backend without a selected venue session", () => {
    const c = client({ data: payload, error: null });
    const { result } = renderHook(() => useVenueGeometry(null, true, () => c));

    expect(result.current.status).toBe("idle");
    expect(c.spy).not.toHaveBeenCalled();
  });

  it("loads the public projection through the narrow RPC only", async () => {
    const c = client({ data: payload, error: null });
    const { result } = renderHook(() => useVenueGeometry("s1", true, () => c));

    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(c.spy).toHaveBeenCalledWith("get_session_venue_geometry", {
      p_session_id: "s1",
    });
    expect(result.current.geometry?.venue.name).toBe("Sirkuit A");
  });

  it("is fail-closed: a null result is 'none', an error is 'error', and neither draws anything", async () => {
    const none = client({ data: null, error: null });
    const a = renderHook(() => useVenueGeometry("s1", true, () => none));

    await waitFor(() => expect(a.result.current.status).toBe("none"));
    expect(a.result.current.geometry).toBeNull();
    a.unmount();

    const err = client({ data: null, error: { code: "42501" } });
    const b = renderHook(() => useVenueGeometry("s2", true, () => err));

    await waitFor(() => expect(b.result.current.status).toBe("error"));
    expect(b.result.current.geometry).toBeNull();
    b.unmount();
  });

  it("stays idle when the backend is not configured", () => {
    const c = client({ data: payload, error: null });
    const { result } = renderHook(() => useVenueGeometry("s1", false, () => c));

    expect(result.current).toMatchObject({ status: "idle" });
    expect(c.spy).not.toHaveBeenCalled();
  });
});
