import { describe, expect, it } from "vitest";
import { formatStepInstruction } from "@/features/navigation/instructions";
import { navigationRouteSchema } from "@/features/navigation/types";
import {
  INTERLINE_TRANSITLAND_VALHALLA_ROUTE_URL,
  RoutingError,
  ValhallaRoutingProvider,
} from "./routing";

/**
 * Optional LIVE integration test against Interline Transitland hosted Valhalla:
 *   POST https://transit.land/api/v2/routing/valhalla/route
 *
 * Run manually with credentials from environment variables (never printed or logged):
 *   TRANSITLAND_API_KEY=<your-key> npm run test:navigation:live
 *   # or:
 *   NAVIGATION_ROUTING_API_KEY=<your-key> npm run test:navigation:live
 *
 * Verifies real hosted endpoint behavior for:
 *   - `apikey` header authentication (never `Authorization: Bearer`)
 *   - `auto`, `motorcycle`, and `motor_scooter` costing models
 *   - `use_tolls: 0 | 1` behavior and honest `hasToll` / `tollAvoidanceEnforced` reporting
 *     along the Jakarta -> Sentul corridor (Tol Jagorawi vs Jl. Raya Bogor)
 *   - polyline6 decoding, maneuver mapping, Indonesian instructions, and Zod schema output validation
 */

const LIVE_API_KEY = (
  process.env.NAVIGATION_ROUTING_API_KEY ??
  process.env.TRANSITLAND_API_KEY ??
  ""
).trim();

// Jakarta (Semanggi) -> Sentul International Circuit, Bogor (~45 km, Tol Jagorawi vs arterial roads)
const JAKARTA_ORIGIN = { lat: -6.2215, lng: 106.8135 };
const SENTUL_DEST = { lat: -6.5352, lng: 106.8581 };

function assertIndonesiaRouteValid(
  route: Awaited<ReturnType<ValhallaRoutingProvider["calculateRoute"]>>,
  expectedProfile: "car" | "motorcycle" | "motor_scooter",
) {
  const parsed = navigationRouteSchema.safeParse(route);
  expect(parsed.success).toBe(true);
  expect(route.provider).toBe("valhalla_transitland");
  expect(route.profile).toBe(expectedProfile);
  expect(route.distanceM).toBeGreaterThan(20_000);
  expect(route.distanceM).toBeLessThan(150_000);
  expect(route.durationS).toBeGreaterThan(600);
  expect(route.coordinates.length).toBeGreaterThan(10);
  expect(route.steps.length).toBeGreaterThanOrEqual(2);

  for (const [lng, lat] of route.coordinates) {
    expect(lat).toBeGreaterThan(-11);
    expect(lat).toBeLessThan(6);
    expect(lng).toBeGreaterThan(95);
    expect(lng).toBeLessThan(141);
  }

  for (const step of route.steps) {
    expect(formatStepInstruction(step).length).toBeGreaterThan(0);
  }

  // Honest toll invariant: never report tollAvoidanceEnforced=true when hasToll is true or omitted
  if (route.hasToll === true || route.hasToll === undefined) {
    expect(route.tollAvoidanceEnforced).toBe(false);
  }
}

describe.skipIf(!LIVE_API_KEY)("Interline Transitland hosted Valhalla LIVE verification", () => {
  const provider = new ValhallaRoutingProvider({
    baseUrl: INTERLINE_TRANSITLAND_VALHALLA_ROUTE_URL,
    apiKey: LIVE_API_KEY,
    authScheme: "apikey",
    providerId: "valhalla_transitland",
  });

  it("calculates car (auto) routes with avoidTolls=false and avoidTolls=true and reports toll usage honestly", async () => {
    const tollAllowed = await provider.calculateRoute(
      {
        origin: JAKARTA_ORIGIN,
        destination: SENTUL_DEST,
        profile: "car",
        avoidTolls: false,
      },
      AbortSignal.timeout(20_000),
    );
    assertIndonesiaRouteValid(tollAllowed, "car");
    expect(tollAllowed.tollAvoidanceEnforced).toBe(false);

    const tollAvoided = await provider.calculateRoute(
      {
        origin: JAKARTA_ORIGIN,
        destination: SENTUL_DEST,
        profile: "car",
        avoidTolls: true,
      },
      AbortSignal.timeout(20_000),
    );
    assertIndonesiaRouteValid(tollAvoided, "car");

    console.info("[transitland-live] auto", {
      tollAllowed: {
        distanceM: Math.round(tollAllowed.distanceM),
        durationS: Math.round(tollAllowed.durationS),
        hasToll: tollAllowed.hasToll,
        tollAvoidanceEnforced: tollAllowed.tollAvoidanceEnforced,
        steps: tollAllowed.steps.length,
      },
      tollAvoided: {
        distanceM: Math.round(tollAvoided.distanceM),
        durationS: Math.round(tollAvoided.durationS),
        hasToll: tollAvoided.hasToll,
        tollAvoidanceEnforced: tollAvoided.tollAvoidanceEnforced,
        steps: tollAvoided.steps.length,
      },
    });
  });

  it("verifies live hosted motorcycle costing and use_tolls=0 behavior", async () => {
    try {
      const route = await provider.calculateRoute(
        {
          origin: JAKARTA_ORIGIN,
          destination: SENTUL_DEST,
          profile: "motorcycle",
          avoidTolls: true,
        },
        AbortSignal.timeout(20_000),
      );
      assertIndonesiaRouteValid(route, "motorcycle");
      console.info("[transitland-live] motorcycle", {
        distanceM: Math.round(route.distanceM),
        durationS: Math.round(route.durationS),
        hasToll: route.hasToll,
        tollAvoidanceEnforced: route.tollAvoidanceEnforced,
        steps: route.steps.length,
      });
    } catch (err) {
      if (err instanceof RoutingError && err.code === "motorcycle_profile_unsupported") {
        throw new Error(
          "Live Interline Transitland endpoint rejected costing=motorcycle (motorcycle_profile_unsupported)",
        );
      }
      throw err;
    }
  });

  it("verifies live hosted motor_scooter costing and use_tolls=0 behavior", async () => {
    try {
      const route = await provider.calculateRoute(
        {
          origin: JAKARTA_ORIGIN,
          destination: SENTUL_DEST,
          profile: "motor_scooter",
          avoidTolls: true,
        },
        AbortSignal.timeout(20_000),
      );
      assertIndonesiaRouteValid(route, "motor_scooter");
      console.info("[transitland-live] motor_scooter", {
        distanceM: Math.round(route.distanceM),
        durationS: Math.round(route.durationS),
        hasToll: route.hasToll,
        tollAvoidanceEnforced: route.tollAvoidanceEnforced,
        steps: route.steps.length,
      });
    } catch (err) {
      if (err instanceof RoutingError && err.code === "motorcycle_profile_unsupported") {
        throw new Error(
          "Live Interline Transitland endpoint rejected costing=motor_scooter (motorcycle_profile_unsupported)",
        );
      }
      throw err;
    }
  });
});
