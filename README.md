# RaceMAKING

Mobile-first automotive community and motorsport session discovery platform by DeadLast.ltd targeting Indonesia (**FIND YOUR OPPONENT.**).

## Project status

- **Phases 0–7 (DONE on `main` at `957e0d7`, PRs #1–#13):** architecture and foundation, frontend shell, authentication and profiles, vehicle garage, interactive map and routes, session management and public discovery, approved venue catalogue/boundaries/track configurations/geometry integration, join requests and participants, countdown and directions, arrival verification and start gates, strict participant private-access expiry at `sessions.ends_at`, and fixed 100 km device-GPS nearby discovery across MAP and SESSIONS (`sessions_nearby`, [ADR 0018](docs/adr/0018-nearby-discovery.md)). `sessions_in_bounds` remains operational until the separate post-deployment M7-6 cutover.
- **Phase 8 (M8-0 merged in PR #14; M8-1–M8-5 implemented and locally verified, pending PR review & physical mobile device field validation):** closed-circuit RACE session and lap timing at approved `track_configurations` ([ADR 0019](docs/adr/0019-race-timing-architecture.md)), including immutable `race_session_configs` snapshots, organizer session completion, PostGIS server-authoritative lap validation with immediate raw-GPS discard, foreground-only timing engine and temporary IndexedDB offline queue (30-minute delayed upload window), zero-touch OLED dark HUD, personal lap history (`/sessions/laps`), and anonymous post-end GROUP session results (`/sessions/results/[id]`, `web_unverified`, ADR 0014 A7 preserved). Drag / `point_to_point` timing, real-device mobile field validation, and hosted Supabase migrations remain separate gates.
- Detailed phase history, planned systems, and unresolved public launch blockers (including Q3 sparse-area privacy, Q7 server-side rate limiting, production GPS request-body logging audit, and real-device mobile timing validation): [docs/ROADMAP.md](docs/ROADMAP.md).
- Venue administration (M6-A) is at `/admin/venues`, administrators only; see [ADR 0010](docs/adr/0010-venue-catalogue.md). Promote a local test account with `update public.profiles set role = 'admin' where username = '...';` in Supabase Studio.

## Local setup

Local Supabase is the primary development environment and is deliberately separate from hosted Supabase. Never apply local migrations to hosted Supabase without explicit release approval.

1. Install Docker Desktop (or Docker Engine), then `npm ci`.
2. `npm run db:start` (first run downloads images). It prints the local API URL and anon/publishable key.
3. Copy `.env.example` to `.env.local` and fill `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (plus `NEXT_PUBLIC_MAP_STYLE_URL` for live tiles). Never commit `.env.local`; never expose a service-role key in `NEXT_PUBLIC_*`.
4. `npm run dev`, open http://localhost:3000. Confirmation and reset emails appear in the local Mailpit inbox at http://localhost:54324.
5. `npm run db:test` runs the pgTAP database test suite in `supabase/tests/`. `npm run db:reset` re-applies migrations from scratch locally.

Without `.env.local` the app still runs; the profile page shows a "not configured" notice and no routes are guarded.

## Checks

- Application checks: `npm run lint && npm run typecheck && npm test && npm run build`
- Database checks (requires local Supabase running): `npm run db:reset && npm run db:test`
- Real local Supabase/PostGIS timing integration (requires local Supabase running; zero mocked RPCs): `npm run test:integration:local`
- General E2E: `npx playwright test`
- Discovery E2E (mocked backend on `:3100`; no real database or map provider required): `npm run e2e:discovery`
- Timing E2E (isolated local mock Supabase on `:54398` + Next.js on `:3101`; UI/a11y flow only, no real database): `npm run e2e:timing`

Fonts load via `next/font/google` at build time, so production builds need internet access.
