# Phase 5 M2 hand-over (3 Dec 2026)

Base: branch `phase-5-fresh`, commit `7a895b7` (docs: Phase 5 roadmap and ADR 0009). Series applied in order on branch `m2-series-v2`. Decisions: ADR 0009 (Q1, Q2, Q4, Q5 approved; Q2 amended 3 Dec 2026: public route geometry withheld at launch).

| Step | Adds | pgTAP plan |
|---|---|---|
| 0001 | `20261202000003_routes_session_link.sql`: FK `ON DELETE SET NULL`, `routes_one_per_session`, validation trigger, `link_route_to_session`, `unlink_route` (session-first lock order, audit C4), `routes_session_link.test.sql`; one flipped assertion in `routes_rls.test.sql` | 43 |
| 0002 | `20261202000004_sessions_discovery.sql`: `sessions_in_bounds`, shared `session_venue_listable` (C2), `sessions_discovery.test.sql` isolated from unrelated data (C1); includes the `starts_at >= now()` window | 55 -> 65 |
| 0003 | `20261202000005_public_session_route.sql`: `get_public_session_route` (Q2 8 km clip), `routes_public.test.sql` | 35 -> 47 |
| 0004 | `20261202000006_expire_sessions.sql`: `expire_sessions` (Q5), `sessions_expiry.test.sql` | 20 |
| 0005 | CI `database` job, ROADMAP, handover | 0 |
| Q2 amendment | `20261203000001_withhold_public_session_route.sql` (revoke EXECUTE from PUBLIC, anon, authenticated, service_role; no grant); `routes_public.test.sql` rewritten for denial | see above |
| Free-text amendment | `20261203000002_discovery_withhold_free_text.sql`: `CREATE OR REPLACE sessions_in_bounds` without `title`, `area_label`, `destination_label`; `sessions_discovery.test.sql` updated | 55 -> 65 |

Declared plans now total 190 existing + 43 + 65 + 47 + 20 = **365** (343 before the Q2 amendments, 355 after the route withholding).

## What is demonstrated, and what is not
Demonstrated (PostgreSQL 16 stand-in; **not Supabase**):
- Series without the Q2 amendment: **343/343** on a clean database and **343/343** on a populated database (the C1 isolation check). The earlier plan-50 series passed 338/338.
- Mutations (discovery window): removing the `starts_at >= now()` predicate in both tiers fails tests 46-47; in one tier fails 1 assertion; flipping `>=` to `<=` fails tests 31 and 46. Earlier mutations M1-M8 on the plan-50 series were all caught.
- C4 two-connection test (run on the plan-50 series; patch 0001 is byte-identical): the documented scenarios passed and the control (reverse lock order) deadlocked.
- After the free-text amendment: **365/365** on a clean and on a populated database. Mutants that restore `title`, `area_label` or `destination_label` to the points projection, or leak `area_label` into the cells tier, each fail the new assertions (3, 3, 3 and 2 failures). The replaced function kept its ACL, `SECURITY DEFINER`, `search_path` and `jsonb` return type, and differs from the 0004 body only in the three removed fields.
- After the route withholding: **355/355** on a clean and on a populated database. Re-granting EXECUTE to anon, authenticated, service_role or PUBLIC, or adding an executable wrapper, fails the new assertions (3, 4, 2, 10 and 1 failures respectively).
- Route-start exposure: on a constructed straight first segment, extending the first public segment back 8 km recovered the start to within about 32 m (a single case; an attempted 1000-route run failed on a script error and produced no result).

Synthetic, not reproduced here: Claude III's NumPy findings on repeated publication and cumulative disclosure (ADR 0009 amendment). Exploratory direction only; no real roads, users or PostGIS.

Unverified: everything on real Supabase (below).

## Stand-in limitation
The stand-in is PostgreSQL 16 with PostGIS 3.4 and pgTAP, stub `anon`/`authenticated`/`service_role` roles, stub `auth`/`storage` schemas, and default privileges granted to those roles on `public`. Supabase runs PostgreSQL 17 with its own roles, default privileges, extensions schema and CLI. No Supabase CLI, Docker or real Supabase run has occurred for any M2 file.

## Unresolved route-start exposure
`get_public_session_route` clips 8 km around both endpoints; the boundary is exactly 8 km from the start, so a straight first segment reveals the start to about 32 m. Not fixed. It is **not reachable by clients**: EXECUTE is revoked from every role (migration `20261203000001`), the function is kept, and Discovery never reads routes. Options for a later decision (none approved, none prototyped): whole-cell grid generalization plus removal of cells near both endpoints; stronger endpoint suppression (a larger radius or random offset alone does not stop straight-line extrapolation); or no public geometry. Re-enabling needs an owner decision, a changed derivation and validation on real PostGIS.

## Required real Supabase validation (not done)
1. `npm run db:reset && npm run db:test` on a real local Supabase, on an empty database and again after creating real sessions (C1 isolation); expect 365.
2. ACLs and default privileges: `select proname, proacl from pg_proc where proname in ('get_public_session_route','expire_sessions','sessions_in_bounds')`. Confirm `get_public_session_route` has no grant to anon, authenticated, service_role or PUBLIC; `expire_sessions` only service_role; discovery anon and authenticated.
3. PostGIS compatibility on Supabase's build: `st_buffer(geography, double precision, integer)`, `st_linemerge`, `st_snaptogrid`, `st_segmentize`.
4. The `search_path` regex in config assertions and the `service_role` role in the expiry and route tests.
5. The CI `database` job (unpinned `npx supabase`; not a required check).
6. C4 two-psql check below, on real Supabase.

## Manual check for C4 (two psql sessions, not automatable in pgTAP)
Session 1: `begin; delete from public.sessions where id = '<draft convoy id with a linked route>';` (leave open). Session 2: `select public.unlink_route('<that route id>');` as the owner. Session 2 must wait, not deadlock; after session 1 commits it returns without error (route already unlinked).

## Remaining risks
1. Nothing here has run on real Supabase (above).
2. Route-start exposure unfixed; mitigated by withholding. Public route geometry is out of scope until decided.
3. Q3 sparse-area grid privacy and Q7 rate limiting open. The spatial filter is a sequential scan and the cells tier has no scan bound (C3); fine at about 20,000 sessions.
4. `sessions_in_bounds` is a stable definer function; anonymous load is bounded only by the no-op rate limiter.
5. A race between publishing/starting a session and a venue being suspended is covered by M1 triggers only at transition time; discovery re-checks the venue on every read.
6. `expire_sessions` is not scheduled until Phase 9; discovery hides ended sessions by time meanwhile.
7. CI Supabase CLI unpinned; the `database` job is not yet required in branch protection.
8. Participant access to precise points and full routes is Phase 6 and undesigned. Free-text public fields: **resolved for discovery.** `title`, `area_label` and `destination_label` are no longer returned by `sessions_in_bounds` (migration `20261203000002`). The columns and their owner-only access are unchanged and nothing was deleted. Not done: a structured administrative-area label system (so no label is public), moderation of free text (Phase 8), and participant access to these fields (Phase 6). Other organizer-written free text is not public: `description` and `requirements` were already excluded.
9. Hygiene, not changed: several M1-era trigger and helper functions keep default PUBLIC EXECUTE (`routes_derive`, `enforce_route_limit`, `session_group`, `session_transition_allowed`, `sessions_before_insert`, `sessions_before_update`). None exposes route data.
