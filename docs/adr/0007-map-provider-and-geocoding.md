# ADR 0007: Map provider and geocoding (Phase 4)
Terms below were checked on 1 Dec 2026 from the providers' own pages. Re-check before launch; terms change.

## Tiles: MapTiler Cloud behind MapProviderConfig
- `src/lib/map/provider.ts` is the only code that assembles a style URL and key. Components receive a plain config; no provider name or URL appears in them. Env: `NEXT_PUBLIC_MAP_STYLE_URL`, `NEXT_PUBLIC_MAP_API_KEY`, `NEXT_PUBLIC_MAP_API_KEY_PARAM`, `NEXT_PUBLIC_MAP_ATTRIBUTION`, `NEXT_PUBLIC_MAP_LOGO_URL`, `NEXT_PUBLIC_MAP_LOGO_LINK`.
- MapTiler's free plan is limited to non-commercial use and R&D for commercial products, and requires MapTiler branding on screen. A public launch needs a paid plan: a config change only.
- The key is public in the browser by design. Restrict it to our origins (HTTP origins) in the provider dashboard. Never reuse another party's key.
- Attribution: style sources carry attribution, shown by MapLibre's attribution control; the provider logo is rendered from env. Floating panels are offset so neither is covered (`--map-*-inset`).
- Cluster layers are circle layers only: count labels need glyphs, which are provider-specific.

## Geocoding: GeocodingProvider with Photon and Google adapters
- Photon public server: fair use only, throttled to about 1 request per second, identified by User-Agent, and used by the evaluation script only. The app UI does not call it. Production needs a self-hosted Photon (`PHOTON_BASE_URL`) or another provider.
- Google Geocoding policy: results displayed on a map must be on a Google Map, and pre-fetching, caching or storing results is restricted (place IDs excepted). Our map is MapLibre, so Google is a benchmark only and cannot be the production geocoder for this map. Its adapter is server-side only, the key is never `NEXT_PUBLIC_`, results stay in memory, and the script writes no files.
- Evaluation guardrails: `--max-requests` hard cap (default 100, absolute 200), a request budget inside the adapter, and no URLs in error messages.
- The test set's expected coordinates are approximate and must be reviewed before trusting scores.
- **M10 Update ([ADR 0021](0021-global-place-search.md)):** Global place search across MAP, CREATE SESSION, NAVIGASI, and ROUTES reuses this `GeocodingProvider` layer with MapTiler Geocoding (`MAPTILER_API_KEY`, server-only) as primary and self-hosted Photon (`PHOTON_BASE_URL`) as optional automatic fallback; Google Geocoding remains strictly excluded from MapLibre runtime UI. Keep the browser map key (`NEXT_PUBLIC_MAP_STYLE_URL` / `NEXT_PUBLIC_MAP_API_KEY`, restricted by Allowed HTTP origins) strictly separate from the server-only `MAPTILER_API_KEY` (dedicated backend key with NO Allowed HTTP origins restriction, because server-to-server requests send no Origin/Referer header).
