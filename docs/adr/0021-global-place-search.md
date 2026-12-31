# ADR 0021: Global Place Search & Map Discovery (M10)

- **Status:** Implemented (M10 core & diagnostics merged in PRs #20–#21; dual MapTiler Geo + POI search & A-to-B route integration on `feat/m10-poi-search-and-atob-routes`)
- **Date:** 2026-12-30 (updated 2026-12-31)
- **Related ADRs:** [ADR 0003](0003-location-privacy.md) (Location privacy), [ADR 0007](0007-map-provider-and-geocoding.md) (Map provider and geocoding), [ADR 0008](0008-routes.md) (Routes), [ADR 0018](0018-nearby-discovery.md) (Nearby discovery 100 km fixed radius), [ADR 0020](0020-in-app-gps-navigation.md) (In-App GPS Navigation)

---

## 1. Context and Goals

RaceMAKING users need fast, reliable, Google Maps-style global place search across the app — for exploring places and specific POIs (e.g. fuel stations, cafés, circuits, landmarks) on **MAP** (`/map`), setting RIDE meeting points during **CREATE SESSION** (`/create`), searching everyday destinations in **NAVIGASI** (`/navigate`), and selecting manual canvas targets or A-to-B origins/destinations in **ROUTES** (`/routes/new`) — without introducing Google Places into MapLibre or adding a new paid vendor.

## 2. Architecture Decisions

### 2.1 Reuse & Extend Existing Server-Side Geocoding (`src/lib/geocoding/`, `src/lib/navigation/search.ts`)
- **Primary geocoder:** `MapTilerGeocodingProvider` (`MAPTILER_API_KEY`, server-only; optional SSRF-checked `MAPTILER_GEOCODING_BASE_URL`), compliant with MapLibre display terms ([ADR 0007](0007-map-provider-and-geocoding.md)).
  - **Dual concurrent Geo + POI queries:** MapTiler Geocoding excludes `poi` by default unless explicitly requested, causing specific POI queries (such as `"Shell BSD 4"`) to return only broader areas. `MapTilerGeocodingProvider.search()` therefore executes two concurrent MapTiler requests via `Promise.allSettled`:
    1. Geographic query: `types=address,road,place,neighbourhood,municipality,region,country`
    2. POI query: `types=poi`
    Both preserve `autocomplete=true`, `fuzzyMatch=true`, `language=id,en`, soft `proximity`, upstream headroom `limit` (`min(10, requestedLimit + 4)`), per-attempt 5 s timeout, and caller `AbortSignal`.
  - **Partial-success & abort resilience:** When both streams succeed, results are interleaved fairly and deduplicated before ranking; if only one stream succeeds, those results are returned immediately without triggering Photon fallback; if both fail (and the caller did not abort), the highest-priority sanitized `GeocodeError` (`401/403` > `429` > `400/422` > `504` > `502`) is thrown into the fallback chain. Caller `AbortSignal` aborts both fetches and never falls back.
  - **Strict browser vs. server key separation:** The browser map tile key (`NEXT_PUBLIC_MAP_STYLE_URL` / `NEXT_PUBLIC_MAP_API_KEY`) must stay restricted by **Allowed HTTP origins** in MapTiler Cloud. In contrast, the server-only `MAPTILER_API_KEY` must be a **dedicated backend key with NO `Allowed HTTP origins` restriction** (and no conflicting `Allowed User-Agent` restriction), because Node.js/Vercel server-to-server `fetch()` calls send no browser `Origin`/`Referer` header and MapTiler rejects origin-restricted keys with HTTP `403`.
- **Optional automatic fallback:** `FallbackGeocodingProvider` automatically falls back to self-hosted `PhotonProvider` (`PHOTON_BASE_URL`, global mode) on eligible MapTiler failures when both Geo and POI queries fail: network errors, independent per-attempt 5 s timeout, malformed JSON, and HTTP `401`, `403`, `408`, `429`, `5xx`. Caller-initiated aborts (`AbortError`) and validation errors (`400`, `422`) never fall back. When `PHOTON_BASE_URL` is unset, no fallback is wired (the runtime **never** silently calls the public fair-use `photon.komoot.io` server). Set `NAVIGATION_GEOCODER_FALLBACK=disabled` to opt out even when `PHOTON_BASE_URL` is set.
- **No Google Places / no fabricated results:** `GoogleGeocodingProvider` is never wired into app runtime (per ADR 0007). When neither provider is configured, the API fails closed with `503 geocoder_not_configured`; when configured providers fail, it returns an honest `502 provider_unavailable` (or `429 rate_limited`) and emits a strictly sanitized server diagnostic log (`event`, `provider`, `upstreamStatus`, `reason`, `fallbackConfigured`, `fallbackAttempted`) with zero secrets, URLs, queries, IPs, or coordinates. Direct coordinate queries (`-6.535, 106.858`) always resolve locally with zero network calls.

### 2.2 Global Coverage with Indonesia Priority & Fair Dual-Stream Ranking (`src/lib/geocoding/normalize.ts`)
- **No country lock-in:** Both MapTiler (`autocomplete=true`, `fuzzyMatch=true`, `language=id,en`, no `country=id` restriction) and Photon (`global: true`, no hard Indonesia `bbox`) return Indonesian and international results (cities, districts, neighborhoods, streets, addresses, landmarks, circuits, businesses/POIs).
- **Exact/strong name match priority + Indonesia tie-breaker:** When no user location is supplied, providers receive a soft Jakarta proximity anchor (`-6.2088, 106.8456`). `rankPlaceResults` scores using per-stream `streamRank` (preventing one stream's array order from burying the other), upstream `relevance`, tiered exact/prefix/substring/multi-token name matching (so exact POI matches like `"Shell BSD 4"` rank above broader `"BSD City"` area hits), a measured Indonesia tie-breaker (`+9`) that never buries exact international queries (`Tokyo`, `Nürburgring`, `Sepang`), and proximity as a soft ranking preference (never a hard distance cutoff).
- **Passive proximity bias only:** When the screen already has an in-memory user location (e.g. `/map` discovery origin or `/navigate` GPS fix), it is passed passively as proximity bias. Searching **never** prompts for GPS permission.
- **Normalization, classification & deduplication:** `normalizeIndonesianAdminPart` normalizes common Indonesian administrative variants (`Special Capital Region of Jakarta` → `DKI Jakarta`, `West Java` → `Jawa Barat`, `Kabupaten X` → `Kab. X`, duplicate `Jl. Jl.` cleanup) without altering non-Indonesian labels. `deduplicatePlaceResults` collapses identical `placeId`s, near-duplicate exact names within 150 m, near-duplicate contained names within 45 m (e.g. `"Shell BSD 4"` vs `"SPBU Shell BSD 4"` across Geo + POI streams), and identical normalized labels within 350 m, keeping the richer candidate. Honest provider attribution (`© MapTiler © OpenStreetMap contributors` or `Photon · © OpenStreetMap contributors`) and a `CADANGAN` fallback indicator are preserved through API responses and UI.

### 2.3 Single Shared API Handler (`POST /api/places/search` & `POST /api/navigation/search`)
Both `/api/places/search` and `/api/navigation/search` delegate to `handlePlaceSearchRequest` (`src/lib/geocoding/apiHandler.ts`):
- Bounded 4 KB JSON request body (`readBoundedJsonBody`), Zod input (`placeSearchRequestSchema`) and output (`placeSearchResultSchema`) validation (with safe string bounding in `toNavigationDestination` so verbose real-world addresses never trigger spurious `502` responses).
- Dual shared (`rateLimiter.check("navigation_search", ...)`) + in-memory per-instance burst limiter (`45 req / 60 s`).
- Strict `Cache-Control: private, no-store, max-age=0` headers (both per-response and route-level in `next.config.ts`).
- Zero Supabase queries, zero access to `sessions`, `routes`, `meeting_point`, or private user tables, and zero coordinate, query, IP, or API-key logging in application code.

### 2.4 Reusable Client Hook & Component (`src/features/search/`)
- `usePlaceSearch`: 260 ms debounce, `AbortController` request cancellation, monotonic sequence stale-response protection, normalized `query|roundedProximity|limit` duplicate-request suppression, `submit`, `retry`, `clear`, and `setQuerySilently`.
- `GlobalPlaceSearch`: WAI-ARIA 1.2 combobox (`<div role="search">` so it embeds safely inside HTML `<form>` containers), keyboard (`ArrowDown`/`ArrowUp`/`Enter`/`Escape`) + touch navigation, loading/empty/error/retry states, category icons/badges, and provider attribution footer.
- Reused across four surfaces without duplicating geocoding logic:
  1. **MAP (`/map`):** Camera-only `focusMapOnPlace` (fits `bbox` or flies/jumps respecting `prefers-reduced-motion`), distinct `SelectedPlaceOverlay` diamond pin + `SelectedPlaceCard` with Clear and coordinate-free `"Navigasi ke sini"` handoff via in-memory `AppShellState` (`pendingNavPlace`). **Preserves ADR 0018 strictly:** selecting or clearing a searched place never changes the fixed 100 km discovery origin and never triggers `sessions_nearby` or GPS requests.
  2. **CREATE SESSION (`/create`):** Embedded in RIDE meeting-point selection (`SessionForm`), moving the `MeetingPointPicker` pin and suggesting `areaLabel` only when empty.
  3. **NAVIGASI (`/navigate`):** Uses shared `usePlaceSearch` hook + consumes in-memory `pendingNavPlace` without putting coordinates in URL query params.
  4. **ROUTES (`/routes/new`):** Embedded in both **Manual** (`RouteEditor` canvas jump) and **A-to-B** (`AtoBRouteBuilder` origin & destination search pickers, per [ADR 0008](0008-routes.md)).

## 3. Remaining Production Prerequisites & Honest Limitations
- **Server configuration:** Production requires a dedicated backend-only `MAPTILER_API_KEY` (server-only, **no `Allowed HTTP origins` restriction** in MapTiler Cloud; commercial MapTiler plan required for public launch per ADR 0007) and optionally a self-hosted `PHOTON_BASE_URL` for automatic fallback. Without either variable, text search fails closed (`503 geocoder_not_configured`) while direct coordinate entry continues to work locally.
- **Distributed rate limiting (Q7 blocker):** The in-memory burst limiter is per-instance only; `NoopRateLimiter` remains active until a distributed store (e.g. Redis / Upstash) is configured before public launch.
- **Infrastructure request-body logging audit:** Application code never logs coordinates or queries, but hosting/edge access logs must be verified not to capture POST request bodies before public launch.
