# ADR 0018: Nearby discovery with fixed 100 km radius (Phase 7)

Status: specification and implementation record on branch `feat/phase7-nearby-discovery` (base `main` at `0becbdf`, PRs #1–#12 merged).
Labels: **Locked** (owner product & security requirements), **Assumed** (engineering choices consistent with existing ADRs), **Open / Pre-Launch Blocker** (unresolved risks explicitly tracked, not claimed solved).
Builds on ADR 0003 (location privacy), ADR 0009 (session privacy and discovery), ADR 0012 (track validation), ADR 0013 (venue geometry), ADR 0014 (join requests and participants), ADR 0015 (participation UI), and ADR 0017 (arrival verification and check-in roster freeze).

## Context

Verified repository state at `0becbdf`:
- Public discovery currently uses `public.sessions_in_bounds(p_west, p_south, p_east, p_north, p_zoom, p_category, p_vehicle_kind, p_within)` (`20261202000004`, amended in `20261203000002` and `20261208000002`). It queries any viewport across Indonesia, aggregates into cells at zoom ≤ 8, and refetches on every map `moveend`.
- `public.sessions.public_location` (`extensions.geography(Point, 4326) not null`) stores the verified venue coordinate for venue sessions, or the deterministic 0.05° grid-cell centre (~5.5 km) derived by trigger from `meeting_point` (`20261202000002`). It has GiST index `sessions_public_location_gix`.
- `public.session_venue_listable(p_venue_id, p_category, p_track_id)` (`20261208000002`) encapsulates the M1 + M6-C public listability gate for venue and COMPETE sessions.
- `public.sessions.vehicle_kind` is nullable (`-- null means any`, `20261202000001`). Existing `sessions_in_bounds` applies `(p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)` so filtering by `car` or `motorcycle` includes sessions open to any vehicle (`vehicle_kind IS NULL`), as verified in `sessions_discovery.test.sql` and ADR 0009.
- Arrival check-in (`20261215000001`–`20261215000003`, ADR 0017) adds `public.session_checkins` and trigger `checkin_roster_freeze` (`join_requests_zz_freeze` and `session_participants_zz_freeze`), blocking both new join requests and new participant admissions once check-in opens. Existing `sessions_in_bounds` still reports frozen `open` sessions identically to joinable `open` sessions.
- Strict participant private-access expiry (`20261224000001`, merged in PR #12) cuts off `get_joined_session` and `get_joined_session_route` at `now() >= ends_at`.
- `src/features/arrival/location.ts` provides foreground one-shot GPS exclusively for arrival check-in.
- `/map` has a non-functional `Cari lokasi` placeholder bar. `/sessions` is authenticated-only and currently renders only "Sesi saya" (organizer sessions).

## Locked decisions

### D1. Fixed 100,000 m discovery boundary anchored to device GPS
- Discovery is restricted to a fixed radius of **100 km / 100,000 metres**, hard-coded server-side (`c_radius_m constant double precision := 100000`). The RPC never accepts a client-supplied radius.
- The discovery origin is obtained from a single foreground device GPS reading (`navigator.geolocation.getCurrentPosition`).
- **Map viewport ≠ discovery boundary.** Users may pan and zoom the map freely. Panning and zooming move only the camera: they never change the discovery origin, never expand the 100 km boundary, and never trigger discovery RPC requests.
- No session outside the 100,000 m radius from the active origin may ever be returned.
- **Re-center** moves the map camera back to the existing origin and boundary. It makes zero GPS calls and zero RPC calls.
- **Refresh Location** requests a fresh one-shot foreground GPS reading, discards results from the previous origin, establishes a new fixed 100 km boundary, and queries nearby sessions for the new origin.
- Forbidden capabilities: no `watchPosition`, no background location tracking, no manual origin picker, no "Search This Area", no nationwide fallback, and no persistence of user GPS coordinates to `localStorage`, `sessionStorage`, IndexedDB, cookies, URL query parameters, or database tables. Exact coordinates live in application memory only.
- Fail-closed location-required state: if location permission is denied, unavailable, timed out, unsupported, or in an insecure context, the UI displays a clear explanation and a retry button and makes **zero** discovery RPC calls.
- Identical discovery rules, origin semantics, 100 km radius, RPC, filters, sorting, and fail-closed location handling apply to both **MAP** (`/map`) and **SESSIONS** (`/sessions?tab=nearby`).

### D2. Dedicated discovery location helper
- Nearby discovery uses its own helper (`src/features/map/discovery/location.ts`) and in-memory origin store (`src/features/map/discovery/originStore.ts`).
- `src/features/arrival/location.ts` (Phase 6 M4 check-in) is not modified.

### D3. Database RPC `public.sessions_nearby`
Added in forward-only migration `supabase/migrations/20261229000001_sessions_nearby.sql`.

Signature:
```sql
public.sessions_nearby(
  p_lat double precision,
  p_lng double precision,
  p_category public.session_category default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null,
  p_sort text default 'distance'
) returns jsonb
```

Security and execution contract:
- `SECURITY DEFINER`, `set search_path = ''`, `revoke all ... from public`, explicit `grant execute ... to anon, authenticated`. No public `SELECT` policy is added to `public.sessions`, `public.routes`, or `public.session_checkins`.
- Input validation (raises `22023` on failure):
  - `p_lat` and `p_lng` are required, finite, and within WGS84 bounds (`p_lat between -90 and 90` and `p_lng between -180 and 180`). `NULL`, `NaN`, `+Infinity`, and `-Infinity` are rejected.
  - `p_within` is `null` or in `('24h', '7d', '30d')`.
  - `p_sort` defaults to `'distance'` (including when `null` is passed) and must be in `('distance', 'starts_at')`.
  - `p_category` and `p_vehicle_kind` are enum types (invalid enum literals fail with `22P02`).
- Spatial filtering and distance:
  - Origin point: `v_origin := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography`.
  - Radius predicate: `extensions.st_dwithin(s.public_location, v_origin, c_radius_m)` (GiST-indexable against `sessions_public_location_gix`, verified with `EXPLAIN`).
  - Distance: `round(extensions.st_distance(s.public_location, v_origin))::integer` computed exclusively from `s.public_location`, never `s.meeting_point`.
- Visibility and filter parity:
  - `s.status in ('published', 'open', 'full')`
  - `s.ends_at > now()` (excludes sessions at or past `ends_at`)
  - `(s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id))`
  - `(p_category is null or s.category = p_category)`
  - Vehicle filter: `(p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)`. Verified against `sessions_core.sql` (`vehicle_kind -- null means any`), ADR 0009, and `sessions_discovery.test.sql`: avoids broken `COALESCE` NULL equality when `p_vehicle_kind IS NULL` while preserving existing "open to any vehicle" (`s.vehicle_kind IS NULL`) matching when a vehicle filter is selected.
  - Time window: `(v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))`
- Sorting and cap:
  - Hard cap `c_cap constant integer := 500` with `limit c_cap + 1` and `truncated` boolean.
  - Deterministic ordering before truncation:
    - `'distance'`: `distance_m asc, starts_at asc, id asc`
    - `'starts_at'`: `starts_at asc, distance_m asc, id asc`
- Explicit public-safe projection (GeoJSON `FeatureCollection`):
  - Top-level keys: `type`, `radius_m` (`100000`), `sort`, `truncated`, `features`.
  - Geometry: `Point` at `s.public_location` rounded to 6 decimals.
  - Feature properties allowlist (exactly 11 keys):
    `id`, `category`, `vehicle_kind`, `status`, `starts_at`, `ends_at`, `capacity`, `venue_id`, `venue_name`, `distance_m`, `accepts_requests`.
  - Never returned: `title`, `description`, `requirements`, `area_label`, `destination_label`, `organizer_id`, `meeting_point`, `residential_confirmed`, `location_visibility`, `created_at`, `updated_at`, `active_count`, `seats_left`, check-in metadata (`opened_at`, `opened_by`, `radius_m`, `deadline`, `extensions_used`), or route geometry.

### D4. Joinability layers and frozen check-in state
Join authority remains strictly in PostgreSQL across three distinct layers:
1. **Request submission (`request_to_join`):** enforces authentication, organizer exclusion, `status = 'open'`, `ends_at > now()`, non-membership, rejection/removal finality, 20-pending-request cap, duplicate prevention, and `join_requests_zz_freeze` (no `session_checkins` row).
2. **Admission (`approve_join_request` + `session_participants_guard`):** enforces organizer ownership, `status in ('open', 'full')`, `ends_at > now()`, live seat capacity under `FOR UPDATE` session lock, and `session_participants_zz_freeze` (no `session_checkins` row).
3. **Check-in freeze (`session_checkins` + `checkin_roster_freeze`):** once a `session_checkins` row exists, both new join requests and new participant admissions fail with `23514`.

Public discovery exposes one derived boolean `accepts_requests`:
```sql
s.status = 'open'
and s.ends_at > now()
and not exists (select 1 from public.session_checkins c where c.session_id = s.id)
```
This allows the UI to distinguish:
- Visible & not open yet: `status = 'published'`, `accepts_requests = false`.
- Visible & accepting requests: `status = 'open'`, `accepts_requests = true`.
- Visible & full: `status = 'full'`, `accepts_requests = false`.
- Visible & **frozen (check-in opened)**: `status = 'open'`, `accepts_requests = false`.

Frozen sessions remain visible in discovery with a clear non-joinable badge/message and **no enabled Request button**. Existing active participants retain access to their private session detail and leave controls; pending requesters retain withdraw controls; PostgreSQL remains authoritative on every mutation. No check-in metadata, `active_count`, or `seats_left` is exposed.

### D5. MAP (`/map`) and SESSIONS (`/sessions`)
- **MAP (`/map`):**
  - Acquires one-shot foreground GPS on entry (or reuses the in-memory session origin if already acquired in the same SPA session), draws a geodesic 100 km boundary circle (`DiscoveryBoundaryOverlay`), and frames the boundary on origin acquisition and Re-center.
  - Renders accessible DOM markers (`DiscoveryMarkersLayer`) grouped by public location (`groupIntoSpots`), preserves `VenueGeometryOverlay`, `JoinPanel`, category/vehicle/time filters, adds sort control (`distance` | `starts_at`), distance display, truncation notice, frozen/non-joinable state, Re-center button (camera-only), Refresh Location button (fresh GPS), and fail-closed location-required UI.
  - Removes the non-functional `Cari lokasi` search placeholder bar.
  - Never attaches discovery RPC calls to map `moveend`, pan, or zoom events.
- **SESSIONS (`/sessions`):**
  - Remains authenticated-only via `src/proxy.ts`.
  - Preserves "Sesi saya" as the default tab with all existing status filters (`?status=...`), bookmarks, creation link, join requests link, notifications link, and organizer `SessionCard`.
  - Adds "Terdekat" tab (`?tab=nearby`) backed by the exact same nearby discovery hook, GPS origin, 100 km radius, `sessions_nearby` RPC, filters, sorting, and fail-closed location-required state.
  - Renders dedicated public-safe `NearbySessionCard` components (never reuses organizer `SessionCard`) with expandable `JoinPanel` and optional venue geometry schematic.

### D6. Coexistence and deferred cutover (M7-6)
- `public.sessions_in_bounds` and its existing grants (`anon, authenticated`) and pgTAP tests (`sessions_discovery.test.sql`) remain completely operational throughout M7-0 through M7-5.
- Revoking client execute access on `sessions_in_bounds` is intentionally deferred to a separate post-deployment cutover milestone (**M7-6**) and is **not** implemented in this phase.

## Security implications and unresolved pre-launch blockers

Phase 7 does **not** resolve the following documented pre-launch blockers:

1. **Q3 — Sparse-area location privacy (ADR 0009 D7, UNRESOLVED):**
   The deterministic 0.05° grid cell (~5.5 km) stored in `sessions.public_location` can still identify locations or repeat organizers in sparsely populated areas. `sessions_nearby` reads only `sessions.public_location` and does not alter M1 grid snapping.
2. **Q7 — Server-side rate limiting (ADR 0009 D8, UNRESOLVED):**
   `src/lib/rate-limit/index.ts` remains `NoopRateLimiter`. Because `sessions_nearby` is callable directly through PostgREST by `anon` and `authenticated`, a Next.js-only limiter cannot prevent scripted coordinate sweeping or radius-boundary probing against the RPC. Edge/gateway or database-level rate limiting is required before public launch.
3. **Production GPS request-body logging (UNRESOLVED PRE-LAUNCH BLOCKER):**
   Calling `POST /rest/v1/rpc/sessions_nearby` sends the user's transient device GPS coordinates (`p_lat`, `p_lng`) in the HTTP request body. Although PostgreSQL never stores `p_lat`/`p_lng` and the client keeps them only in memory, production infrastructure (Supabase API gateway / Kong, PostgREST logs, PostgreSQL `log_statement`, Vercel/CDN/WAF logs, or APM tooling) must be audited before public launch to ensure request bodies and SQL parameters containing user GPS coordinates are never logged or retained.

## Implementation milestones

- **M7-0 (Documentation):** ADR 0018, ROADMAP and README reconciliation.
- **M7-1 (Database):** `20261229000001_sessions_nearby.sql`, pgTAP suite `sessions_nearby.test.sql`, GiST index verification, `sessions_in_bounds` preserved.
- **M7-2 (Location & API):** `location.ts`, `originStore.ts`, `circle.ts`, `distance.ts`, updated `types.ts`, `request.ts`, `schema.ts`, `api.ts`, `controller.ts`, `useDiscovery.ts`, `spots.ts`, and unit tests.
- **M7-3 (MAP):** `DiscoveryBoundaryOverlay.tsx`, updated `MapScreen.tsx`, `DiscoveryPanel.tsx`, `DiscoveryFilters.tsx`, `DiscoveryMarkersLayer.tsx`, `markers.ts`, `JoinPanel.tsx` / `participation/model.ts` frozen state, removal of `Cari lokasi`.
- **M7-4 (SESSIONS):** `NearbySessionCard.tsx`, `NearbySessionsTab.tsx`, updated `/sessions` page with `Sesi saya` (default) and `Terdekat` tabs, component tests.
- **M7-5 (Verification):** Updated Playwright discovery E2E tests (`e2e-discovery/`), updated smoke E2E, full pgTAP database suite, unit tests, typecheck, lint, production build, and security/diff review.
- **M7-6 (Cutover — DEFERRED, NOT IN THIS PHASE):** Revoke `sessions_in_bounds` execute grants only after Phase 7 is deployed and verified in production.
