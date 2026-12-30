# ADR 0020: Standalone In-App GPS Navigation

- **Status:** Implemented & hardened (on feature branch `feat/in-app-gps-navigation`; pending push, PR review, merge, external provider configuration, and real-device road validation)
- **Date:** 2026-12-30
- **Related ADRs:** [ADR 0003](0003-location-privacy.md) (Location privacy), [ADR 0007](0007-maps-and-geocoding.md) (Maps and geocoding), [ADR 0018](0018-nearby-discovery.md) (Nearby discovery 100 km fixed radius), [ADR 0019](0019-race-timing-architecture.md) (Closed-circuit RACE timing)

---

## 1. Context and Scope

RaceMAKING drivers and riders need a standalone, mobile-first automotive GPS navigation experience (`/navigate`) for everyday motorcycle and car journeys in Indonesia without leaving the application.

### Goals
- Provide continuous foreground live GPS tracking, interactive heading-up 3D / north-up 2D MapLibre map, live heading & compass, speedometer, destination search, motorcycle/car route calculation (with honest toll avoidance), turn-by-turn Indonesian instructions, live remaining distance & ETA, automatic off-route rerouting, start/stop/cancel controls, Screen Wake Lock, and clear error states.
- Reuse RaceMAKING's existing MapLibre/MapTiler configuration (`src/lib/map/provider.ts`, `src/components/map/colors.ts`), geocoding abstraction (`src/lib/geocoding/`), and geodesic math (`src/lib/geo/distance.ts`).
- Keep routing and geocoding providers completely replaceable behind server-side adapters, without hardcoding any third-party vendor or leaking secrets to client bundles.

### Non-Goals & Strict Isolation
- **Isolated from Phase 7 Discovery (`/map`):** Navigation never reads, alters, or expands the fixed 100 km discovery radius or `public.sessions_nearby` ([ADR 0018](0018-nearby-discovery.md)).
- **Isolated from Phase 8 RACE Timing:** Navigation uses its own foreground GPS helper (`src/features/navigation/gps.ts`) and never touches `src/features/timing/`, `race_session_configs`, `race_runs`, `race_laps`, or `src/features/arrival/location.ts` ([ADR 0019](0019-race-timing-architecture.md)).
- **No RIDE Timing or Competition:** Standalone GPS navigation provides everyday turn-by-turn travel guidance only; it never records competitive times, rankings, or leaderboards on public roads.
- **No Background Tracking or Location Sharing:** Foreground browser tab only; no background geolocation, no live location broadcasting, and no database persistence of user GPS coordinates or trip history.

---

## 2. Architecture Decisions

### 2.1 Replaceable Server-Side Routing Providers & Indonesian Profile Honesty (`src/lib/navigation/routing.ts`)
Client code never calls third-party routing providers directly and never holds routing API keys. All route requests flow through `POST /api/navigation/route` (`src/app/api/navigation/route/route.ts`), which enforces a 4 KB JSON request body limit (`readBoundedJsonBody`), validates input via Zod (`routeRequestSchema`), enforces both shared `rateLimiter.check("navigation_route", ...)` and a bounded per-instance burst limiter (`30 req / 60 s`), validates upstream responses against `navigationRouteSchema`, applies a 12-second abort timeout (with max 1 bounded retry on transient network/502/503/504 only), disables redirects (`redirect: "error"`), rejects SSRF metadata/credential URLs (`parseSafeProviderBaseUrl`), and returns `Cache-Control: private, no-store, max-age=0`.

Supported adapters behind `RoutingProvider`:
1. **Interline Transitland Hosted Valhalla (`NAVIGATION_ROUTING_PROVIDER=valhalla_transitland` or `transitland`, or `valhalla` targeting `transit.land`)** — `ValhallaRoutingProvider`:
   - **Endpoint:** `POST https://transit.land/api/v2/routing/valhalla/route` (defaults automatically for `valhalla_transitland`/`transitland`; avoids double `/route/route` if a full `/route` URL is supplied).
   - **Authentication:** Sends the server-side key (`NAVIGATION_ROUTING_API_KEY` or fallback `TRANSITLAND_API_KEY`) strictly in the HTTP `apikey` header — **NEVER** `Authorization: Bearer`. Fails closed (`503 routing_not_configured` / resolver returns `null`) if no key is configured, and maps upstream `401`/`403` to sanitized `502 provider_unavailable` without retrying or leaking credentials.
   - **Vehicle profiles:** Maps `car` → `auto`, `motorcycle` → `motorcycle`, and `motor_scooter` (Skutik) → `motor_scooter` (all isolated strictly to `src/features/navigation/types.ts` `VEHICLE_MODES`, leaving database `vehicle_kind` / Phase 7 / Phase 8 untouched). If the hosted endpoint rejects `motorcycle` or `motor_scooter` with HTTP `400`/`422` (e.g. Valhalla `error_code: 125` / costing error), the adapter fails explicitly with HTTP `422` (`motorcycle_profile_unsupported`) rather than silently falling back to `auto`.
   - **Honest `use_tolls` semantics:** Sends `costing_options.<costing>.use_tolls: 0` when `avoidTolls: true` (and `1` when `false`). Because Valhalla's `use_tolls: 0` is a soft preference rather than a hard exclusion, `ValhallaRoutingProvider` inspects `trip.summary.has_toll`, `leg.summary.has_toll`, `maneuvers[].toll`, and `trip.warnings`: it ONLY sets `tollAvoidanceEnforced: true` when `avoidTolls === true` AND the response explicitly confirms `has_toll === false` with zero toll maneuvers and zero toll warnings. If the returned route still uses a toll road (`hasToll: true`), omits `has_toll`, or emits a toll warning, `tollAvoidanceEnforced` is `false` and the UI displays an explicit warning banner (`routeContainsTollWarning` when `hasToll: true`).
   - **Preserved pipeline:** Precision-6 polyline decoding with truncation & WGS84 bounds validation (`decodePolyline6`), `units: "km"` (with safe `miles` fallback scaling), `language: "id-ID"` + consistent Indonesian maneuver mapping (`formatStepInstruction`), `bearing_after`, 12 s timeout/abort, bounded 1-retry on transient 502/503/504, `redirect: "error"`, and Zod `navigationRouteSchema` output validation.
2. **Self-hosted / generic Valhalla (`NAVIGATION_ROUTING_PROVIDER=valhalla`)** — `ValhallaRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; supports `auto`, `motorcycle`, and `motor_scooter` with identical honest `has_toll` / `use_tolls` verification. Uses `Authorization: Bearer` by default (or `apikey` when `NAVIGATION_VALHALLA_AUTH_SCHEME=apikey`), and automatically enforces `apikey` whenever the base URL targets `transit.land`.
3. **OSRM (`NAVIGATION_ROUTING_PROVIDER=osrm`)** — `OsrmRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; `car` defaults to `driving` (`NAVIGATION_OSRM_CAR_PROFILE`). **Motorcycle and motor_scooter routing require explicit `NAVIGATION_OSRM_MOTORCYCLE_PROFILE` / `NAVIGATION_OSRM_MOTOR_SCOOTER_PROFILE`** — if omitted, those requests fail explicitly with HTTP `422` (`motorcycle_profile_unsupported`) rather than silently routing two-wheelers onto car/toll roads. Toll avoidance (`exclude=toll`) is only sent and reported as `tollAvoidanceEnforced: true` when `NAVIGATION_OSRM_SUPPORTS_EXCLUDE=true`; otherwise `tollAvoidanceEnforced: false` and the UI displays an explicit manual-check warning.
4. **OpenRouteService (`NAVIGATION_ROUTING_PROVIDER=ors`)** — `OpenRouteServiceProvider`: requires `NAVIGATION_ROUTING_API_KEY` (server-only). Supports **car routing only** (`driving-car`, with `avoid_features: ["tollways"]`, normalizing 2D or 3D GeoJSON coordinates). Both `motorcycle` and `motor_scooter` requests fail explicitly with HTTP `422` (`motorcycle_profile_unsupported`) rather than silently substituting a car profile.

**Fail-closed & honesty policies:**
- When no routing provider is explicitly configured (or a Transitland key is missing), `resolveRoutingProvider()` returns `null` and `/api/navigation/route` responds with `503` (`code: "routing_not_configured"`). RaceMAKING never silently forwards live user coordinates to unconfigured third-party public demo servers.
- Even when `tollAvoidanceEnforced: true`, OpenStreetMap toll-road tagging in Indonesia is best-effort rather than a legal guarantee; riders must always follow physical road signage.
- **Live endpoint verification requirement:** Interline Transitland's published API documentation lists `auto`, `motorcycle`, `motor_scooter`, and `costing_options.<costing>.use_tolls`, but documentation alone does not guarantee live hosted endpoint support or real Indonesian corridor behavior. Actual hosted verification MUST be run with a real API key via `TRANSITLAND_API_KEY=<key> npm run test:navigation:live` (`src/lib/navigation/transitland.live.test.ts`), which tests `auto`, `motorcycle`, `motor_scooter`, and `use_tolls` across Jakarta → Sentul without printing credentials.

### 2.2 Replaceable Server-Side Destination Search (`src/lib/navigation/search.ts`, `src/lib/geocoding/apiHandler.ts`)
Destination searches flow through `POST /api/navigation/search` (sharing the unified `handlePlaceSearchRequest` handler with `POST /api/places/search` — see [ADR 0021](0021-global-place-search.md)) with 4 KB body cap, Zod input & output validation, dual shared + per-instance burst rate limiting (`45 req / 60 s`), per-attempt 5-second provider timeouts, `redirect: "error"`, SSRF-safe base URL validation, and `Cache-Control: private, no-store, max-age=0`:
- **Local coordinate shortcut:** Coordinate queries (e.g. `-6.535, 106.858`) resolve instantaneously locally via `parseCoordinateQuery` without external network calls, even when no external geocoder is configured.
- **Map-tap destination picker:** Clicking the map in `idle` mode selects a destination directly without requiring a text geocoder.
- **MapTiler Geocoding primary (`MAPTILER_API_KEY`, server-only):** Global autocomplete search (`language=id,en`, no hard country lock-in) prioritizing Indonesia by default or passive user GPS proximity when available; compliant with MapLibre display terms ([ADR 0007](0007-map-provider-and-geocoding.md)).
- **Self-hosted Photon automatic fallback (`PHOTON_BASE_URL`):** Reuses existing `PhotonProvider` (`src/lib/geocoding/photon.ts`, global mode) automatically via `FallbackGeocodingProvider` on eligible MapTiler failures (5xx, 429, 401/403, timeout/network, malformed JSON) with redirect blocking, Indonesian admin normalization, and strict WGS84 bounds checking.
- **Google Geocoding excluded:** Per [ADR 0007](0007-map-provider-and-geocoding.md), `GoogleGeocodingProvider` is never wired into MapLibre navigation UI.
- **Fail-closed policy:** Text search returns `503` (`code: "geocoder_not_configured"`) when neither `MAPTILER_API_KEY` nor `PHOTON_BASE_URL` is configured, while guiding the user to coordinate entry or map tap.

### 2.3 Pure Turn-by-Turn Engine, Map Matching & Rerouting (`src/features/navigation/geo.ts`, `NavigationScreen.tsx`)
`NavigationTracker` is a pure deterministic engine decoupled from React and MapLibre:
- **Windowed, heading-aware map matching (`projectOntoPolyline`):** Searches a physically reachable progress window around `hintAlongM` first (`[-60 m, +max(180 m, dt × 55 m/s)]`) and applies a `+45 m` penalty to opposite-direction segments (`headingDeltaDeg > 110°`), preventing false snaps onto parallel return lanes, U-turns, divided highways, or loops.
- **Off-route step lock & monotonic advancement:** Never advances `currentStepIndex` while `offRoute === true` or `accuracyM > 120 m`. Advances smoothly at `12 m` past maneuver vertices (or `6 m` when heading already aligns within `40°` of `bearingAfterDeg`).
- **False-arrival protection:** Requires `!offRoute`, `accuracyM <= 60 m`, `directDestDistM <= 35 m`, `remainingDistanceM <= 80 m`, and legitimate forward route progression (`totalDistanceM <= 120 m` or `maxProgressAlongM >= 45%`), preventing instant false arrival at the start of loop or out-and-back routes.
- **Sustained off-route rerouting & race protection:** Accuracy-adaptive off-route threshold (`clamp(45 m, 1.5 × accuracyM, 90 m)`), ignoring fixes with `accuracyM > 60 m`. Triggers after ≥ 4 s sustained deviation or ≥ 3 consecutive off-route fixes. `NavigationScreen` guards against races and loops via monotonic request sequence tokens (`routeReqSeqRef` / `rerouteReqSeqRef`), automatic cancellation of in-flight reroutes when returning to the original route (`< 25 m` for 2 fixes), exponential backoff (`10 s → 20 s → 40 s → 60 s`), auto-pause after 4 consecutive failures or permanent errors (`no_route_found`, `routing_not_configured`, `motorcycle_profile_unsupported`) while preserving the active route, and browser `online`/`offline` recovery.

### 2.4 Dedicated MapLibre Navigation Canvas (`src/features/navigation/NavigationMapCanvas.tsx`)
Reuses `resolveMapProvider`, `MAP_COLORS`, `INDONESIA_VIEW`, `classifyMapError`, and `ml.setWorkerUrl(...)` without altering the rotation-locked discovery `MapCanvas`:
- Enables 3D pitch (`pitch: 50`) and smooth heading-up bearing tracking toggled via the interactive Compass to 2D North-Up.
- Throttles stationary camera `easeTo` updates (skips redundant repaints when moved `< 1.5 m` and bearing changed `< 4°`) to minimize mobile GPU/battery/thermal load, and never logs raw error objects containing style URLs/keys to the browser console.
- Falls back cleanly to a tactical grid HUD when `NEXT_PUBLIC_MAP_STYLE_URL` is unconfigured.

### 2.5 Foreground GPS Quality Filtering, Wake Lock & Privacy (`src/features/navigation/gps.ts`)
- **Zero database migrations:** Standalone navigation creates no database tables or RPCs and stores zero coordinates in PostgreSQL or IndexedDB.
- **Foreground-only & poor-GPS filtering:** `startNavigationGps` drops hidden-tab updates, validates WGS84 ranges and accuracy (`<= 500 m`), rejects stale cached OS fixes (`> 15 s` old) and future-skewed timestamps, filters multipath GPS teleports (`> 75 m/s` & `> max(80 m, accSum)`) with 3-fix coherent post-tunnel re-acquisition, suppresses stationary jitter from spinning heading or inflating speed, applies light EMA speed and circular heading smoothing, and never fabricates heading or accuracy.
- **Screen Wake Lock with external release handling:** `requestNavigationWakeLock` subscribes to `sentinel.addEventListener("release", ...)` so OS-triggered releases (battery saver / screen lock) accurately update UI state and re-acquire cleanly on foreground visibility resume, accompanied by an explicit notice that browser GPS pauses when backgrounded or locked.

### 2.6 Session Details Integration (`SessionLogistics.tsx`, `sessionDestination.ts`, `/navigate?session=<uuid>`)
- **Dual buttons with RaceMAKING primary:** Both organizer (`/sessions/[id]`) and active participant (`/sessions/joined/[id]`) session detail pages display **NAVIGATE WITH RACEMAKING** (Signal Orange primary action) alongside the existing **Google Maps** external directions link as secondary fallback, for both COMPETE (approved venue) and RIDE (private meeting point) sessions.
- **Coordinate-free URL & server-side authorization:** The built-in link carries only the opaque session UUID (`/navigate?session=<uuid>`, generated via `racemakingNavigateHref`). Precise coordinates never appear in URL query parameters, browser history, analytics, or logs. `/navigate` (`force-dynamic`, `revalidate = 0`, `Cache-Control: private, no-store, max-age=0`) resolves the destination strictly on the server via `resolveSessionNavigationTarget`, reusing existing owner-scoped (`get_my_session`), active-participant-scoped (`get_joined_session`), and verified-only venue (`approved_venues.location`) queries with zero database migrations.
- **Strict expiry & explicit GPS opt-in:** Unauthorized, unauthenticated, expired (`now >= ends_at`), or missing-destination requests fail closed with clear alerts and zero coordinates. When a session destination is preloaded on `/navigate?session=<uuid>`, GPS is **never** activated automatically on page load — the user must explicitly activate GPS (`AKTIFKAN GPS & HITUNG RUTE`) and explicitly start turn-by-turn guidance (`MULAI NAVIGASI`). Open tabs also drop preloaded private destinations at `ends_at` via the server clock.

---

## 3. Configuration Requirements

All navigation routing and geocoding secrets remain **server-only** (never `NEXT_PUBLIC_*`):

| Variable | Required for | Notes |
|---|---|---|
| `NEXT_PUBLIC_MAP_STYLE_URL` | Vector basemap tiles on `/navigate` | Reuses existing MapLibre/MapTiler config; HUD still functions in tactical grid fallback without it. |
| `NAVIGATION_ROUTING_PROVIDER` | Route calculation & rerouting | `valhalla_transitland` (alias `transitland`), `valhalla`, `osrm`, or `ors` (ORS is car-only). Omit to fail closed (`routing_not_configured`). |
| `NAVIGATION_ROUTING_BASE_URL` | `osrm` or self-hosted `valhalla` | Optional for `valhalla_transitland` (defaults to `https://transit.land/api/v2/routing/valhalla/route`). Must not contain embedded credentials or link-local metadata IPs. |
| `NAVIGATION_ROUTING_API_KEY` | `valhalla_transitland` / `ors` (required), `osrm`/`valhalla` (optional) | Sent server-side only; sent as `apikey` header for Interline Transitland (never `Authorization: Bearer`). |
| `TRANSITLAND_API_KEY` | `valhalla_transitland` (fallback) | Used when `NAVIGATION_ROUTING_API_KEY` is unset, and read by optional `npm run test:navigation:live` without printing secrets. |
| `NAVIGATION_VALHALLA_AUTH_SCHEME` | Non-Transitland `valhalla` (optional) | `bearer` (default) or `apikey`. Ignored for `transit.land` URLs, which always enforce `apikey`. |
| `NAVIGATION_OSRM_CAR_PROFILE` | `osrm` (optional) | Defaults to `driving`. |
| `NAVIGATION_OSRM_MOTORCYCLE_PROFILE` | `osrm` motorcycle mode | **Required** to enable motorcycle mode on OSRM; never silently falls back to `driving`. |
| `NAVIGATION_OSRM_MOTOR_SCOOTER_PROFILE` | `osrm` motor_scooter mode | **Required** to enable `motor_scooter` (Skutik) mode on OSRM; never silently falls back to `driving`. |
| `NAVIGATION_OSRM_SUPPORTS_EXCLUDE` | `osrm` toll avoidance (optional) | Set `true` only if the OSRM instance supports `?exclude=toll`; otherwise UI warns toll avoidance is not enforced. |
| `NAVIGATION_GEOCODER_PROVIDER` | Text destination search | `maptiler`, `photon`, `disabled`, or omit for auto-select from configured keys. |
| `MAPTILER_API_KEY` | MapTiler text destination search | Server-only MapTiler API key (distinct from public style key). |
| `PHOTON_BASE_URL` | Self-hosted Photon text search | Origin of self-hosted Photon instance. |

---

## 4. External Blockers & Pre-Launch Validation Gates

1. **External routing/geocoding/tile provider provisioning & live Interline Transitland verification:** Production deployment requires configuring an explicit routing provider (e.g. `NAVIGATION_ROUTING_PROVIDER=valhalla_transitland` + `NAVIGATION_ROUTING_API_KEY` / `TRANSITLAND_API_KEY`, or self-hosted Valhalla / OSRM), optional geocoder (`MAPTILER_API_KEY` or `PHOTON_BASE_URL`), and `NEXT_PUBLIC_MAP_STYLE_URL`. **Before launch, execute `TRANSITLAND_API_KEY=<key> npm run test:navigation:live` with a real Interline Transitland key** to empirically verify live endpoint support for `motorcycle`, `motor_scooter`, and `use_tolls: 0` on Indonesian toll/arterial corridors (not yet executed in a credential-less development sandbox).
2. **Distributed rate limiting (Q7 / ADR 0009 D8):** Although `/api/navigation/route` and `/api/navigation/search` enforce a per-instance bounded in-memory burst limiter (`InMemoryBurstLimiter`), the shared `rateLimiter` remains `NoopRateLimiter`. Cross-instance serverless/edge rate limiting (Upstash/WAF) remains a hard external pre-launch blocker.
3. **Infrastructure request-body logging audit:** Production reverse proxies, Vercel/CDN/WAF logs, and APM tooling cannot be inspected from the repo and must be audited before launch so `POST /api/navigation/route` and `POST /api/navigation/search` request bodies containing live origin coordinates are never logged or retained.
4. **Browser-only foreground limits:** Web `watchPosition` pauses when the device locks or the browser moves to the background; voice TTS prompts and true background/lock-screen turn-by-turn guidance require future native Capacitor integration.
5. **Physical device road validation:** Automated Vitest and Playwright E2E suites verify routing adapters, poor-GPS filtering, map matching, rerouting races, Wake Lock lifecycle, and accessibility under simulated GPS streams, but real-world Android Chrome and iOS Safari road testing (actual GNSS multipath, motorcycle mount sunlight glare, Wake Lock OS behavior, battery, and thermal impact) remains required before public release.
