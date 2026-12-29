# RaceMAKING — Project Roadmap

**Product:** RaceMAKING by DeadLast.ltd
**Tagline:** FIND YOUR OPPONENT.
**Market:** Indonesia
**Last updated:** 29 December 2026
**Current development branch:** `feat/phase7-nearby-discovery`
**Main baseline:** `0becbdf`

This document is the authoritative project roadmap. It distinguishes completed work, current remediation, planned product systems, infrastructure and launch readiness. Implementation details and binding architectural decisions belong in the corresponding Architecture Decision Records (ADRs).

---

## 1. Product vision

RaceMAKING is a mobile-first automotive motorsport platform that helps drivers and riders discover activities, organize sessions, connect with automotive communities and compete at approved venues.

It is **not** a dating application, general social-media platform or racing game.

### Core product loop

**DISCOVER → CREATE → REQUEST → CONNECT → PARTICIPATE**

### Primary navigation

- MAP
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
| Interactive map and routes | Complete |
| Session management | Complete |
| Approved venue infrastructure | Complete |
| Venue administration and track configurations | Complete |
| Session discovery and privacy | Complete (Phase 5); Phase 7 nearby replacement in progress |
| Session participation | Complete |
| Arrival verification and start gates | Complete |
| Strict participant private-access expiry | Complete (merged in PR #12, `0becbdf`; not yet applied to hosted Supabase) |
| Phase 7 nearby discovery (100 km fixed radius) | In progress (M7-0–M7-5 on `feat/phase7-nearby-discovery`; M7-6 cutover deferred) |
| Vercel deployment | Deployed |
| Hosted Supabase project | Configured; separate from local development (untouched by Phase 7 work) |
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
**Status: IN PROGRESS — M7-0–M7-5 on branch `feat/phase7-nearby-discovery` (M7-6 cutover deferred)**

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
**Status: PLANNED — major product system**

RACE provides structured timing and competitive records at approved venues. It is not a public-road speed competition.

#### Race session

- Create or join a RACE session at an approved venue.
- Reuse an eligible custom route and its track configuration.
- Support a defined Start/Finish gate.
- Use phone-only GPS/motion-based timing; mandatory external transponders are not required.
- Record a rider's personal lap history.
- Support shared GROUP session results.

#### Continuous Start/Finish behavior

- First valid crossing starts the timer.
- Subsequent valid crossings record laps.
- The timer continues running between laps; crossing the line does not stop the session timer.
- Store lap results for review and validation.

#### Timing and validation

- Detect and record lap attempts.
- Validate GPS/timing data before a lap can qualify for competitive rankings.
- Reject invalid, incomplete or unreliable results from leaderboards.
- Preserve personal timing history separately from public competitive records.
- Define anti-cheat, GPS accuracy, device limitations and dispute handling before launch.

#### RACE safety boundary

- Competitive timing is restricted to approved venues and eligible track configurations.
- Public-road RIDE routes must not become speed contests.
- RIDE route completion time may be private personal information; it must not produce public rankings, winners or rewards for faster public-road driving.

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
- Replace the current no-op rate limiter with a real implementation (Q7, ADR 0009 D8), including edge/gateway or database-level protection for direct PostgREST RPC calls such as `sessions_nearby` (a Next.js-only limiter can be bypassed).
- Enforce rate-limit policies.
- Review authentication and signup protections.
- Verify RLS policies and RPC permissions.
- Review location privacy and abuse scenarios.

### Location privacy
- Resolve sparse-area location privacy decision Q3 in ADR 0009 (D7).
- Audit production infrastructure (Supabase API gateway/Kong, PostgREST, PostgreSQL statement logging, reverse proxies, CDN/WAF, and APM) to confirm request bodies and SQL parameters carrying exact user GPS coordinates to `sessions_nearby` are never logged or retained (ADR 0018).
- Revalidate public and private location projections.
- Ensure the 100 km discovery radius does not weaken precise-location protections.

### RACE integrity and safety
Before competitive release:
- Define GPS accuracy and validation thresholds.
- Define anti-cheat and result-dispute procedures.
- Restrict competitive timing to approved venues/configurations.
- Ensure public-road RIDE activities cannot generate competitive speed rankings.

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
