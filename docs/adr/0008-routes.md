# ADR 0008: Routes (Phase 4)
- `routes` is owner-owned with a plain nullable `session_id` and no foreign key. Phase 5 adds the FK to sessions and the rule that routes attach only to convoy and touring categories.
- Stored as `geography(LineString, 4326)`; GeoJSON in and out through `create_route` and `get_route` (security invoker, so RLS applies). Clients cannot set distance, endpoints, geometry edits or `session_id`; a trigger derives distance and endpoints from the geometry.
- Limits enforced at three levels (editor, server action with Zod, database CHECKs/triggers): 2 to 100 waypoints, at most 2,000 km (the app pre-check uses spherical distance, the database uses the spheroid and is authoritative), inside an approximate Indonesia bounding box, 50 routes per user.
- Waypoint count must equal the stored vertex count; waypoints are straight segments, with no snap-to-road.
- Editing a route's shape means drawing a new one; only title and description are editable.
- Drawing uses terra-draw (line and select modes, built-in undo/redo) with its MapLibre adapter. Distance helpers are a small haversine function instead of a Turf dependency.
- Public, coarsened or trimmed routes for non-participants are Phase 5.

## Addendum (2026-12-31): Dual Route Creation Methods — Manual & A to B
- `/routes/new` (`src/features/routes/RouteCreator.tsx`) exposes two explicit route creation methods with zero database migrations:
  - **Method A — Manual (`RouteEditor`):** Preserves the existing TerraDraw manual drawing workflow, validation, and saved route format unchanged.
  - **Method B — A to B (`AtoBRouteBuilder`):** Reuses the existing `/api/navigation/route` routing infrastructure ([ADR 0020](0020-in-app-gps-navigation.md)) and `GlobalPlaceSearch` ([ADR 0021](0021-global-place-search.md)) to generate road-following routes for `motorcycle`, `motor_scooter`, and `car` profiles with toll-avoidance preferences and honest toll warnings.
- **One-shot Current Location origin:** Users may choose **Current Location** (`src/features/routes/location.ts`) or **Select Starting Point** (search or direct map tap). GPS permission is requested **only** when the user explicitly selects Current Location using a single foreground `getCurrentPosition` call (no `watchPosition`, no background tracking). If GPS is denied, unavailable, timed out, or unsupported, the UI fails closed with clear guidance and never silently substitutes a fallback coordinate. Current Location is stored strictly as a static creation-time snapshot origin.
- **Zero-migration schema compatibility:** Generated road polylines from Valhalla/OSRM (often 200–3,000+ vertices) are deterministically simplified via local-meter Ramer-Douglas-Peucker (`src/lib/geo/simplify.ts`) into `<= 100` vertices while locking exact rounded start and end coordinates and preserving road curvature. Both Manual and A-to-B routes persist identically through the existing `createRoute` server action, `public.create_route` RPC, owner-only RLS policies, and `public.routes` constraints (`2..100` waypoints, `routes_vertices_match`, `<= 2,000 km`, Indonesia bounding box, 50 routes/user).
- **Post-save behavior:** Saving an A-to-B route redirects to `/routes/[id]` for review/editing and never automatically starts live GPS navigation.

