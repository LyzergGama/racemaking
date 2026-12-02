# Phase 5 M2 hand-over (2 Dec 2026)

Base: branch `phase-5-fresh`, commit `7a895b7` (docs: Phase 5 roadmap and ADR 0009). Five patches, applied in order. Decisions: ADR 0009 (Q1, Q2, Q4, Q5 approved).

| Patch | Adds | New pgTAP plan |
|---|---|---|
| 0001 | `20261202000003_routes_session_link.sql`: FK `ON DELETE SET NULL`, `routes_one_per_session`, validation trigger, `link_route_to_session`, `unlink_route` (session-first lock order, audit C4), `routes_session_link.test.sql`; one flipped assertion in `routes_rls.test.sql` | 43 |
| 0002 | `20261202000004_sessions_discovery.sql`: `sessions_in_bounds`, shared `session_venue_listable` (C2), `sessions_discovery.test.sql` isolated from unrelated data (C1) | 55 |
| 0003 | `20261202000005_public_session_route.sql`: `get_public_session_route` (Q2), `routes_public.test.sql` | 35 |
| 0004 | `20261202000006_expire_sessions.sql`: `expire_sessions` (Q5), `sessions_expiry.test.sql` | 20 |
| 0005 | CI `database` job, ROADMAP, this document | 0 |

Expected total after all patches: 190 existing + 43 + 55 + 35 + 20 = 343 assertions. These numbers are the declared plans, not results.

## Verification status
- Executed by the author: only `git apply --check` / `git am` of the series onto a scratch repository built from the baseline snapshot. No SQL, pgTAP, PostGIS or Supabase code was run (the authoring sandbox had no PostgreSQL).
- Written, not executed: every new or changed SQL migration and every pgTAP file. Treat all of it as unverified until `npm run db:reset && npm run db:test` passes on a real local Supabase.
- Run the suite twice: once on an empty database and once after creating a few real sessions, to confirm the C1 isolation holds.

## Final review pass (static review only; nothing executed)
Changes made after the first delivery:
- 0002: `p_within` now also requires `starts_at >= now()` (a session that already started no longer matches "starts within 24h"), in both tiers; ADR wording updated. Tests added: a running and an upcoming session in their own bbox (3 assertions) and negative and positive Infinity bbox rejections (2 assertions). Plan 50 -> 55.
- 0005: the CI job sets `npm_config_yes` so `npx supabase` never waits for an install prompt.
Checked by reading the SQL, no change needed:
- Active-session limit (M1 trigger counts draft, published, open, full, in_progress at insert; the 11th fails): link test A=7 and B=1; discovery A=9 (one slot of headroom), B=7, each of the 51 cap organizers exactly 10; public route A=9, B=4; expiry A=6, B=6, C=10 (the 11th insert is the intended failure). No fixture exceeds 10.
- 0001 `published -> in_progress`: allowed by `session_transition_allowed`; the M1 2-hour rule passes because the same UPDATE sets `starts_at = now() + 1 hour`.
- 0003 anon access: M1 revokes all table privileges from anon, so `select * from public.routes` fails with 42501 before RLS applies, exactly like the existing `routes_rls.test.sql` assertion. Authenticated users have SELECT plus RLS, so they get zero rows; that assertion already expects 0.
- 0004: fixtures and the isolation UPDATE only set status to `cancelled` or move `starts_at`/`ends_at` as the superuser; the M1 triggers check transitions (non-terminal -> cancelled is allowed) and the 2-hour start rule only for `in_progress`, and the cap only on INSERT.
- 0005: `db:start`, `db:reset` and `db:test` exist in `package.json` and match the workflow. The Supabase CLI is not pinned: it is not a dependency in `package.json` or the lockfile, and pinning would need either a new devDependency or a version number I cannot verify here. Pin it when you choose a version (for example add it as a devDependency).

## Manual check for C4 (two psql sessions, not automatable in pgTAP)
Session 1: `begin; delete from public.sessions where id = '<draft convoy id with a linked route>';` (leave open). Session 2: `select public.unlink_route('<that route id>');` as the owner. Session 2 must wait, not deadlock; after session 1 commits it returns without error (route already unlinked).

## Remaining risks
1. Unverified SQL (above). The most likely first failures: PostGIS function signatures (`st_buffer(geography, double precision, integer)`, `st_linemerge`, `st_snaptogrid`), the `search_path` regex in config tests, and the `service_role` role in the expiry tests.
2. Route clip boundary lies exactly 8 km from the start; with the public cell it narrows the start to an arc (ADR record, patch 3). Needs an owner decision.
3. Q3 sparse-area grid privacy, Q7 rate limiting: open. The spatial filter is a sequential scan and the cells tier has no scan bound (C3); fine at about 20,000 sessions, revisit before open launch.
4. `get_public_session_route` and `sessions_in_bounds` are stable definer functions; a very large number of anonymous calls is bounded only by the (no-op) rate limiter.
5. A race between a client publishing/starting a session and a venue being suspended is covered by M1 triggers only at transition time; discovery and the public route re-check the venue on every read.
6. `expire_sessions` is not scheduled until Phase 9; discovery and the public route hide ended sessions by time in the meantime.
7. The CI `database` job uses `npx supabase` without a pinned CLI version and is not yet a required check. Pin the version in `package.json` or the workflow, and require the job in branch protection.
8. Authorization of `expire_sessions` rests on grants (revoked from public, anon, authenticated; granted to service_role). Confirm on real Supabase that default privileges did not add a grant.
