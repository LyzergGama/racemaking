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
1. **Valhalla (`NAVIGATION_ROUTING_PROVIDER=valhalla`)** — `ValhallaRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; natively supports both `motorcycle` (`costing: "motorcycle"`) and `car` (`costing: "auto"`) with `use_tolls: 0 | 1`, decodes precision-6 polylines with strict truncation & WGS84 bounds validation (`decodePolyline6`), and reports `tollAvoidanceEnforced: req.avoidTolls`.
2. **OSRM (`NAVIGATION_ROUTING_PROVIDER=osrm`)** — `OsrmRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; `car` defaults to `driving` (`NAVIGATION_OSRM_CAR_PROFILE`). **Motorcycle routing requires explicit `NAVIGATION_OSRM_MOTORCYCLE_PROFILE`** — if omitted, motorcycle requests fail explicitly with HTTP `422` (`motorcycle_profile_unsupported`) rather than silently routing motorcycles onto car/toll roads. Toll avoidance (`exclude=toll`) is only sent and reported as `tollAvoidanceEnforced: true` when `NAVIGATION_OSRM_SUPPORTS_EXCLUDE=true`; otherwise `tollAvoidanceEnforced: false` and the UI displays an explicit manual-check warning.
3. **OpenRouteService (`NAVIGATION_ROUTING_PROVIDER=ors`)** — `OpenRouteServiceProvider`: requires `NAVIGATION_ROUTING_API_KEY` (server-only). Supports **car routing only** (`driving-car`, with `avoid_features: ["tollways"]`, normalizing 2D or 3D GeoJSON coordinates). Motorcycle requests fail explicitly with HTTP `422` (`motorcycle_profile_unsupported`) rather than silently substituting a car profile.

**Fail-closed & honesty policies:**
- When no routing provider is explicitly configured, `resolveRoutingProvider()` returns `null` and `/api/navigation/route` responds with `503` (`code: "routing_not_configured"`). RaceMAKING never silently forwards live user coordinates to unconfigured third-party public demo servers.
- Even when `tollAvoidanceEnforced: true`, OpenStreetMap toll-road tagging in Indonesia is best-effort rather than a legal guarantee; riders must always follow physical road signage.

### 2.2 Replaceable Server-Side Destination Search (`src/lib/navigation/search.ts`)
All destination searches flow through `POST /api/navigation/search` (`src/app/api/navigation/search/route.ts`) with 4 KB body cap, Zod input & output validation, dual shared + per-instance burst rate limiting (`45 req / 60 s`), 8-second timeout, `redirect: "error"`, SSRF-safe base URL validation, and `Cache-Control: private, no-store, max-age=0`:
- **Local coordinate shortcut:** Coordinate queries (e.g. `-6.535, 106.858`) resolve instantaneously locally via `parseCoordinateQuery` without external network calls, even when no external geocoder is configured.
- **Map-tap destination picker:** Clicking the map in `idle` mode selects a destination directly without requiring a text geocoder.
- **MapTiler Geocoding (`MAPTILER_API_KEY`, server-only):** Scoped to Indonesia (`country=id`, `language=id`) with live GPS proximity bias; compliant with MapLibre display terms ([ADR 0007](0007-maps-and-geocoding.md)).
- **Self-hosted Photon (`PHOTON_BASE_URL`):** Reuses existing `PhotonProvider` (`src/lib/geocoding/photon.ts`) with optional proximity bias (`lat`/`lon`), redirect blocking, malformed JSON protection, and strict WGS84 bounds checking.
- **Google Geocoding excluded:** Per [ADR 0007](0007-maps-and-geocoding.md), `GoogleGeocodingProvider` is never wired into MapLibre navigation UI.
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

---

## 3. Configuration Requirements

All navigation routing and geocoding secrets remain **server-only** (never `NEXT_PUBLIC_*`):

| Variable | Required for | Notes |
|---|---|---|
| `NEXT_PUBLIC_MAP_STYLE_URL` | Vector basemap tiles on `/navigate` | Reuses existing MapLibre/MapTiler config; HUD still functions in tactical grid fallback without it. |
| `NAVIGATION_ROUTING_PROVIDER` | Route calculation & rerouting | `osrm`, `valhalla`, or `ors` (ORS supports car only). Omit to fail closed (`routing_not_configured`). |
| `NAVIGATION_ROUTING_BASE_URL` | `osrm` or `valhalla` | Self-hosted or contracted routing engine origin (must not contain embedded credentials or link-local metadata IPs). |
| `NAVIGATION_ROUTING_API_KEY` | `ors` (required), `osrm`/`valhalla` (optional) | Sent server-side only; never exposed to browser. |
| `NAVIGATION_OSRM_CAR_PROFILE` | `osrm` (optional) | Defaults to `driving`. |
| `NAVIGATION_OSRM_MOTORCYCLE_PROFILE` | `osrm` motorcycle mode | **Required** to enable motorcycle mode on OSRM; never silently falls back to `driving`. |
| `NAVIGATION_OSRM_SUPPORTS_EXCLUDE` | `osrm` toll avoidance (optional) | Set `true` only if the OSRM instance supports `?exclude=toll`; otherwise UI warns toll avoidance is not enforced. |
| `NAVIGATION_GEOCODER_PROVIDER` | Text destination search | `maptiler`, `photon`, `disabled`, or omit for auto-select from configured keys. |
| `MAPTILER_API_KEY` | MapTiler text destination search | Server-only MapTiler API key (distinct from public style key). |
| `PHOTON_BASE_URL` | Self-hosted Photon text search | Origin of self-hosted Photon instance. |

---

## 4. External Blockers & Pre-Launch Validation Gates

1. **External routing/geocoding/tile provider provisioning:** Production deployment requires configuring an explicit routing provider (Valhalla recommended for Indonesia motorcycle + toll support, or self-hosted OSRM with a motorcycle Lua profile + `exclude=toll`), optional geocoder (`MAPTILER_API_KEY` or `PHOTON_BASE_URL`), and `NEXT_PUBLIC_MAP_STYLE_URL`.
2. **Distributed rate limiting (Q7 / ADR 0009 D8):** Although `/api/navigation/route` and `/api/navigation/search` enforce a per-instance bounded in-memory burst limiter (`InMemoryBurstLimiter`), the shared `rateLimiter` remains `NoopRateLimiter`. Cross-instance serverless/edge rate limiting (Upstash/WAF) remains a hard external pre-launch blocker.
3. **Infrastructure request-body logging audit:** Production reverse proxies, Vercel/CDN/WAF logs, and APM tooling cannot be inspected from the repo and must be audited before launch so `POST /api/navigation/route` and `POST /api/navigation/search` request bodies containing live origin coordinates are never logged or retained.
4. **Browser-only foreground limits:** Web `watchPosition` pauses when the device locks or the browser moves to the background; voice TTS prompts and true background/lock-screen turn-by-turn guidance require future native Capacitor integration.
5. **Physical device road validation:** Automated Vitest and Playwright E2E suites verify routing adapters, poor-GPS filtering, map matching, rerouting races, Wake Lock lifecycle, and accessibility under simulated GPS streams, but real-world Android Chrome and iOS Safari road testing (actual GNSS multipath, motorcycle mount sunlight glare, Wake Lock OS behavior, battery, and thermal impact) remains required before public release.
