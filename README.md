# RaceMAKING

Phases 0–4 completed: architecture and setup, frontend shell, authentication and profiles, vehicle garage, and interactive map/route editor. Supabase is running locally; nothing is hosted yet. Phase and milestone status: [docs/ROADMAP.md](docs/ROADMAP.md). Venue administration (M6-A) is at `/admin/venues`, administrators only; see [ADR 0010](docs/adr/0010-venue-catalogue.md). Promote a local test account with `update public.profiles set role = 'admin' where username = '...';` in Supabase Studio.

## Local setup
1. Install Docker Desktop, then `npm install`.
2. `npm run db:start` (first run downloads images). It prints the API URL and anon/publishable key.
3. Copy `.env.example` to `.env.local` and fill `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Never commit `.env.local`; never use a service-role key in `NEXT_PUBLIC_*`.
4. `npm run dev`, open http://localhost:3000. Confirmation and reset emails appear in the local inbox at http://localhost:54324.
5. `npm run db:test` runs the pgTAP RLS tests in `supabase/tests/`. `npm run db:reset` re-applies migrations.

Without `.env.local` the app still runs; the profile page shows a "not configured" notice and no routes are guarded.

## Checks
`npm run lint && npm run typecheck && npm test && npm run build`, then `npx playwright test`. Map discovery has its own mocked-backend e2e suite: `npm run e2e:discovery` (own dev server on :3100; needs Playwright browsers installed).
Fonts load via next/font/google at build time, so builds need internet access.
