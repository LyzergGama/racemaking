import { beforeEach, describe, expect, it, vi } from "vitest";
import { simplifyRouteWaypoints } from "@/lib/geo/simplify";

const rpc = vi.fn();
const rateCheck = vi.fn();
const revalidatePath = vi.fn();
let user: { id: string } | null = { id: "user-owner-1" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    rpc,
  }),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiter: { check: (...args: unknown[]) => rateCheck(...args) },
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { createRoute } from "./actions";

function fd(entries: Record<string, string>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(entries)) form.set(k, v);
  return form;
}

describe("routes/actions createRoute — Manual & A-to-B shared persistence, validation, and RLS boundary", () => {
  beforeEach(() => {
    rpc.mockReset();
    rateCheck.mockReset();
    revalidatePath.mockReset();
    user = { id: "user-owner-1" };
    rateCheck.mockResolvedValue({ allowed: true });
    rpc.mockResolvedValue({ data: "99990000-0000-4000-8000-000000000001", error: null });
  });

  it("saves an A-to-B simplified route through create_route RPC and redirects to /routes/<id> (never /navigate)", async () => {
    // 250-point realistic road route from Shell BSD 4 to Sentul -> simplified to <= 100 vertices
    const dense: [number, number][] = Array.from({ length: 250 }, (_, i) => {
      const t = i / 249;
      return [
        106.6651 + t * (106.855 - 106.6651) + Math.sin(t * Math.PI * 5) * 0.008,
        -6.3022 + t * (-6.53 - -6.3022),
      ];
    });
    const simplified = simplifyRouteWaypoints(dense);

    await expect(
      createRoute(
        {},
        fd({
          title: "Shell BSD 4 → Sirkuit Internasional Sentul",
          description: "Rute A ke B · Motor · 38,2 km · ±58 mnt",
          waypoints: JSON.stringify(simplified),
        }),
      ),
    ).rejects.toThrow("redirect:/routes/99990000-0000-4000-8000-000000000001");

    expect(rateCheck).toHaveBeenCalledWith("route_create", "user-owner-1");
    expect(rpc).toHaveBeenCalledOnce();
    const [fnName, payload] = rpc.mock.calls[0] as [
      string,
      { p_title: string; p_description: string; p_geometry: { type: string; coordinates: number[][] }; p_waypoints: number[][] },
    ];
    expect(fnName).toBe("create_route");
    expect(payload.p_title).toBe("Shell BSD 4 → Sirkuit Internasional Sentul");
    expect(payload.p_geometry.type).toBe("LineString");
    expect(payload.p_geometry.coordinates).toEqual(payload.p_waypoints);
    expect(payload.p_waypoints.length).toBeGreaterThanOrEqual(2);
    expect(payload.p_waypoints.length).toBeLessThanOrEqual(100);
    expect(revalidatePath).toHaveBeenCalledWith("/routes");
  });

  it("redirects unauthenticated callers to /login without touching the database", async () => {
    user = null;
    await expect(
      createRoute(
        {},
        fd({
          title: "Morning Run",
          description: "",
          waypoints: JSON.stringify([
            [106.85, -6.535],
            [106.855, -6.53],
          ]),
        }),
      ),
    ).rejects.toThrow("redirect:/login");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid geometry (>100 waypoints, <2 waypoints, <50 m, outside Indonesia, empty title) server-side before RPC", async () => {
    // >100 waypoints
    const tooMany = Array.from({ length: 101 }, (_, i) => [106.8 + i * 0.0005, -6.5]);
    expect(
      await createRoute({}, fd({ title: "Too Many", description: "", waypoints: JSON.stringify(tooMany) })),
    ).toEqual({ error: "routes.err.maxWaypoints" });

    // <2 waypoints
    expect(
      await createRoute({}, fd({ title: "Single Point", description: "", waypoints: JSON.stringify([[106.85, -6.53]]) })),
    ).toEqual({ error: "routes.err.minWaypoints" });

    // <50 m route
    expect(
      await createRoute(
        {},
        fd({
          title: "Too Short",
          description: "",
          waypoints: JSON.stringify([
            [106.85, -6.53],
            [106.8501, -6.53],
          ]),
        }),
      ),
    ).toEqual({ error: "routes.err.tooShort" });

    // Outside Indonesia (Tokyo)
    expect(
      await createRoute(
        {},
        fd({
          title: "Outside ID",
          description: "",
          waypoints: JSON.stringify([
            [139.6503, 35.6762],
            [139.7503, 35.6862],
          ]),
        }),
      ),
    ).toEqual({ error: "routes.err.bounds" });

    // Empty title
    expect(
      await createRoute(
        {},
        fd({
          title: "   ",
          description: "",
          waypoints: JSON.stringify([
            [106.85, -6.535],
            [106.855, -6.53],
          ]),
        }),
      ),
    ).toEqual({ error: "routes.err.title" });

    expect(rpc).not.toHaveBeenCalled();
  });

  it("enforces rate limiting and maps PostgreSQL 23514 route-cap errors cleanly", async () => {
    const validFd = () =>
      fd({
        title: "Sentul Loop",
        description: "",
        waypoints: JSON.stringify([
          [106.85, -6.535],
          [106.855, -6.53],
        ]),
      });

    rateCheck.mockResolvedValueOnce({ allowed: false });
    expect(await createRoute({}, validFd())).toEqual({ error: "auth.rateLimited" });
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockResolvedValueOnce({ data: null, error: { code: "23514", message: "route limit reached" } });
    expect(await createRoute({}, validFd())).toEqual({ error: "routes.err.limit" });
  });
});
