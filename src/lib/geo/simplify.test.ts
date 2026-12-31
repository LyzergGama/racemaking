import { describe, expect, it } from "vitest";
import { ROUTE_LIMITS } from "./constants";
import { routeLengthM } from "./distance";
import { waypointsSchema } from "./route";
import {
  simplifyRouteWaypoints,
  suggestAtoBRouteDescription,
  suggestAtoBRouteTitle,
} from "./simplify";

describe("simplifyRouteWaypoints & A-to-B route metadata helpers", () => {
  it("preserves small polylines (<= 100 vertices) rounded to 6 decimals without dropping bends", () => {
    const coords: [number, number][] = [
      [106.6651234, -6.3022123],
      [106.7100001, -6.3511119],
      [106.7855555, -6.4222222],
      [106.8550004, -6.5300006],
    ];
    const simplified = simplifyRouteWaypoints(coords, ROUTE_LIMITS.maxWaypoints);
    expect(simplified).toEqual([
      [106.665123, -6.302212],
      [106.71, -6.351112],
      [106.785556, -6.422222],
      [106.855, -6.530001],
    ]);
    expect(waypointsSchema.safeParse(simplified).success).toBe(true);
  });

  it("simplifies dense 500-vertex road polylines into <= 100 vertices preserving exact endpoints and road curvature", () => {
    // Generate a 500-point winding road from BSD City to Sentul (~38 km) with sinusoidal bends
    const dense: [number, number][] = [];
    for (let i = 0; i < 500; i++) {
      const t = i / 499;
      const lng = 106.665 + t * (106.855 - 106.665) + Math.sin(t * Math.PI * 6) * 0.012;
      const lat = -6.302 + t * (-6.53 - -6.302) + Math.cos(t * Math.PI * 4) * 0.008;
      dense.push([lng, lat]);
    }

    const simplified = simplifyRouteWaypoints(dense, ROUTE_LIMITS.maxWaypoints);
    expect(simplified.length).toBeGreaterThanOrEqual(ROUTE_LIMITS.minWaypoints);
    expect(simplified.length).toBeLessThanOrEqual(ROUTE_LIMITS.maxWaypoints);

    // Exact rounded start and end points MUST be preserved
    expect(simplified[0]).toEqual([
      Math.round(dense[0][0] * 1e6) / 1e6,
      Math.round(dense[0][1] * 1e6) / 1e6,
    ]);
    expect(simplified[simplified.length - 1]).toEqual([
      Math.round(dense[dense.length - 1][0] * 1e6) / 1e6,
      Math.round(dense[dense.length - 1][1] * 1e6) / 1e6,
    ]);

    // Total length stays closely faithful to the original road geometry (> 95%)
    const origLen = routeLengthM(dense);
    const simpLen = routeLengthM(simplified);
    expect(simpLen / origLen).toBeGreaterThan(0.95);
    expect(simpLen / origLen).toBeLessThanOrEqual(1.001);

    // Passes existing public.routes Zod validation cleanly
    expect(waypointsSchema.safeParse(simplified).success).toBe(true);
  });

  it("deduplicates consecutive identical coordinates and handles degenerate colinear polylines", () => {
    const colinear: [number, number][] = [];
    for (let i = 0; i < 200; i++) {
      const t = i / 199;
      colinear.push([106.8 + t * 0.05, -6.5 - t * 0.05]);
      if (i % 10 === 0) colinear.push([106.8 + t * 0.05, -6.5 - t * 0.05]); // duplicate
    }
    const simplified = simplifyRouteWaypoints(colinear, 100);
    expect(simplified.length).toBeGreaterThanOrEqual(2);
    expect(simplified.length).toBeLessThanOrEqual(100);
    expect(waypointsSchema.safeParse(simplified).success).toBe(true);
  });

  it("emits i18n key routes.err.bounds when a waypoint falls outside Indonesia", () => {
    const parsed = waypointsSchema.safeParse([
      [139.6503, 35.6762], // Tokyo
      [139.7503, 35.6862],
    ]);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe("routes.err.bounds");
    }
  });

  it("generates bounded default A-to-B titles (<= 80 chars) and descriptions (<= 500 chars)", () => {
    const title = suggestAtoBRouteTitle(
      "Shell BSD 4, Jl. Pahlawan Seribu, Tangerang Selatan, Banten, Indonesia",
      "Sirkuit Internasional Sentul, Kab. Bogor, Jawa Barat, Indonesia",
    );
    expect(title).toBe("Shell BSD 4 → Sirkuit Internasional Sentul");
    expect(title.length).toBeLessThanOrEqual(80);

    const longTitle = suggestAtoBRouteTitle("A".repeat(120), "B".repeat(120));
    expect(longTitle.length).toBeLessThanOrEqual(80);

    const desc = suggestAtoBRouteDescription({
      originLabel: "Shell BSD 4, Tangerang Selatan",
      destLabel: "Sirkuit Internasional Sentul, Kab. Bogor",
      profileLabel: "Motor",
      distanceLabel: "42,5 km",
      durationLabel: "1 j 15 mnt",
    });
    expect(desc).toContain("Rute A ke B");
    expect(desc).toContain("Motor");
    expect(desc).toContain("42,5 km");
    expect(desc.length).toBeLessThanOrEqual(500);
  });
});
