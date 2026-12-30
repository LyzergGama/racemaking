# ADR 0020: Standalone In-App GPS Navigation

- **Status:** Implemented (on feature branch `feat/in-app-gps-navigation`; pending review, merge, and real-device mobile road validation)
- **Date:** 2026-12-30
- **Related ADRs:** [ADR 0003](0003-location-privacy.md) (Location privacy), [ADR 0007](0007-maps-and-geocoding.md) (Maps and geocoding), [ADR 0018](0018-nearby-discovery.md) (Nearby discovery 100 km fixed radius), [ADR 0019](0019-race-timing-architecture.md) (Closed-circuit RACE timing)

---

## 1. Context and Scope

RaceMAKING drivers and riders need a standalone, mobile-first automotive GPS navigation experience (`/navigate`) for everyday motorcycle and car journeys in Indonesia without leaving the application.

### Goals
- Provide continuous foreground live GPS tracking, interactive heading-up 3D / north-up 2D MapLibre map, live heading & compass, speedometer, destination search, motorcycle/car route calculation (with toll avoidance), turn-by-turn Indonesian instructions, live remaining distance & ETA, automatic off-route rerouting, start/stop/cancel controls, Screen Wake Lock, and clear error states.
- Reuse RaceMAKING's existing MapLibre/MapTiler configuration (`src/lib/map/provider.ts`, `src/components/map/colors.ts`), geocoding abstraction (`src/lib/geocoding/`), and geodesic math (`src/lib/geo/distance.ts`).
- Keep routing and geocoding providers completely replaceable behind server-side adapters, without hardcoding any third-party vendor or leaking secrets to client bundles.

### Non-Goals & Strict Isolation
- **Isolated from Phase 7 Discovery (`/map`):** Navigation never reads, alters, or expands the fixed 100 km discovery radius or `public.sessions_nearby` ([ADR 0018](0018-nearby-discovery.md)).
- **Isolated from Phase 8 RACE Timing:** Navigation uses its own foreground GPS helper (`src/features/navigation/gps.ts`) and never touches `src/features/timing/`, `race_session_configs`, `race_runs`, `race_laps`, or `src/features/arrival/location.ts` ([ADR 0019](0019-race-timing-architecture.md)).
- **No RIDE Timing or Competition:** Standalone GPS navigation provides everyday turn-by-turn travel guidance only; it never records competitive times, rankings, or leaderboards on public roads.
- **No Background Tracking or Location Sharing:** Foreground browser tab only; no background geolocation, no live location broadcasting, and no database persistence of user GPS coordinates or trip history.

---

## 2. Architecture Decisions

### 2.1 Replaceable Server-Side Routing Providers (`src/lib/navigation/routing.ts`)
Client code never calls third-party routing providers directly and never holds routing API keys. All route requests flow through `POST /api/navigation/route` (`src/app/api/navigation/route/route.ts`), which validates inputs via Zod (`routeRequestSchema`), checks the shared rate limiter (`navigation_route` policy), applies a 12-second abort timeout, and returns normalized `NavigationRoute` objects with `Cache-Control: private, no-store, max-age=0`.

Supported adapters behind `RoutingProvider`:
1. **OSRM (`NAVIGATION_ROUTING_PROVIDER=osrm`)** — `OsrmRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; supports distinct `NAVIGATION_OSRM_CAR_PROFILE` and `NAVIGATION_OSRM_MOTORCYCLE_PROFILE`, optional `NAVIGATION_OSRM_SUPPORTS_EXCLUDE=true` (`exclude=toll`), and optional Bearer `NAVIGATION_ROUTING_API_KEY`.
2. **Valhalla (`NAVIGATION_ROUTING_PROVIDER=valhalla`)** — `ValhallaRoutingProvider`: requires explicit `NAVIGATION_ROUTING_BASE_URL`; uses native `motorcycle` and `auto` costing with `use_tolls: 0 | 1` and decodes precision-6 polylines (`decodePolyline6`).
3. **OpenRouteService (`NAVIGATION_ROUTING_PROVIDER=ors`)** — `OpenRouteServiceProvider`: requires `NAVIGATION_ROUTING_API_KEY` (server-only) and supports `avoid_features: ["tollways"]`.

**Fail-closed policy:** When no routing provider is explicitly configured, `resolveRoutingProvider()` returns `null` and `/api/navigation/route` responds with `503` (`code: "routing_not_configured"`). RaceMAKING never silently forwards live user coordinates to unconfigured third-party public demo servers.

### 2.2 Replaceable Server-Side Destination Search (`src/lib/navigation/search.ts`)
All destination searches flow through `POST /api/navigation/search` (`src/app/api/navigation/search/route.ts`) with Zod validation (`searchRequestSchema`), `navigation_search` rate-limit policy, 8-second timeout, and `Cache-Control: private, no-store, max-age=0`:
- **Local coordinate shortcut:** Coordinate queries (e.g. `-6.535, 106.858`) resolve instantaneously locally via `parseCoordinateQuery` without external network calls, even when no external geocoder is configured.
- **Map-tap destination picker:** Clicking the map in `idle` mode selects a destination directly without requiring a text geocoder.
- **MapTiler Geocoding (`MAPTILER_API_KEY`, server-only):** Scoped to Indonesia (`country=id`, `language=id`) with live GPS proximity bias; compliant with MapLibre display terms ([ADR 0007](0007-maps-and-geocoding.md)).
- **Self-hosted Photon (`PHOTON_BASE_URL`):** Reuses existing `PhotonProvider` (`src/lib/geocoding/photon.ts`) with optional proximity bias (`lat`/`lon`).
- **Google Geocoding excluded:** Per [ADR 0007](0007-maps-and-geocoding.md), `GoogleGeocodingProvider` is never wired into MapLibre navigation UI.
- **Fail-closed policy:** Text search returns `503` (`code: "geocoder_not_configured"`) when neither `MAPTILER_API_KEY` nor `PHOTON_BASE_URL` is configured, while guiding the user to coordinate entry or map tap.

### 2.3 Pure Turn-by-Turn Engine & Automatic Rerouting (`src/features/navigation/geo.ts`)
`NavigationTracker` is a pure deterministic engine decoupled from React and MapLibre:
- **Polyline snapping:** Projects live WGS84 fixes onto route segments using a local equirectangular tangent plane with a 12 m forward-segment continuity bias (`projectOntoPolyline`) to prevent jump-backs on overpasses and overlapping roads.
- **Monotonic maneuver advancement:** Advances `currentStepIndex` once the vehicle progresses ≥ 15 m past a maneuver vertex, keeping upcoming distance-to-turn and next-step lookahead exact.
- **Dynamic ETA:** Smoothly blends route baseline duration with clamped live GNSS speed (`75%` baseline / `25%` live speed when speed ≥ 2 m/s and accuracy ≤ 25 m).
- **Arrival detection:** Triggers `arrived` when within 35 m of the final destination coordinate and ≤ 80 m of remaining polyline length.
- **Sustained off-route rerouting:** Computes an accuracy-adaptive threshold `clamp(45 m, 1.5 × accuracyM, 90 m)` and ignores fixes with `accuracyM > 60 m` to avoid urban canyon thrashing. Triggers `shouldReroute` only after ≥ 4 s sustained deviation or ≥ 3 consecutive off-route fixes, enforced with a 10 s reroute cooldown (`REROUTE_COOLDOWN_MS`). Failed reroutes retain the last known route with an explicit manual retry button.

### 2.4 Dedicated MapLibre Navigation Canvas (`src/features/navigation/NavigationMapCanvas.tsx`)
RaceMAKING's existing `MapCanvas` (`src/components/map/MapCanvas.tsx`) intentionally locks rotation and pitch for discovery and geometry editors. Navigation therefore uses a dedicated lazy-loaded `NavigationMapCanvas` that reuses `resolveMapProvider`, `MAP_COLORS`, `INDONESIA_VIEW`, `classifyMapError`, and `ml.setWorkerUrl(...)` while enabling:
- 3D pitch (`pitch: 50`) and smooth heading-up bearing tracking (`cameraMode: "heading_up"`) toggled cleanly via the interactive Compass to 2D North-Up (`"north_up"`).
- Passed (dimmed Ash) vs. remaining (Obsidian-cased Signal Orange) route geometry layers, Acid Lime live GPS puck, accuracy halo, and directional heading cone.
- User pan/rotate detection (`dragstart`/`rotatestart` on user events) that gracefully disengages follow mode and displays a one-tap **Pusatkan** (Re-center) button.
- Graceful fallback HUD when `NEXT_PUBLIC_MAP_STYLE_URL` is not configured so turn-by-turn guidance, compass, speedometer, and telemetry remain operational.

### 2.5 Foreground GPS, Wake Lock, and Privacy Boundaries (`src/features/navigation/gps.ts`)
- **Zero database migrations:** Standalone navigation creates no database tables or RPCs and stores zero coordinates in PostgreSQL or IndexedDB.
- **Foreground-only capture:** `startNavigationGps` drops incoming `watchPosition` callbacks whenever `document.visibilityState === "hidden"`, derives course-over-ground heading when native GNSS heading is absent (displacement ≥ 3 m), falls back to device compass orientation when stationary, and marks the signal `lost` after 12 s without a foreground fix (resetting displayed speed to `0 km/h`).
- **Screen Wake Lock:** `requestNavigationWakeLock` acquires a screen wake lock when active navigation starts, re-acquires it when returning to the foreground, and releases it immediately upon Stop, Cancel, Arrival, or unmount — displaying an honest fallback notice when unsupported by the browser.
- **No-store headers & zero credential/coordinate logging:** `next.config.ts` applies `Cache-Control: private, no-store, max-age=0` to `/navigate` and `/api/navigation/:path*`. Application error handlers (`RoutingError`, `MapTilerGeocodingProvider`, API routes) strip request URLs, coordinates, and API keys from error messages and responses.

### 2.6 Indonesia-Specific Vehicle Profiles & Cockpit Controls
- **Motorcycle default (`motorcycle`):** Defaults `avoidTolls = true` because motorcycles are prohibited on Indonesian toll roads (except specific designated bridges).
- **Car mode (`car`):** Defaults `avoidTolls = false`, with an explicit **Hindari tol** toggle available in both modes.
- **Distinct Stop vs. Cancel:** **Hentikan** stops active guidance and returns to route preview (preserving the selected destination); **Batal** cancels navigation completely and resets to idle search.

---

## 3. Configuration Requirements

All navigation routing and geocoding secrets remain **server-only** (never `NEXT_PUBLIC_*`):

| Variable | Required for | Notes |
|---|---|---|
| `NEXT_PUBLIC_MAP_STYLE_URL` | Vector basemap tiles on `/navigate` | Reuses existing MapLibre/MapTiler config; HUD still functions in tactical grid fallback without it. |
| `NAVIGATION_ROUTING_PROVIDER` | Route calculation & rerouting | `osrm`, `valhalla`, or `ors`. Omit to fail closed (`routing_not_configured`). |
| `NAVIGATION_ROUTING_BASE_URL` | `osrm` or `valhalla` | Self-hosted or contracted routing engine origin (e.g. `http://127.0.0.1:5000`). |
| `NAVIGATION_ROUTING_API_KEY` | `ors` (required), `osrm`/`valhalla` (optional) | Sent server-side only; never exposed to browser. |
| `NAVIGATION_OSRM_CAR_PROFILE` / `NAVIGATION_OSRM_MOTORCYCLE_PROFILE` | `osrm` (optional) | Defaults to `driving`. |
| `NAVIGATION_OSRM_SUPPORTS_EXCLUDE` | `osrm` (optional) | Set `true` if the OSRM instance supports `exclude=toll`. |
| `NAVIGATION_GEOCODER_PROVIDER` | Text destination search | `maptiler`, `photon`, `disabled`, or omit for auto-select from configured keys. |
| `MAPTILER_API_KEY` | MapTiler text destination search | Server-only MapTiler API key (distinct from public style key). |
| `PHOTON_BASE_URL` | Self-hosted Photon text search | Origin of self-hosted Photon instance. |

---

## 4. Known Limitations & Pre-Launch Gates

1. **Shared rate limiter (Q7 / ADR 0009 D8):** `/api/navigation/route` and `/api/navigation/search` call `rateLimiter.check(...)` with `navigation_route` / `navigation_search` policies, which currently resolve to `NoopRateLimiter` until distributed rate limiting (e.g. Upstash/edge WAF) is deployed.
2. **Infrastructure request-body logging audit:** As with `sessions_nearby` (ADR 0018) and `submit_lap_attempt` (ADR 0019), production reverse proxies, CDN/WAF, and APM platforms must be audited before launch so `POST /api/navigation/route` and `POST /api/navigation/search` request bodies containing live origin coordinates are never logged or retained.
3. **Browser-only foreground limits:** Web `watchPosition` pauses when the device locks or the browser moves to the background; voice TTS prompts and true background/lock-screen turn-by-turn guidance require future native Capacitor integration.
4. **Real-device road testing:** Automated Vitest and Playwright E2E suites verify routing adapters, turn progression, rerouting, Wake Lock handling, and accessibility under simulated GPS streams, but physical Android/iOS road validation (real GNSS multipath, urban canyons, motorcycle mount sunlight glare, and thermal/battery behavior) remains required before public release.
