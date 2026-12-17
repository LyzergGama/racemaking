# RaceMAKING roadmap

Authoritative for phase and milestone status. Last updated 16 Dec 2026 (branch `feat/phase6-m4-arrival-verification`, base `main` at `defcf13`). Phase 5 sections below are historical and were not revised in that update.

Status labels: **Done**, **In progress**, **Planned** (named in the repository, scope not yet specified), **Undefined** (no definition exists in the repository). Where a statement comes from a source other than a committed file, the source is named. Design detail lives in the ADRs, not here.

## Completed

| Phase | Scope | Record |
|---|---|---|
| 0 | Architecture and stack proposal, approved 30 Nov 2026. The original proposal document is not committed; ADRs 0001-0004 are its record. | ADR 0001-0004 |
| 1 | Frontend shell with placeholder screens, Indonesian-only copy | `docs/phase1-report.md` |
| 2 | Authentication, profiles, route guards | ADR 0005 |
| 3 | Vehicle garage, modifications, private photo storage | ADR 0006 |
| 4 | Interactive map, geocoding adapters, route editor and route pages | ADR 0007, 0008 |

Phases 0-4 are on `main` (tip `a057238`, 1 Dec 2026). Local validation reported in `docs/phase1-report.md`: unit 20/20, pgTAP 73/73, Playwright 15/15. Supabase is local only; nothing is hosted.

## Phase 6: session participation (in progress)
- **M1: join requests, participants, private access (Done, #8).** ADR 0014.
- **M2: participation screens (Done, #9).** ADR 0015.
- **M3: countdown and directions (Done, #10, `defcf13`).** ADR 0016. Application code only.
- **M4: arrival verification and session start control (implemented on branch `feat/phase6-m4-arrival-verification`, base `defcf13`, not committed or merged).** ADR 0017. Organizer-opened check-in, foreground one-shot GPS check-in (default 100 m, 50-500 m), audited manual verification, shared +5 minute extensions (max 6), removal rules, in-app notifications, explicit Start gated by arrivals. Three forward-only migrations (`20261215000001-3`).
- **Tracked, not scheduled: pre-production security remediation E.** Participant RPCs still serve the private meeting point and route after `ends_at` until `expire_sessions` runs. See `docs/gap-db-expiry-access.md`. Needs an owner decision; M4 does not change it.

## Phase 5: sessions and approved venues (in progress)

### M1: database core and hardening (Done)
Commits `f8495cd` (sessions core) and `228ddd3` (hardening). Database only; no application code changed.
- `sessions` table, status state machine, `transition_session`, RIDE/COMPETE grouping derived from category.
- `approved_venues` (admin-curated, closed-course flag, permitted categories, evidence in a private bucket), `verify_venue`, `suspend_venue`.
- Location privacy: trigger-derived `public_location` (venue location, or centre of a 0.05 degree grid cell), precise `meeting_point` owner-only, residential confirmation, 2 km venue proximity rule.
- Hardening H1, M1, M2, M3, L1.
- Tests: 190 pgTAP plans across six files (27+17+29+67+31+19), reported passing locally by the project owner. Not re-executed in the documentation checkpoint.

### M2: discovery, route linkage, expiry (Done: implemented and validated on real local Supabase)
Specification and decisions: **ADR 0009**. Scope:
1. Public session discovery RPC with an explicit safe-column projection (public statuses: published, open, full).
2. Public/private access boundaries for sessions.
3. `routes.session_id` foreign key (`ON DELETE SET NULL`), owner-match validation, convoy-only eligibility.
4. Privacy-safe public route exposure.
5. Database expiry function with authorization (scheduling is Phase 9).
6. Location-leakage regression tests, RLS and authorization tests.
7. CI job that runs the pgTAP suite (see ADR 0009, "Testing requirements").

M2 is database-only, like M1. It does not change M1 behavior, including the 0.05 degree grid.

M2 implementation status (details and decisions: ADR 0009, "M2 implementation record"; hand-over: `docs/handover-phase5-m2.md`):
- Done in the patch series: route-to-session link (scope item 3), public discovery (1, 2; `title`, `area_label` and `destination_label` withheld from the public projection since 3 Dec 2026, columns unchanged), expiry function (5), pgTAP CI job (7).
- Scope item 4 (public route exposure) is implemented but **withheld at launch** (ADR 0009, Q2 amendment of 3 Dec 2026): EXECUTE on `get_public_session_route` is revoked from every role. Private routes stay owner-only; participant access is Phase 6.
- Real Supabase validation: 414/414 pgTAP assertions pass across 12 test files on the local Supabase stack (PostgreSQL 17). `npm run db:reset` and `npm run db:test` passed, and GitHub Actions `check` and `database` jobs passed.
- Open: Q3 (sparse areas), Q6, Q7 (rate limit), Q8.

### M3, M4, M5 (Done, merged to `main`)
Per the repository history: M3 map discovery (#2), M4 session management (#3), M5 route and session integration (#4; convoy needs exactly one route to publish, community event optional, other categories prohibited). Their own records are the PR descriptions and `docs/m4-frontend-handover.md`.

### M6: venue administration, track configurations, RACE SESSION enforcement (in progress)
Design record: **ADR 0010**.
- **M6-A: venue catalogue and administration (implemented on branch `feat/phase5-m6a-venue-administration`, not merged).** Separate `venues` catalogue with lifecycle (DRAFT, UNDER_REVIEW, APPROVED, REJECTED, SUSPENDED, ARCHIVED) and verification (UNVERIFIED, PARTIALLY_VERIFIED, VERIFIED) as independent fields, admin-only RPCs and RLS, append-only audit history, duplicate protection, reference coordinates only, links and verification sources, admin UI at `/admin/venues`, and 19 idempotent candidate seeds (names only). Sessions and `approved_venues` are unchanged.
- **M6-B: venue boundaries and track configurations (implemented on branch `feat/phase5-m6b-boundaries-track-configurations`, not merged).** PostGIS boundary per venue, multiple track configurations per venue (layout, start/finish gate, direction), each with its own lifecycle, verification, evidence links and audit; approval gated on valid geometry, verified evidence and containment in the approved boundary; admin UI extends `/admin/venues`. No data seeded; no route matching or race authorization (M6-C). See [ADR 0011](adr/0011-venue-boundaries-track-configurations.md).
- **M6-B: planned.** Verified geographic boundaries and actual track configurations (one venue, many configurations).
- **M6-C: implemented on branch `feat/phase5-m6c-track-session-validation`, not merged.** Bridge `approved_venues.catalogue_venue_id`, `sessions.track_configuration_id`, PostgreSQL enforcement of approved venue + approved matching track configuration + boundary containment on create/publish/open/start, eligible venue/track picker. See ADR 0012. Public discovery also excludes competitive sessions whose venue, boundary or track is no longer eligible.
- **M6-D: implemented, uncommitted.** Venue and track integration on session screens and the map. `get_session_venue_geometry` (public-safe boundary and, for eligible COMPETE sessions, the approved layout and gates), optional venue for RIDE, geometry on the owner detail page and the discovery map and sheet. No change to M6-C enforcement, RLS or grants. See [ADR 0013](adr/0013-session-venue-geometry-integration.md).

### Earlier note on M3 and later work (historical, superseded by the sections above)
No milestone beyond M2 is defined in the repository. Evidence of remaining work, offered as candidates for the owner to confirm, not as commitments:
- `/create` and `/sessions` are disabled placeholder pages; the map's discovery is RPC-backed (`src/features/map/discovery/`, `sessions_in_bounds`); the dev-only synthetic points were removed.
- `supabase/seed.sql` notes an approved-venues sample arrives in Phase 5. M6-A adds in-app venue administration (`/admin/venues`); `approved_venues` itself still has no UI.

## Planned

| Phase | Scope | Source |
|---|---|---|
| 6 | Join requests and approvals; participants (drives `open` <-> `full`); participant access to precise points and full routes. **M1 (database) is merged: see [ADR 0014](adr/0014-join-requests-and-participants.md). M2 (join requests UI: rider request/withdraw/leave, organizer approve/reject/remove, participant-only meeting point and route) is implemented, not merged: see [ADR 0015](adr/0015-join-requests-ui.md).** Notifications and any later milestone are not defined. | M1 migration header; ADR 0003; ADR 0014; ADR 0015 |
| 7 | Not defined in the repository. A `/chats` placeholder page and a `message` rate-limit policy exist, but no phase assignment is recorded. | Undefined |
| 8 | Reports and moderation | ADR 0006; ADR 0004 (removal of competitive-style challenges at non-venue locations) |
| 9 | Scheduled execution of session expiry (the function itself is M2) | ADR 0009 |

## Blockers to broader public alpha

Not blockers for M2 implementation, which targets local and closed testing.
- **Rate limiting:** the limiter is a no-op (`src/lib/rate-limit/index.ts`); policies such as `session_create` exist but nothing enforces them. A real adapter is required before anonymous or open sign-up exposure. Not implemented in M2.
- **Sparse-area location privacy:** decision pending (ADR 0009, Q3).
- **CI coverage:** CI runs lint, typecheck, unit tests and build, plus a `database` job that runs pgTAP against local Supabase. Both `check` and `database` are required by the `main` branch ruleset. Playwright passed locally (15/15) but is not currently run in CI.
- **Hosting:** none; Supabase is local.
- **Map and geocoding terms:** a paid map plan and a self-hosted or alternative geocoder are needed for public launch (ADR 0007; terms to be re-checked before launch).
- **Legal and policy documents:** no terms of service, privacy policy or moderation policy exist in the repository.
- **Moderation:** Phase 8 is not started; free-text fields (title, description, labels) are unmoderated.

## Housekeeping (unscheduled)
- README still describes Phases 0-4 only apart from the link to this file.
- `.env.example` lists only two of the map variables named in ADR 0007.
- `src/proxy.ts` guards `/routes` and `/update-password` in addition to the paths listed in ADR 0005.
- ADR 0008 says routes attach to "convoy and touring" categories; the schema has no touring category. ADR 0009 supersedes that wording: convoy only.

## Open decisions
Tracked as Q1-Q8 in ADR 0009. Unresolved items are not to be guessed during implementation.
