import { expect, test } from "vitest";
import { classifyRpcError, createRpcFetcher, type RpcClient } from "./api";
import { JAKARTA_ORIGIN, rawCollection, rawPoint } from "./fixtures.test-util";
import { toNearbyRequest } from "./request";
import { DiscoveryError, NO_FILTERS } from "./types";

const req = toNearbyRequest(JAKARTA_ORIGIN)!;

function client(res: () => Promise<{ data: unknown; error: { code?: string } | null; status?: number }>) {
  const seen: { fn?: string; args?: Record<string, unknown>; signal?: AbortSignal } = {};
  const c: RpcClient = {
    rpc(fn, args) {
      seen.fn = fn;
      seen.args = args;
      return { abortSignal: (signal) => ((seen.signal = signal), res()) };
    },
  };
  return { c, seen };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof DiscoveryError ? e.kind : "other";
  }
};

test("calls sessions_nearby with origin, filters, sort, and abort signal (never a radius arg)", async () => {
  const { c, seen } = client(async () => ({ data: rawCollection([rawPoint()]), error: null }));
  const ac = new AbortController();
  const r = await createRpcFetcher(() => c)(req, { category: "convoy", vehicleKind: null, within: "24h" }, "starts_at", ac.signal);
  expect(seen.fn).toBe("sessions_nearby");
  expect(seen.args).toEqual({ p_lat: -6.2, p_lng: 106.82, p_category: "convoy", p_within: "24h", p_sort: "starts_at" });
  expect("p_vehicle_kind" in seen.args!).toBe(false);
  expect("p_radius_m" in seen.args!).toBe(false);
  expect(seen.signal).toBe(ac.signal);
  expect(r.sessions).toHaveLength(1);
});

test("PostgREST failures are classified without leaking server text", () => {
  expect(classifyRpcError({ code: "22023" }, 400).kind).toBe("invalid_input");
  expect(classifyRpcError({ code: "42501" }, 403).kind).toBe("forbidden");
  expect(classifyRpcError({ code: "" }, 503).kind).toBe("server");
  expect(classifyRpcError({ code: "" }, 0).kind).toBe("network");
  expect(classifyRpcError({}, undefined).kind).toBe("network");
  expect(classifyRpcError({ code: "22023" }, 400).retriable).toBe(false);
  expect(classifyRpcError({ code: "" }, 503).retriable).toBe(true);
});

test("an rpc error becomes a DiscoveryError, a thrown fetch becomes network", async () => {
  expect(
    await kindOf(createRpcFetcher(() => client(async () => ({ data: null, error: { code: "22023" }, status: 400 })).c)(req, NO_FILTERS, "distance", new AbortController().signal)),
  ).toBe("invalid_input");
  expect(
    await kindOf(
      createRpcFetcher(() =>
        client(async () => {
          throw new TypeError("Failed to fetch");
        }).c,
      )(req, NO_FILTERS, "distance", new AbortController().signal),
    ),
  ).toBe("network");
});

test("an aborted call is reported as aborted, before and after the request", async () => {
  const ac = new AbortController();
  ac.abort();
  expect(await kindOf(createRpcFetcher(() => client(async () => ({ data: null, error: null })).c)(req, NO_FILTERS, "distance", ac.signal))).toBe("aborted");
  const ac2 = new AbortController();
  const { c } = client(async () => {
    ac2.abort();
    throw new Error("AbortError");
  });
  expect(await kindOf(createRpcFetcher(() => c)(req, NO_FILTERS, "distance", ac2.signal))).toBe("aborted");
});

test("a malformed body is invalid_response", async () => {
  expect(await kindOf(createRpcFetcher(() => client(async () => ({ data: { nope: 1 }, error: null })).c)(req, NO_FILTERS, "distance", new AbortController().signal))).toBe(
    "invalid_response",
  );
});
