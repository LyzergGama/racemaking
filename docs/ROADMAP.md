# RaceMAKING — Project Roadmap

**Product:** RaceMAKING by DeadLast.ltd
**Tagline:** FIND YOUR OPPONENT.
**Market:** Indonesia
**Last updated:** 31 December 2026
**Main baseline:** `5035d04` (PRs #15–#21 merged)

This document is the authoritative project roadmap. It distinguishes completed work, current remediation, planned product systems, infrastructure and launch readiness. Implementation details and binding architectural decisions belong in the corresponding Architecture Decision Records (ADRs).

---

## 1. Product vision

RaceMAKING is a mobile-first automotive motorsport platform that helps drivers and riders discover activities, organize sessions, connect with automotive communities and compete at approved venues.

It is **not** a dating application, general social-media platform or racing game.

### Core product loop

**DISCOVER → CREATE → REQUEST → CONNECT → PARTICIPATE**

### Primary navigation

- MAP
- NAVIGATE (`/navigate` — standalone everyday GPS navigation)
- SESSIONS
- CREATE
- CHATS
- PROFILE

### Two sides of RaceMAKING

- **RIDE:** discover people, machines, routes, communities and activities.
- **RACE:** compete at approved venues, record validated laps and build a competitive record.

### Session categories

- `track_session`
- `drag_event`
- `meet_up`
- `convoy`
- `track_day`
- `community_event`

**COMPETE:** `track_session`, `drag_event`, `track_day`
**RIDE:** `meet_up`, `convoy`, `community_event`

There is no `touring` session type.

---

## 2. Current project status

| Area | Status |
|---|---|
| Architecture and application foundation | Complete |
| Authentication and profiles | Complete |
| Vehicle garage | Complete |
| Interactive map and routes | Complete (Phase 4 Manual builder preserved; A-to-B route creation via `/api/navigation/route` + `GlobalPlaceSearch` implemented on `feat/m10-poi-search-and-atob-routes`, [ADR 0008](adr/0008-routes.md)) |
| Session management | Complete |
| Approved venue infrastructure | Complete |
| Venue administration and track configurations | Complete |
| Session discovery and privacy | Complete (Phase 5 + Phase 7 M7-0–M7-5 merged in PR #13, `957e0d7`; M7-6 cutover deferred) |
| Session participation | Complete |
| Arrival verification and start gates | Complete |
| Strict participant private-access expiry | Complete (merged in PR #12, `0becbdf`; not yet applied to hosted Supabase) |
| Phase 7 nearby discovery (100 km fixed radius) | Complete (M7-0–M7-5 merged in PR #13, `957e0d7`; M7-6 cutover deferred; not yet applied to hosted Supabase) |
| Phase 8 RACE session and lap timing | Complete (M8-0–M8-5 merged in PRs #14–#15, `41de05e`; real-device field validation & hosted migrations remain separate gates) |
| Standalone In-App GPS Navigation (`/navigate`) & Session Built-In Navigation | Complete (merged in PRs #17–#18, [ADR 0020](adr/0020-in-app-gps-navigation.md); server routing/geocoding env config and real-device road validation remain external gates) |
| M9 — Fluid Mobile UI | Complete (merged in PR #19, `50a5232`) |
| M10 — Global Place Search & Map Discovery | Complete (core & diagnostics merged in PRs #20–#21, `5035d04`; dual concurrent MapTiler Geo + POI search enhancement merged in PR #22, [ADR 0021](adr/0021-global-place-search.md); server backend `MAPTILER_API_KEY` without HTTP-origin restriction & optional `PHOTON_BASE_URL` remain external env config) |
| Live Session Tracking, Session System Revamp (9 kinds + Garage) & Drive Telemetry | Complete (merged in PR #25, `5759868`, [ADR 0022](adr/0022-live-session-revamp-telemetry.md); hosted Supabase migrations require explicit approval) |
| Phase 9 — Session UX Revamp (Quick Join, Organizer Notifications, Acceptance & Reminders, Publish-by-Default, Organizer Dashboard, Live Session Chat & 9-Kind Visual Identity) | IMPLEMENTED · VALIDATED on `feat/phase-9-session-ux-revamp` ([ADR 0023](adr/0023-phase9-session-ux-revamp.md); hosted Supabase migration `20270102000004_phase9_session_ux_revamp.sql` requires explicit approval before applying to production) |
| Vercel deployment | Deployed |
| Hosted Supabase project | Configured; separate from local development (untouched by Phase 7/8/9/M9/M10 work) |
| Public launch readiness | Not ready |

A feature marked complete below refers to the implementation milestone. It does not imply that the entire product is ready for public launch.

---

## 3. Completed development

### Phase 0 — Architecture and foundation
**Status: DONE**

- Product architecture and technical direction.
- Initial database and authentication design.
- Initial project structure.

Records: ADR 0001–0004.

### Phase 1 — Frontend foundation
**Status: DONE**

- Mobile-first frontend shell.
- Initial navigation and placeholder screens.
- Indonesian-market interface foundation.

Record: `docs/phase1-report.md`.

### Phase 2 — Authentication and profiles
**Status: DONE**

- Supabase authentication.
- User profiles.
- Protected routes and authentication flows.

Record: ADR 0005.

### Phase 3 — Vehicle garage
**Status: DONE**

- Vehicle profiles.
- Vehicle modifications.
- Private vehicle photo storage.
- Garage-related permissions.

Record: ADR 0006.

### Phase 4 — Map and routes
**Status: DONE**

- Interactive map.
- Geocoding adapters.
- Route editor and route pages.
- Map integration.

Records: ADR 0007–0008.

### Phase 5 — Sessions, discovery and approved venues
**Status: DONE**

#### M1 — Database core and hardening
- Session schema and lifecycle.
- Session state transitions.
- RIDE/COMPETE classification.
- Approved venue infrastructure.
- Location privacy and authorization.
- Venue verification and suspension.

#### M2 — Discovery, route linkage and expiry
- Public session discovery RPC.
- Safe-column projections.
- Session privacy boundaries.
- Route-to-session relationships.
- Public route exposure withheld by default.
- Session expiry function.
- Database authorization and regression tests.

Scheduling `expire_sessions` remains future work.

#### M3 — Map discovery
- Map-based session discovery.
- RPC-backed discovery.
- Removal of development-only synthetic points.

#### M4 — Session management
- Session creation and management.
- Session lifecycle integration.

#### M5 — Route and session integration
- Route/session relationships.
- Convoy publication requirements.
- Category-specific route eligibility.

#### M6 — Venue administration and track integration
- M6-A: venue catalogue and administration.
- M6-B: venue boundaries and track configurations.
- M6-C: competitive-session venue and track enforcement.
- M6-D: venue geometry integration into session screens and map discovery.

**Phase 5 is complete.**

Records: ADR 0009–0013 and associated implementation documentation.

### Phase 6 — Session participation
**Status: M1–M4 DONE**

#### M1 — Join requests and participants
- Join requests and approval/rejection.
- Participant records and membership lifecycle.
- Capacity enforcement.
- Participant-specific private access.

Merged: PR #8.
Record: ADR 0014.

#### M2 — Participation experience
- Rider join and withdrawal flows.
- Organizer request management.
- Approve/reject actions.
- Participant removal and leaving.
- Joined-session experience.

Merged: PR #9.
Record: ADR 0015.

#### M3 — Countdown and directions
- Session countdown.
- Participant directions.
- Session navigation experience.

Merged: PR #10.
Record: ADR 0016.

#### M4 — Arrival verification and session start control
- Organizer-controlled check-in.
- Foreground, one-shot GPS check-in.
- Default 100 m verification radius, configurable from 50–500 m.
- Manual verification with audit history.
- Shared deadline extensions.
- Participant removal rules.
- In-app notifications.
- Explicit session start gated by arrival verification.

Merged into `main` at `6dc226f` and subsequent Phase 6 integration history.
Record: ADR 0017.

---

## 4. Completed remediation — M4 Remediation E

**Status: DONE (merged to `main` in PR #12 at `0becbdf`; not yet applied to hosted Supabase)**

Branch: `fix/m4-strict-participant-expiry` (merged)

### Strict participant private-access expiry

Owner decision: participant access to private meeting-point information and full routes ends exactly at `sessions.ends_at`.

Rules:

- Access is denied when `now() >= ends_at`.
- Applies to `open`, `full` and `in_progress` sessions.
- No additional 24-hour grace period.
- Organizer access remains unchanged.
- This controls private data access; it does not automatically transition session status to `expired`.

Implementation:

- New forward-only migration: `20261224000001_participant_private_access_strict_expiry.sql`.
- Updated `get_joined_session`.
- Updated `get_joined_session_route`.
- Updated regression tests and relevant documentation.

Validation recorded prior to PR #12 merge:

- Local Supabase database suite: 24 files, 1,213 assertions, PASS.
- TypeScript typecheck: PASS.

The original M1 migration remains untouched. This remediation has not been applied to hosted Supabase.

Reference: `docs/gap-db-expiry-access.md`.

---

## 5. Active & planned product systems

These distinguish active specification-backed implementation from planned product-level roadmap systems. Detailed acceptance criteria, security models and technical designs belong in their corresponding ADRs before implementation.

### Phase 7 — Nearby discovery and discovery experience
**Status: DONE (M7-0–M7-5 merged in PR #13, `957e0d7`); M7-6 cutover deferred**

Record: [ADR 0018](adr/0018-nearby-discovery.md).

#### Location-based discovery

- Discovery is strictly bound to a fixed **100 km / 100,000 m** radius hard-coded server-side (`public.sessions_nearby`) around the user's one-shot foreground device GPS location (kept in memory only).
- Map panning and zooming are camera-only and never change the discovery origin, expand discovery, or trigger RPC queries.
- Re-center is camera-only; Refresh Location obtains a fresh one-shot GPS reading and resets the boundary.
- No manual origin selection, nationwide fallback, "Search This Area", background tracking, or `watchPosition`.
- Identical discovery rules apply across MAP (`/map`) and SESSIONS (`/sessions?tab=nearby`).
- Show distance from the user's discovery origin to `sessions.public_location`, filter by category/vehicle/time window, sort by distance or start time, and clearly distinguish frozen check-in sessions (visible, non-joinable).
- Fail closed on GPS denial/unavailability/timeout/insecure/unsupported contexts with zero RPC calls.
- Keep `public.sessions_in_bounds` operational throughout M7-0–M7-5; revoking it is deferred to post-deployment cutover **M7-6**.

The 100 km radius is a discovery boundary, not permission to expose exact meeting points or full routes. Private location details remain protected by the existing authorization rules.

### Phase 8 — RACE session and lap timing
**Status: IMPLEMENTED LOCALLY (M8-0 merged in PR #14; M8-1–M8-5 implemented & verified on `feat/phase8-race-timing`; physical mobile device field validation & hosted deployment remain open)**

Record: [ADR 0019](adr/0019-race-timing-architecture.md).

RACE provides structured, server-validated closed-circuit lap timing at approved venues. It is not a public-road speed competition.

#### Approved Phase 8 scope

- **Approved track configurations directly:** Uses existing approved `track_configurations` (`sessions.track_configuration_id`) and `venue_boundaries`. Custom-route reuse/import for competitive sessions is deferred to Phase 9.
- **Closed-circuit continuous Start/Finish timing:** Initial Phase 8 scope covers closed-circuit layouts (`track_configurations.layout_kind = 'closed_circuit'`, eligible COMPETE categories `track_session` and `track_day`). Drag / `point_to_point` timing is deferred to a separately scoped milestone after M8-5.
- **Authorized participants only:** Active, arrival-verified session participants may record runs and laps; organizer-as-racer / solo organizer timing is out of scope initially. Existing manual COMPETE check-in (ADR 0017) remains unchanged.
- **Optional garage vehicle binding:** Riders may optionally bind an owned vehicle from `public.vehicles` when starting a run, validated server-side for ownership and `sessions.vehicle_kind` compatibility.
- **Immutable track geometry snapshots & account-deletion safety:** Approved venue boundary and track configuration geometry are snapshotted into a standalone immutable `race_session_configs` record when a RACE session starts (`-> in_progress`) with `ON DELETE SET NULL` parent links so later track edits never alter historical results, organizer account deletion is never blocked, and participants' personal lap history survives organizer deletion.
- **Phone-only foreground capture with zero raw-coordinate DB retention:** Explicitly started by the rider in the foreground during an active `in_progress` session; zero-touch operation while moving; no background tracking; no live position sharing. Completed lap packets may buffer temporarily in client-side IndexedDB during connectivity drops and are purged immediately on ack or sync-window expiry; the server validates submitted evidence and discards raw coordinates immediately after validation.
- **Personal history vs. private anonymous GROUP results (ADR 0014 A7 preserved):** Personal lap history is private to the recording rider (including rejected attempts and reasons). Shared GROUP session results show ranked **anonymous competitors** with only `is_me` identifying the caller's own row (zero usernames, aliases, names, UUIDs, avatars, or verification levels), opt-in to riders who arm timing and record ≥ 1 valid lap, visible only to the organizer and `active` or voluntarily `left` participants (never `removed` participants), and readable after session end through a results-only endpoint while private session/location access still expires strictly at `ends_at`.
- **Honest web verification boundary:** Browser-captured laps carry an explicit `web_unverified` / provisional label and **never** qualify for future Phase 11 official global or weekly leaderboards.

#### Continuous Start/Finish behavior

- Pre-grid run arming (`start_race_run`) happens online while `in_progress` and before `ends_at`.
- First valid forward crossing of `start_finish_line` starts the continuous timer and opens Lap 1.
- Subsequent valid forward crossings record completed laps and immediately open the next lap; crossing the line never stops the session timer.
- Missed crossings or GPS dropouts across the gate are never fabricated or split into qualifying laps.
- No crossing after `closed_at` (`completed`/`cancelled`) or `ends_at` qualifies; completed lap packets captured before cutoff may upload for up to 30 minutes after cutoff without ever extending private session/location access (`get_joined_session` / `get_joined_session_route` stay strictly expired at `ends_at`).

#### Timing and validation

- Client crossing detection drives live zero-touch HUD feedback only; PostgreSQL/PostGIS is the sole authority for persisted lap durations and qualification verdicts.
- Validate boundary containment, gate intersection and direction, GPS accuracy, stale/non-monotonic fixes, dropout gaps, corridor adherence, track progression, physics ceilings, and payload/burst caps before marking a lap valid.
- Reject invalid, incomplete, or unreliable attempts from shared group results while preserving them in personal history with machine-readable rejection reasons.
- Keep personal history, private shared group results, and future official global leaderboards strictly separated.

#### RACE safety boundary

- Competitive timing is restricted at the database layer to approved venues, eligible closed-circuit `track_configurations`, and active COMPETE sessions.
- Public-road RIDE sessions (`meet_up`, `convoy`, `community_event`) are explicitly excluded from Phase 8: no public-road timing, rankings, winners, rewards, or competitive results.
- Existing RaceMAKING safety, RLS, arrival, venue, and private-access-expiry systems remain intact.

#### Milestone sequence

- **M8-0 (DONE — merged in PR #14, `9e1e62f`):** ADR 0019 (`docs/adr/0019-race-timing-architecture.md`), ROADMAP and README alignment, cross-references.
- **M8-1 (IMPLEMENTED — local branch `feat/phase8-race-timing`):** Standalone immutable `race_session_configs` snapshot on `-> in_progress` (`20261230000001_race_session_configs_and_geometry.sql`, `ON DELETE SET NULL` parent FKs + trigger allowance for account-deletion safety, `closed_at` on `completed`/`cancelled`/`expired`), participant access to snapshot geometry during `in_progress` (updating `get_session_venue_geometry` + adding `get_race_session_config`), and explicit organizer `completeSession` (`in_progress -> completed`) control.
- **M8-2 (IMPLEMENTED & AUDIT-HARDENED — local branch `feat/phase8-race-timing`):** Timing schema (`20261230000002_race_timing_schema_and_validation.sql` + `20261230000003_race_timing_audit_hardening.sql`: `race_runs`, `race_laps`, `race_lap_audit`), default-deny RLS, authoritative PostGIS crossing/validation RPCs with bracketed lap evaluation, single precomputed 40 m geodesic corridor buffer, shift-invariant `trace_sha256` and non-overlapping valid-lap enforcement (`overlapping_lap`), bounded idempotent replay auditing, online-only `start_race_run`, immediate raw-coordinate discard, optional vehicle validation, 30-minute delayed lap upload window, anonymous post-end `get_session_race_results` (`closed_circuit` only; `is_me` only; organizer + `active` or post-start arrival-verified `left` participants minus `removed`), idempotency, payload/burst caps, pgTAP (1,443 total assertions across 28 files) and multi-connection concurrency race tests (`race_timing_race.sh`).
- **M8-3 (IMPLEMENTED & AUDIT-HARDENED — local branch `feat/phase8-race-timing`):** Isolated `src/features/timing/` pure crossing engine with `Polygon | MultiPolygon` boundary parity, SQL-matched GPS clock divergence rejection, gap-preserving `capLapFixes`, foreground `watchPosition` capture, optional `DeviceMotion` summary, Wake Lock wrapper, RTT server clock sync, temporary IndexedDB offline lap retry queue with server-clock-calibrated purge and immediate post-ack/expiry deletion, and unit tests.
- **M8-4 (IMPLEMENTED & AUDIT-HARDENED — local branch `feat/phase8-race-timing`):** Zero-touch dark OLED timing HUD (`RaceTimingHud`) with stationary 1.5 s hold-to-stop gesture, automatic foreground GPS termination on `>= 15 s` outside-venue exit, GPS-loss motion-lock recovery, post-end delayed sync banner (`OfflineLapSyncBanner` with server-clock calibration), personal lap history screen (`/sessions/laps`), dedicated post-end results-only anonymous GROUP session results screen (`/sessions/results/[id]`, `web_unverified` badges, `Cache-Control: private, no-store`), organizer board integration, Indonesian i18n copy (`messages/id.json`), and component tests.
- **M8-5 (AUTOMATED VERIFICATION COMPLETE — local branch `feat/phase8-race-timing`; physical device field testing & independent re-audit remain open):** Real local Supabase/PostGIS full-stack integration suite (`npm run test:integration:local` — zero mocked RPCs, verifying real `MultiPolygon` parsing and `<= 2 ms` TS↔PostGIS parity on a 500-vertex circuit), mocked Playwright closed-circuit race E2E & WCAG 2A/2AA a11y suite (`npm run e2e:timing`), Phase 1–7 regression, 30-concurrent 200-pt PostGIS benchmark (`p95 = 900.9 ms` on 5-vertex / `914.1 ms` on 500-vertex circuit, 30/30 valid), GPS logging audit, and adversarial security/RLS hardening. Physical Android Chrome & iOS Safari real-device field testing has NOT been performed in this sandbox and remains required before production rollout.

### Phase 9 — Route sharing and importing
**Status: PLANNED**

#### Route sharing

- Share routes using a share code.
- Import a route as an independent copy.
- Preserve route geometry.
- Preserve Start/Finish gate.
- Preserve track configuration and sector checkpoints where present.
- Keep the imported route independent from the original owner's route.

#### Competitive approval boundary

- Importing a route does not automatically grant competitive approval.
- Competitive use still requires an approved venue and eligible track configuration.
- Validate imported route data before it can be used for RACE timing.

### Phase 10 — Groups and Guilds
**Status: PLANNED**

Groups/Guilds are automotive communities and competitive identities. They are not team-versus-team racing.

#### Regular Groups

- Discover and find members.
- Build a community around automotive interests.
- Group chat.
- Group announcements.
- Member list and membership management.

#### Racing Groups

- Racing-focused community identity.
- Own group leaderboard/rankings.
- Display group affiliation alongside eligible rider records.
- Build a history of members' competitive achievements.

#### Important competition rule

Riders compete individually. Racing Groups provide identity and group rankings; they do **not** turn individual races into team-versus-team competitions.

### Phase 11 — Global and weekly RACE leaderboards
**Status: PLANNED**

#### Permanent Top Global

- Permanent all-time records.
- Fastest validated laps.
- Separate rankings by circuit and track configuration.
- Historical records remain available.
- Display rider and Racing Group affiliation where applicable.

#### Weekly leaderboards

- Weekly rankings reset every week.
- Rank each rider using their fastest valid lap recorded during that week.
- Keep historical weekly results available after reset.
- Separate rankings by circuit and track configuration.
- Display Racing Group affiliation where applicable.

#### Leaderboard integrity

- Only validated laps count.
- Invalid or unverified laps never qualify.
- Personal lap history and public leaderboard records remain distinct.
- Define ties, record corrections and moderation procedures before release.

### Phase 12 — Reports and moderation
**Status: PLANNED**

- User reporting.
- Session and route reporting.
- Moderation workflow.
- Administrative review.
- Abuse prevention and enforcement.
- Safety-related escalation and audit history.

### Phase 13 — Scheduled session expiry
**Status: PLANNED**

- Schedule execution of the existing `expire_sessions` function.
- Automate session lifecycle transitions.
- Monitor scheduled execution and failures.
- Test expiry behavior and recovery.

The expiry function already exists. Scheduling it is separate work. Strict participant private-access expiry is governed by `sessions.ends_at` and does not wait for this scheduled status transition.

### M11 — Live Session Tracking, Session System Revamp + Garage Integration & Drive Telemetry
**Status: IMPLEMENTED · VALIDATED (pending PR review & explicit cloud DB migration approval)**

See [ADR 0003](adr/0003-location-privacy.md) (revised) and [ADR 0022](adr/0022-live-session-revamp-drive-telemetry.md):

- **Live Session Tracking & Route Monitoring:** Opt-in, active-session-only real-time participant location sharing (`session_live_locations`, Supabase Realtime, strict RLS & server-side RPCs), Garage vehicle avatar above smoothly interpolated participant markers (reusing `GpsMarkerAnimator`, never feeding interpolated visual coordinates back into GPS/monitoring/DB), planned-route off-route & progress-along-route lag monitoring with persistence/cooldown deduplication and organizer notifications (`participant_off_route`, `participant_behind`).
- **Session System Revamp + Garage Integration:** 9-kind taxonomy (RIDE: `meet_up`, `group_ride`, `community_event`, `touring` with checkpoints, `premium_event` globally discoverable beyond 100 km with payments disabled/`coming_soon`; RACE: `track_day_solo`, `track_day_multiplayer` with preset circuit or `ST_CoveredBy` venue-bound custom route, `drag_race_solo`, `drag_race_multiplayer` with distance/timing config), backward-compatible legacy backfill, mandatory Garage vehicle selection on join (`vehicles.is_default`, empty-Garage block, immutable historical `vehicle_snapshot`), and live session roster with tappable participant detail cards.
- **Drive Telemetry (strictly separate from Phase 8 RACE timing):** Explicit foreground-only drive recording from raw validated GPS + optional DeviceMotion/DeviceOrientation IMU sensors, distance/avg/top speed, 0–100 km/h and 100/200/400/1000m splits, clearly labeled left/right lean angle estimates (unreliable readings rejected, zero fabrication), user-triggered Finish action replacing Stop on approach (never automatic), and owner-private Drive History (`/drives`, `/drives/[id]`).

---

## 6. Infrastructure and deployment

### Local development

Local Supabase remains the primary development environment.

Services include:

- Local Supabase API.
- PostgreSQL.
- Supabase Studio.
- Mailpit.
- Local authentication and database testing.

Validate database changes locally before considering hosted deployment.

### Hosted infrastructure

**Frontend**
- Vercel: `https://racemaking.vercel.app`

**Backend**
- Hosted Supabase project is configured.
- Hosted and local data are deliberately separate.
- Cloud is not an automatic mirror of local development.
- Do not apply local migrations to hosted Supabase without explicit release approval.

### Mapping
- MapLibre.
- MapTiler.
- Geocoding integration.

Production mapping is deployed and working.

### Future Android application
**Status: PLANNED**

- Capacitor packaging.
- Android application testing.
- Native platform integration where necessary.
- Release preparation.

The web application remains the primary development target.

---

## 7. Public launch blockers

Deployment does not mean public-launch readiness.

### Security and abuse prevention
- Replace the current no-op rate limiter with a real distributed implementation (Q7, ADR 0009 D8), covering both Next.js API routes (including `/api/navigation/route` and `/api/navigation/search` per ADR 0020, which currently pair `NoopRateLimiter` with a per-instance in-memory burst guard only) and edge/gateway or database-level protection for direct PostgREST RPC calls such as `sessions_nearby` and Phase 8 timing RPCs like `submit_lap_attempt` (a Next.js-only limiter can be bypassed for PostgREST; see ADR 0018, ADR 0019).
- Enforce rate-limit policies.
- Review authentication and signup protections.
- Verify RLS policies and RPC permissions.
- Review location privacy and abuse scenarios.

### Location privacy
- Resolve sparse-area location privacy decision Q3 in ADR 0009 (D7).
- Audit production infrastructure (Supabase API gateway/Kong, PostgREST, PostgreSQL `log_statement` and `log_min_duration_statement` slow-query parameter logging, reverse proxies, CDN/WAF, and APM) to confirm request bodies and SQL parameters carrying exact user GPS coordinates to `sessions_nearby` (ADR 0018), Phase 8 timing RPCs such as `submit_lap_attempt` (ADR 0019), and standalone navigation endpoints `/api/navigation/route` and `/api/navigation/search` (ADR 0020) are never logged or retained.
- Revalidate public and private location projections.
- Ensure the 100 km discovery radius does not weaken precise-location protections.

### RACE integrity and safety
Before competitive release (see [ADR 0019](adr/0019-race-timing-architecture.md)):
- Validate proposed GPS accuracy, dropout, and physics thresholds via real-device mobile field tests (M8-5) before public launch.
- Enforce `web_unverified` exclusion from official global/weekly leaderboards (Phase 11) until native Capacitor attestation and Phase 12 moderation/dispute procedures exist.
- Restrict competitive timing to approved venues and immutable closed-circuit `track_configurations` snapshots (M8-1–M8-2).
- Ensure public-road RIDE activities remain excluded from competitive timing and speed rankings.

### Communication and moderation
- Implement reporting and moderation.
- Define acceptable-use and abuse-handling processes.
- Define group ownership, membership and moderation permissions.

### Legal and policy
- Terms of Service.
- Privacy Policy.
- Moderation policy.

### Email delivery
- Configure a verified production email sender.
- Validate signup, recovery and authentication email delivery.

### Testing and operational readiness
- Maintain passing database tests.
- Maintain passing unit tests, typecheck, lint and production build.
- Evaluate Playwright CI integration.
- Verify production environment configuration.
- Establish deployment and database migration procedures.
- Test recovery and operational failure scenarios.

### Mapping and geocoding
- Review provider pricing and usage limits.
- Confirm production terms.
- Confirm geocoding provider suitability before public launch.

---

## 8. Housekeeping

- Update README to reflect current development beyond Phases 0–4.
- Reconcile `.env.example` with actual environment variables.
- Review historical ADR wording against current session categories.
- Keep roadmap statuses aligned with merged Git history.
- Keep local and hosted database migration histories documented.
- Remove obsolete implementation notes when superseded by newer ADRs.

---

## 9. Development workflow and engineering standards

These standards apply to manual development and coding agents.

1. Establish the current Git baseline before changing code.
2. Work in isolated feature branches or Git worktrees.
3. Define implementation scope and acceptance criteria.
4. Preserve existing database data and security boundaries.
5. Use forward-only migrations for database changes.
6. Run relevant automated tests.
7. Perform independent code and security review.
8. Require human approval for sensitive changes.
9. Verify the final diff before committing.
10. Merge through reviewed pull requests.

Coding agents may assist with implementation, testing, documentation and review. They do not replace architectural decisions, security review or owner approval.

Repository: https://github.com/LyzergGama/racemaking

---

## 10. Open architectural decisions

Unresolved decisions remain tracked in ADR 0009 as Q1–Q8.

Review relevant decisions before implementation. Developers and agents must not invent decisions to fill gaps.

New systems in Phases 7–13 require their own implementation plans and, where appropriate, ADRs before coding begins.

---

## 11. Roadmap status definitions

| Status | Meaning |
|---|---|
| DONE | Implementation completed and merged |
| IMPLEMENTED | Code exists but may not yet be merged |
| VALIDATED | Relevant tests or verification completed |
| IN PROGRESS | Active development |
| PLANNED | Future work not yet implemented |
| UNDEFINED | No approved implementation scope exists |

**Project principle:** A feature is not complete merely because code exists. Implementation, validation, security review and merge status must be recorded separately.
