import { expect, test } from "vitest";
import { classifyRpcError, createRpcFetcher, type RpcClient } from "./api";
import { rawCollection, rawPoint } from "./fixtures.test-util";
import { toDiscoveryRequest } from "./request";
import { DiscoveryError, NO_FILTERS } from "./types";
import { vp } from "./fixtures.test-util";

const req = toDiscoveryRequest(vp(106.7, -6.3, 106.95, -6.1, 12))!;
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

test("calls sessions_in_bounds with the request, filters and the abort signal", async () => {
  const { c, seen } = client(async () => ({ data: rawCollection("points", [rawPoint()]), error: null }));
  const ac = new AbortController();
  const r = await createRpcFetcher(() => c)(req, { category: "convoy", vehicleKind: null, within: "24h" }, ac.signal);
  expect(seen.fn).toBe("sessions_in_bounds");
  expect(seen.args!.p_category).toBe("convoy");
  expect(seen.args!.p_within).toBe("24h");
  expect("p_vehicle_kind" in seen.args!).toBe(false);
  expect(seen.signal).toBe(ac.signal);
  expect(r.tier).toBe("points");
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
  expect(await kindOf(createRpcFetcher(() => client(async () => ({ data: null, error: { code: "22023" }, status: 400 })).c)(req, NO_FILTERS, new AbortController().signal))).toBe("invalid_input");
  expect(await kindOf(createRpcFetcher(() => client(async () => { throw new TypeError("Failed to fetch"); }).c)(req, NO_FILTERS, new AbortController().signal))).toBe("network");
});
test("an aborted call is reported as aborted, before and after the request", async () => {
  const ac = new AbortController();
  ac.abort();
  expect(await kindOf(createRpcFetcher(() => client(async () => ({ data: null, error: null })).c)(req, NO_FILTERS, ac.signal))).toBe("aborted");
  const ac2 = new AbortController();
  const { c } = client(async () => {
    ac2.abort();
    throw new Error("AbortError");
  });
  expect(await kindOf(createRpcFetcher(() => c)(req, NO_FILTERS, ac2.signal))).toBe("aborted");
});
test("a malformed body is invalid_response", async () => {
  expect(await kindOf(createRpcFetcher(() => client(async () => ({ data: { nope: 1 }, error: null })).c)(req, NO_FILTERS, new AbortController().signal))).toBe("invalid_response");
});
