# ADR 0008: Routes (Phase 4)
- `routes` is owner-owned with a plain nullable `session_id` and no foreign key. Phase 5 adds the FK to sessions and the rule that routes attach only to convoy and touring categories.
- Stored as `geography(LineString, 4326)`; GeoJSON in and out through `create_route` and `get_route` (security invoker, so RLS applies). Clients cannot set distance, endpoints, geometry edits or `session_id`; a trigger derives distance and endpoints from the geometry.
- Limits enforced at three levels (editor, server action with Zod, database CHECKs/triggers): 2 to 100 waypoints, at most 2,000 km (the app pre-check uses spherical distance, the database uses the spheroid and is authoritative), inside an approximate Indonesia bounding box, 50 routes per user.
- Waypoint count must equal the stored vertex count; waypoints are straight segments, with no snap-to-road.
- Editing a route's shape means drawing a new one; only title and description are editable.
- Drawing uses terra-draw (line and select modes, built-in undo/redo) with its MapLibre adapter. Distance helpers are a small haversine function instead of a Turf dependency.
- Public, coarsened or trimmed routes for non-participants are Phase 5.
