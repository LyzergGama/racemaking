# ADR 0009: Session privacy and discovery (Phase 5 M2)

Status: specification, 2 Dec 2026. M2 is implemented by the patch series in "M2 implementation record" at the end; verification against local Supabase is pending.
Labels used below: **Approved** (decided by the project owner), **Proposed** (specified here, needs sign-off), **Unresolved** (an open question, listed in the register at the end; do not guess during implementation).

## Context

State of the repository at `228ddd3` (M1 complete):
- `sessions` is readable only by its organizer (`sessions_select_own`). No public read path exists. The anonymous map page therefore has nothing to query; it shows dev-only synthetic points.
- `public_location` is derived by trigger at insert and never client-supplied or client-changeable: the verified venue's location, or the centre of a 0.05 degree grid cell (about 5.5 km) around the precise `meeting_point`. It is stored once; it is not recomputed.
- `approved_venues` is publicly readable only when verified, through column-level grants (no operator contact or evidence path).
- `routes` is owner-only. `session_id` is a plain nullable column with no foreign key, and clients have no grant to write it (insert: title, description, geometry, waypoints; update: title, description). Start point, end point and distance are derived from the geometry.
- ADR 0002 fixes the discovery contract: `sessions_in_bounds(bbox, zoom, filters)`, a row cap, zoom tiers (aggregated cells at wide zoom, points when close). The client constants are `ROW_CAP = 500` and `CELL_ZOOM_MAX = 8` in `src/lib/geo/viewport.ts`.
- ADR 0003: public discovery shows coarse or venue-level positions only; precise meeting points and full routes go to the organizer and approved participants; no live tracking.
- ADR 0008 deferred public, coarsened or trimmed routes to Phase 5 and says routes attach to "convoy and touring" categories. The `session_category` enum has no touring value, so the wording cannot be implemented as written.
- Expiry is described inconsistently. The M1 migration header says expiry arrives in M2; a comment in `transition_session` says expiry is "for the Phase 9 job". The state machine already allows any non-terminal status to move to `expired`, and clients are blocked from doing so.
- The rate limiter is a no-op. CI runs lint, typecheck, unit tests and build; it does not run the pgTAP suite.

## Decisions

### D1. Public visibility (Approved)
Public discovery exposes only sessions in status `published`, `open` or `full`. It never exposes `draft`, `in_progress`, `completed`, `cancelled` or `expired`. Organizers keep private access to their own sessions in every status through the existing owner policies. Access for authorized participants is Phase 6 and is not built or pre-built in M2.

### D2. Public discovery RPC with explicit projection (Approved principle; details Proposed)
- Name follows ADR 0002: `sessions_in_bounds`. Signature, filter names and return shape are Proposed.
- `SECURITY DEFINER`, `set search_path = ''`, `revoke all ... from public`, explicit grant to `anon` and `authenticated` only (M1 precedent; Supabase default privileges would otherwise grant execute to every role).
- It returns explicitly listed columns, never `sessions.*` or a row type. Proposed list (amended 3 Dec 2026: `title`, `area_label` and `destination_label` are now withheld, see the Q2 amendment): `id`, `category`, `vehicle_kind`, `status`, `starts_at`, `ends_at`, `capacity`, and `public_location` as longitude/latitude. For venue sessions, the venue id and name. Excluded: `organizer_id`, `meeting_point`, `residential_confirmed`, `location_visibility`, `description`, `requirements`, timestamps of creation and update, and anything derived from the precise point. What is excluded and why is Unresolved in part (Q1).
- Row filter: status in the D1 set **and** `ends_at > now()`. The time guard is required because scheduled expiry does not exist until Phase 9; without it, finished sessions that were never marked expired would stay public.
- Inputs are validated: finite numbers, `west < east`, `south < north`, bbox clamped to the Indonesia envelope already used by the constraints (94.5, -11.5, 141.5, 6.5), zoom clamped to 0-20, a maximum bbox span, a closed set of filter values (category, vehicle kind, time window), and the hard row cap.
- Tiers: zoom at or below 8 returns aggregated cells (counts); above 8 returns points at `public_location`. Output is GeoJSON in the shape `dev-samples.ts` already mimics, so the map layer can switch providers without a contract change.

### D3. Access boundaries (Proposed, consistent with M1)
| Actor | Can read | Cannot read |
|---|---|---|
| anon | D2 RPC output; verified venues (granted columns); `profiles_public` | `sessions`, `routes`, precise points |
| authenticated, not the organizer | same as anon | other users' sessions in any status, precise points, full routes |
| organizer | own sessions in all statuses incl. `meeting_point` (existing policy); own routes | other organizers' data |
| authorized participant | nothing extra in M2 (Phase 6) | n/a |
| service role / admin | everything; runs expiry | n/a |

Rule: no public `SELECT` policy is added to `sessions` or `routes`. All public reads go through definer functions with fixed projections.

### D4. Route-to-session link (Approved; mechanics Proposed)
- `routes.session_id` references `sessions(id)` with `ON DELETE SET NULL`. A user's route survives deletion of a session. (Approved)
- A validation trigger enforces on every write that sets or changes `session_id`: the session exists; its category is `convoy`; `routes.owner_id = sessions.organizer_id`. A user cannot link a route they do not own or a session they do not organize. The check applies to all writers, including the service role. (Approved rule; trigger form Proposed)
- Clients keep no column grant on `session_id`. Linking and unlinking go through a validated function (name Proposed, for example `link_route_to_session` / `unlink_route`) that checks `auth.uid()` owns both rows. Direct client writes to `session_id` must continue to fail with a permission error, as today. Errors must not reveal whether a session owned by someone else exists (use the same error as a missing row, as `transition_session` does with `P0002`).
- This supersedes ADR 0008's "convoy and touring": convoy only.
- Cardinality (one route per session or many) and the status window in which linking is allowed are Unresolved (Q4).
- **Amended 3 Dec 2026 (owner instruction): the status window for UNLINKING is superseded.** Unlinking is allowed in `draft`, `published`, `open`, `full`, `completed`, `cancelled` and `expired`, and is refused in `in_progress` and in any status not listed. The window for LINKING is unchanged. See "M2 review follow-up" at the end of this ADR (M-1 and L-A).

### D5. Privacy-safe route exposure (Principle Proposed; parameters Unresolved)
- Full geometry, `waypoints`, `start_point` and `end_point` stay owner-only (participants in Phase 6), per ADR 0003. A convoy route's start is likely the meeting point, so publishing it unmodified would defeat the grid.
- Public exposure is a read-time function (name Proposed, for example `get_public_session_route(session_id)`), definer-style, returning a derived geometry only when the linked session is publicly visible under D1 and not ended. It returns no waypoints, no endpoints, and a distance computed from the public geometry, not the stored value. No second stored copy is kept, so there is nothing to go stale.
- Derivation: remove everything within a radius R of the route's start and end points, using a Euclidean clip, not a distance along the line, because a route can loop back near its start. If nothing meaningful remains, return no geometry and fall back to the coarse session location plus `destination_label`.
- R, the minimum route length for any public geometry, whether the destination end is shown at all, and coordinate precision are Unresolved (Q2). Guidance only: R should be at least the grid-cell diagonal (about 7.9 km near the equator) so the clip cannot end inside the start cell.

### D6. Expiry (Approved; mechanics Proposed)
- M2 implements the database function, its authorization and tests. Phase 9 implements scheduled execution. (Approved)
- The function (name Proposed, for example `expire_sessions()`) is `SECURITY DEFINER` with `set search_path = ''`, revoked from `public`, `anon` and `authenticated`, and executable by the service role only. Clients still cannot move a session to `expired` (`transition_session` keeps that system-only).
- It changes status through ordinary `UPDATE`, so `session_transition_allowed` and the M1 triggers still apply. It is idempotent, returns the number of rows changed, and is bounded per call.
- Proposed eligibility: status in `draft`, `published`, `open`, `full` and `ends_at < now()`. Handling of `in_progress` sessions past `ends_at`, and any grace period, are Unresolved (Q5). Note the consequence: the 10-active-session cap counts `in_progress`, so an abandoned in-progress session occupies a slot until it is resolved.
- Until Phase 9, an operator may run the function manually; D2's time guard keeps discovery correct regardless.
- Comment conflict resolved: the M1 header ("expiry arrives in M2") stands for the function; the `transition_session` comment ("Phase 9 job") now means scheduling only. Committed migrations are not edited (M1 hardening precedent), so the wording is corrected by this ADR and, if M2 re-creates `transition_session` anyway, in that migration.

### D7. Sparse-area limitation of the 0.05 degree grid (Documented; decision Unresolved, Q3)
Limitation: the grid is deterministic by design, so repeated queries cannot be averaged back to the real point, but the cell itself is revealed. A cell is about 5.5 km on a side. Where a cell holds a single hamlet or a few households (rural areas, small islands), "somewhere in this cell" can effectively identify a place or a person, and repeat sessions from the same cell reinforce that. The residential-confirmation rule mitigates this and does not eliminate it. The test bound of 4.5 km between public and precise points reflects a maximum shift of about 3.9 km.

M2 does not change this. M1 behavior, `coarse_grid_deg` and stored `public_location` values stay as they are. Because `public_location` is computed at insert and not recomputed, any change to stored values needs its own migration, a backfill (as H1 did) and approval.

Options considered:
- A. Larger fixed grid for all sessions: simple, but alters M1 and degrades discovery everywhere; needs a backfill.
- B. Read-time generalization inside the discovery RPC, snapping to a coarser cell where public-session density is low: no stored data changes, reversible, but needs a density measure.
- C. Minimum-count suppression (show a point only when a cell has at least k sessions): hides legitimate new events and can leak through timing.
- D. Limit the alpha to dense regions or invited testers: an operational control, not a design fix.
- E. Per-region grid sizes via `coarse_grid_deg`: precise, but needs region data and a backfill.

Recommended direction: B, with D as the interim control, revisiting A or E once real data exists. This is a recommendation, not a decision. It does not block M2, which only reads the stored value, but it must be decided before broader public alpha.

### D8. Rate limiting (Documented, not implemented)
`RateLimiter` is a no-op. The anonymous RPC can be tiled across the map to enumerate all public sessions; the row cap bounds one request, not total volume. That is acceptable for local and closed testing and is a blocker to broader public alpha. Implementing a limiter is outside M2 (Q7).

## Alternatives considered
- Public `SELECT` policy plus column grants on `sessions` (the `approved_venues` pattern): no row cap, no zoom tiers, no time guard, and every future column becomes a disclosure decision. Rejected.
- A public view (the `profiles_public` precedent): same limits, plus the advisor flags that ADR 0005 already notes. Rejected.
- `SECURITY INVOKER` discovery RPC: would still need a public row policy. Rejected.
- Including `in_progress` in discovery: rejected by D1; it would advertise a group that is gathering right now.
- Read-time expiry only, no function: leaves statuses stale and active-cap slots occupied. Rejected.
- Letting clients expire sessions through `transition_session`: contradicts the system-only rule. Rejected.
- Client-writable `session_id` guarded by a trigger: widens the client write surface that ADR 0008 deliberately closed. Rejected for now.
- `ON DELETE CASCADE` or `RESTRICT` on the route link: rejected by D4; cascade destroys user data, restrict blocks draft deletion.
- Publishing the stored route geometry unchanged: reveals the start. Rejected.
- Storing a precomputed public route: a second source of truth that can go stale. Rejected.

## Security implications
- Definer functions bypass RLS, so the explicit projection and every filter live in the function body, and the leakage tests below are the safety net. Each new function must revoke explicitly, because default privileges grant execute broadly.
- Free-text fields can contain an address typed by an organizer. The list projection excludes `description` and `requirements`; moderation (Phase 8) does not exist yet.
- Exposing `organizer_id` in the list would let observers correlate sessions across cells. Its exclusion from the list is Proposed (Q1).
- Route linking must not become an existence oracle for other users' sessions or routes.
- Expiry is a privileged operation; an exposed expiry function would let any user end other people's sessions.
- The category is client-immutable today, which keeps the convoy-only rule stable. A privileged writer could still change it; a defensive check is worth considering during M2.
- Bulk enumeration is possible until D8 is resolved. The data exposed is coarse by design.

## Migration implications
- New forward migration(s) after `20261202000002`; no committed migration is edited. Existing M1 columns, constraints and stored `public_location` values are untouched.
- Add the foreign key defensively: first null any `session_id` that does not match a session (none can exist from clients today, and the database is local), then add the constraint with `ON DELETE SET NULL`, plus an index on `routes(session_id)` for the lookup and the set-null scan.
- Add the validation trigger, the link/unlink function, the discovery RPC, the public route function and the expiry function, each with explicit grants.
- The existing assertion in `supabase/tests/routes_rls.test.sql` (`col_isnt_fk` on `routes.session_id`) will become false and must be inverted in M2; its plan count does not change. It is the only existing test expected to change.
- No application code is required for the database work. Replacing the dev sample points on the map with the RPC, and the create and sessions pages, are later milestones.
- Forward-only; the database is local, so no production data migration risk exists yet.

## Testing requirements
All as pgTAP, in new test files, with the plan counts kept accurate. The 190 existing plans must keep passing.
1. **Visibility:** each of the eight statuses is created; only published, open and full appear for anon and for an unrelated authenticated user; a session past `ends_at` is absent even if its status is still public.
2. **Projection allowlist:** the set of returned keys equals the documented list exactly, so adding a column breaks the test.
3. **Location leakage:** with a distinctive precise point, the full RPC output (both tiers, anon and authenticated) never contains the precise coordinates at any precision, the only position returned is the grid-cell centre or the venue location, and no organizer-private field appears. Venue sessions return the venue location, not the meeting point.
4. **Authorization:** anon and authenticated cannot read `sessions` or `routes` directly; anon cannot call link or expiry functions; authenticated cannot call expiry; only the service role can.
5. **Route link:** a convoy route owned by the organizer links; non-convoy sessions are rejected; another user's route and another user's session are rejected without revealing existence; direct writes to `session_id` fail; unlink works; deleting a session leaves the route with a null `session_id`; deleting a route is unaffected.
6. **Public route:** nothing within radius R of the start or end appears; no waypoints or endpoints are returned; looping routes are handled; short routes return no geometry; nothing is returned for non-public sessions or unlinked routes.
7. **Expiry:** eligible sessions expire and ineligible ones do not; terminal states are untouched; repeated calls are idempotent; the returned count is correct; the state machine and active-session cap behave afterwards.
8. **Regression:** all M1 location, venue and state-machine tests still pass.

CI (required for M2 to be considered verified): a job that starts local Supabase (`npx supabase start`), applies migrations from scratch (`db reset`) and runs `npx supabase test db`, failing the build on any failure and required before merge. Existing lint, typecheck, unit and build steps stay. Playwright is not required for M2 because it adds no UI. This checkpoint does not change CI.

## Unresolved register
- **Q1.** Discovery projection: include organizer identity, `description` or `requirements`? Is a separate public detail RPC part of M2? Proposed default: exclude all three from the list; detail scope undecided.
- **Q2.** Public route parameters (radius R, minimum length, destination-end handling, precision). **Superseded for launch by the 3 Dec 2026 amendment: public route geometry is withheld.** Any future public derivation, and the route-start exposure below, remain open.
- **Q3.** Sparse-area approach (D7) and when to decide it. Needed before broader public alpha, not before M2.
- **Q4.** Route link cardinality (one route per session or many) and the session status window in which linking is allowed. Stricter is easier to loosen later.
- **Q5.** Expiry of `in_progress` sessions past `ends_at`, and any grace period.
- **Q6.** Scope of Phase 5 M3 and later, and of Phase 7.
- **Q7.** Rate-limiter adapter, thresholds and timing relative to the public alpha.
- **Q8.** Terms of service, privacy policy and moderation policy: owner and timing.

## Observation
After the H1 hardening, `location_visibility` is used only by table constraints and the update guard (immutability); it no longer influences how `public_location` is derived. This ADR leaves it unchanged.

## Owner decisions for M2 (2 Dec 2026)
Recorded when implementation began. They resolve Q1, Q2, Q4 and Q5 for M2; Q3, Q6, Q7 and Q8 stay open.
- **Q1 (Approved):** the discovery list uses the Proposed projection in D2. `organizer_id`, `description` and `requirements` are excluded. M2 has no separate public detail RPC.
- **Q2 (Approved 2 Dec; superseded for launch by the 3 Dec amendment below, which withholds public route geometry):** public route geometry is clipped with a Euclidean radius of 8 km around both the start and end points. If less than 5 km of line remains, no geometry is returned. Coordinates are rounded to 3 decimals. Original endpoints are never exposed. The privacy rationale in D5 stands: 8 km exceeds the grid-cell diagonal (about 7.9 km near the equator), so a clipped line cannot end inside the start cell.
- **Q4 (Approved):** one route per session, enforced by a partial unique index. Linking and unlinking are allowed only while the session is `draft`, `published`, `open` or `full`. **Amended 3 Dec 2026 (owner instruction): the unlink half of this rule is superseded.** Unlinking is allowed in every status except `in_progress`, explicitly `draft`, `published`, `open`, `full`, `completed`, `cancelled` and `expired` (any other status is refused). The linking half stands: linking is still allowed only while `draft`, `published`, `open` or `full`. Original wording kept for the record; see "M2 review follow-up" at the end of this ADR.
- **Q5 (Approved):** `expire_sessions()` expires `draft`, `published`, `open` and `full` sessions once `ends_at` has passed, and also `in_progress` sessions once `ends_at` is more than 24 hours in the past. Nothing is expired inside the grace period. Execution is server-side only (service role).

## Q2 amendment: public route geometry withheld at launch (3 Dec 2026, owner decision)
Approved after the route-start exposure below was measured. This does not delete the 8 km derivation; it removes every client's ability to execute it.
- **Public meetup locations:** allowed (the grid-cell centre, or the approved venue point).
- **Approved venue names and locations:** allowed.
- **Public destination labels:** structured administrative-area labels only. No public free-text addresses. No structured-label system exists yet, so no label is public.
- **Free-text fields withheld from public discovery (3 Dec 2026, owner decision):** `title`, `area_label` and `destination_label` are removed from the `sessions_in_bounds` projection (migration `20261203000002_discovery_withhold_free_text.sql`, `CREATE OR REPLACE`, same signature and return type, grants unchanged). They are organizer-written free text that can name an address or destination, so withholding only `destination_label` would leave the same disclosure through the other two. They are not returned in the points tier or the cells tier (which only ever carried `count`). The columns, their data and their owner-only access are unchanged and nothing is deleted. Points properties are now `id, category, vehicle_kind, status, starts_at, ends_at, capacity, venue_id, venue_name`. Participant access to these fields is Phase 6 work and is not implemented. This supersedes the Q1 projection in D2 for these three fields; the rest of Q1 stands.
- **Public route geometry:** withheld at launch. `get_public_session_route(uuid)` stays in the schema but EXECUTE is revoked from PUBLIC, `anon`, `authenticated` and `service_role` and granted to no one (migration `20261203000001_withhold_public_session_route.sql`; the function was not dropped and earlier migrations are unchanged). Discovery never read routes and is unaffected.
- **Private route geometry:** owner-only for now (RLS `owner_id = auth.uid()` and `get_route`). Participant access to precise points and full routes is Phase 6 work and is not designed or implemented.
- **Re-enabling public geometry** needs a new owner decision and a changed derivation, then real-PostGIS and cumulative-disclosure validation (see "Evidence" below).

Evidence, by strength:
- *Demonstrated* (PostgreSQL 16 stand-in; not Supabase): on a synthetic straight first segment, extending the first public segment back 8 km recovered the start to within about 32 m (one constructed case). An attempted 1000-route run failed on a script error and produced no result, so no population rate was measured. The assertion that the 8 km clip cannot end inside the start cell holds, but the clip boundary is itself a precise distance from the start, so it narrows the start; the earlier "arc" wording understated this for straight segments.
- *Synthetic, not reproduced here* (Claude III, NumPy, no real roads or PostGIS): repeated publications from the same start and cumulative disclosure over time can localize starts; larger k reduces this but suppresses more urban routes (59% published at k=3). Treat as exploratory direction, not as attack rates. Policy combinations were not tested together.
- *Unverified assumptions:* real road geometry, real user behaviour, and whether grid generalization (whole-cell output) fully removes the leak. It was proposed and not prototyped.

## M2 implementation record
Patches are numbered and apply in order. Each migration is forward-only.
- **Patch 1, route-to-session link:** `20261202000003_routes_session_link.sql`, tests in `routes_session_link.test.sql`, and the `col_isnt_fk` assertion in `routes_rls.test.sql` inverted to `col_is_fk` (plan unchanged at 29).
  - `routes.session_id` references `sessions(id)` ON DELETE SET NULL. A partial unique index `routes_one_per_session` replaces the separate lookup index ADR D4 mentions, because it serves the same lookups.
  - Trigger `routes_session_link` validates every writer, including privileged ones: the session must belong to the route's owner, be a convoy, and be draft, published, open or full. A missing session and another owner's session give the same `P0002 session not found`.
  - Clients keep no column grant on `session_id` and use `link_route_to_session(route, session)` and `unlink_route(route)`, which check `auth.uid()` ownership of both rows and lock the session before the route (audit C4: a session delete's ON DELETE SET NULL locks in that order, so the reverse order could deadlock). `unlink_route` re-checks the link after locking and retries up to 3 times. A linked route cannot be moved without unlinking first.
  - Trigger `sessions_category_link_guard` stops a session with a linked route from changing away from convoy (the defensive check D4 suggests).
- **Patch 2, public discovery:** `20261202000004_sessions_discovery.sql` and `sessions_discovery.test.sql`. `sessions_in_bounds(p_west, p_south, p_east, p_north, p_zoom, p_category, p_vehicle_kind, p_within)` is `SECURITY DEFINER`, `set search_path = ''`, revoked from `public`, granted to `anon` and `authenticated`. No policy was added to `sessions` or `routes`.
  - Returns a GeoJSON FeatureCollection with `tier` (`cells` at zoom 8 or below, `points` above) and `truncated`. Points carried the Q1 projection `id, title, category, vehicle_kind, status, starts_at, ends_at, capacity, area_label, destination_label, venue_id, venue_name`; since 3 Dec 2026 `title`, `area_label` and `destination_label` are withheld (Q2 amendment) and points carry `id, category, vehicle_kind, status, starts_at, ends_at, capacity, venue_id, venue_name`. Cells carry `count` at the cell centre, using the client's `gridStep(zoom)` size (`360 / 2^(zoom + 2)` degrees). Coordinates are rounded to 6 decimals.
  - Visible rows: status `published`, `open` or `full`, and `ends_at > now()`.
  - Implementation choices the ADR did not fix, for owner review:
    1. **Venue validity (audit C2):** a venue session is listed only if `session_venue_listable(venue, category)` holds: the venue is currently `verified` and, for COMPETE categories, a closed course that permits the category. This is the same condition M1 applies when a session is published, opened or started; the M1 triggers are unchanged. A venue that fails it is neither advertised nor named.
    2. **Maximum bbox span:** the clamp to the Indonesia envelope (47 by 18 degrees) is the span bound. A separate span rejection would break the whole-world view a client sends at low zoom, so oversize boxes are clamped, not rejected. Out-of-range values, NaN, infinity, nulls and inverted boxes raise `22023`.
    3. **Time window (`p_within`):** closed set `'24h'`, `'7d'`, `'30d'`, meaning the session starts between now and that time from now (a session that has already started does not match).
    4. **Vehicle filter:** a session whose `vehicle_kind` is null means "any" and always matches.
    5. **Row cap:** 500 features in both tiers (the cells tier caps cells, not sessions). Ordering is deterministic: `starts_at, id` for points; count descending then cell index for cells.
  - Not changed: M1 grid, `public_location`, `location_visibility`, and the existing owner policies.
  - Client contract (audit C5): `p_zoom` is an `integer`, so the client sends a rounded zoom (PostgREST rejects a fractional value for an integer parameter). `p_category` and `p_vehicle_kind` are enums: an unknown value fails with the standard enum error `22P02`, not `22023`; `p_within` and the bbox use `22023`. Both are safe rejections.
  - Known limits (audit C3, D8): the spatial filter is a sequential scan, acceptable at the 20,000-session scale measured in the audit; the cells tier has no scan bound, and there is no rate limit. Revisit both before open launch.
- **Patch 3, public route:** `20261202000005_public_session_route.sql` and `routes_public.test.sql`. `get_public_session_route(session_id)` is `SECURITY DEFINER`, `set search_path = ''`, revoked from `public`, granted to `anon` and `authenticated`. No policy was added to `routes`.
  - Returns a GeoJSON Feature (`geometry`, `properties.distance_m`) or SQL NULL. NULL covers, without distinction, an unknown or non-public session, a non-convoy session, no linked route, and too little line remaining. Visibility is the discovery rule: status `published`, `open` or `full`, `ends_at` in the future, and `session_venue_listable` for venue sessions.
  - Derivation (Q2): everything within 8 km of the start or the end is removed (Euclidean buffer, not distance along the line). The **total** remaining length of all pieces, measured before rounding, must be at least 5 km. Coordinates are then rounded to 3 decimals and `distance_m` is computed from the returned geometry. Start, end, waypoints and the stored geometry are never returned.
  - Margin: the buffer is at most about 3 m inside the true 8 km circle and rounding moves a vertex by at most about 80 m, so output stays more than 7.9 km from both endpoints, beyond the grid-cell diagonal (about 7.86 km).
  - Unresolved route-start exposure: the clip boundary is exactly 8 km from the start. On a straight first segment the start is recoverable to about 32 m (demonstrated on one constructed case). A larger radius or random offset does not stop extrapolation along a straight segment. Alternatives for a future decision: whole-cell grid generalization with removal of cells near both endpoints; stronger suppression near endpoints; or no public geometry. **Status: the function is withheld at launch (3 Dec amendment); the exposure is therefore not reachable by clients but is not fixed.**
- **Patch 4, expiry:** `20261202000006_expire_sessions.sql` and `sessions_expiry.test.sql`. `expire_sessions(p_limit integer default 500)` is `SECURITY DEFINER`, `set search_path = ''`, revoked from `public`, `anon` and `authenticated`, executable by `service_role` only. It returns the number of sessions changed.
  - Eligible (Q5): `draft`, `published`, `open`, `full` with `ends_at < now()`; `in_progress` only when `ends_at` is more than 24 hours past. Terminal statuses are never touched.
  - It is an ordinary `UPDATE`, so the M1 triggers and state machine still apply. Each call handles at most `p_limit` rows (1 to 1000), oldest `ends_at` first, locked in that order with `FOR UPDATE SKIP LOCKED`. Skipped rows are picked up by the next call. Repeated calls are idempotent.
  - Expired sessions leave the 10 active-session count, so abandoned in-progress sessions release their organizer's capacity.
  - Scheduling stays in Phase 9; operators may run the function with the service role until then.
- **Patch 5, CI and documentation:** a `database` job in `.github/workflows/ci.yml` runs `npm run db:start`, `db:reset` and `db:test` and fails the build on any failure; `docs/ROADMAP.md` and `docs/handover-phase5-m2.md` are updated. Making the job required before merge is a branch protection setting and is not done by the patch. Remaining risks are listed in the handover document.

## M2 review follow-up (3 Dec 2026)
Independent review of candidate `c304356` produced three items. Changes are in the follow-up series on branch `m2-followup-v1`; the candidate commits are untouched. Nothing below has been run on real Supabase; the new tests are WRITTEN, NOT EXECUTED unless the follow-up handover says otherwise.

### M-1: routes trapped by terminal sessions (amends the unlink half of Q4)
- **Defect:** `unlink_route` only allowed `draft`, `published`, `open` and `full`. After `expire_sessions` (or completion or cancellation) a linked route could not be unlinked, could not be linked elsewhere (`link_route_to_session` refuses a route that already has a session), and the `ON DELETE SET NULL` path did not apply because clients can delete only drafts. Deleting the route was the only exit.
- **Decision (owner instruction, 3 Dec 2026; this amends Q4's "unlinking is allowed only while draft, published, open or full"):** `unlink_route` is allowed in every status except `in_progress`. Migration `20261203000003_unlink_route_terminal_sessions.sql` replaces only that status test; `20261203000004_unlink_route_explicit_statuses.sql` (audit L-A) then restates it as an explicit allow-list of seven statuses, so `in_progress` and any status added to the enum in future are refused until added on purpose (fail closed). Behavior for every existing status is identical in both. The route and its data are kept.
- **Unchanged:** linking is still allowed only while the session is `draft`, `published`, `open` or `full`, so an unlinked route can never be linked back to an expired, completed or cancelled session; `in_progress` still blocks unlinking; ownership checks; the session-before-route lock order (audit C4); no client column grant on `routes.session_id`.
- **Tests:** `routes_unlink_terminal.test.sql`. A future enum value cannot be exercised without altering the enum, so the fail-closed rule is pinned by an assertion that every existing status is classified (a new status fails it until decided) and a structural assertion on the function body.
- **`expire_sessions` does not unlink routes.** This was considered and not done: it would change what the system writes on a schedule, and the owner can now unlink. A route may therefore remain linked to an expired session until its owner unlinks it. Nothing public reads that link (public route geometry is withheld).

### Open product decision: deleting expired sessions (not implemented)
- Clients can delete only `draft` sessions (`sessions_delete_own_draft`). An organizer therefore cannot delete a draft that later expired.
- The schema cannot tell an expired former draft from an expired former published, open or full session: there is no stored previous status and no status history. `expire_sessions` moves both to `expired`.
- Allowing owners to delete all expired sessions would also let them delete the record of events that were once public (and, later, of sessions with participants, Phase 6), which affects any future moderation, safety or dispute review. A narrow rule needs a design choice first, for example recording the pre-expiry status or a `was_published_at` timestamp, or soft-deleting (archiving) instead of deleting.
- Consequences today are small: expired sessions no longer count toward the 10 active-session cap and are not public. The test file records the current behavior as "CURRENT BEHAVIOR".
- **Owner choice needed:** keep as is; allow deleting expired sessions that were never published (needs a way to know); allow deleting any expired session; or archive instead.

### C2b: `is_closed_course` in `session_venue_listable`
- `venues_compete_needs_closed_course` forbids a venue from permitting `track_session`, `drag_event` or `track_day` unless `is_closed_course`. `session_group` defines the compete group as exactly those three.
- For a compete category, `category = any(permitted_event_types)` therefore already implies `is_closed_course`, so removing that conjunct from `session_venue_listable` changes no result. It is a logically redundant (equivalent) mutation, as long as the constraint holds. The conjunct is kept as defense in depth and mirrors the M1 predicate in `sessions_before_update`; the venue protections are not weakened.
- The dependency is pinned by `venues_constraint_dependency.test.sql`: constraint exists and is validated; the compete group equals the constraint's list; each compete category is rejected at a non-closed venue (insert and update); no existing row violates it; the predicate with and without the conjunct agrees for every venue and category.
- The definitions of the labels "C2b" and "E5" were not available to the follow-up reviewer; this conclusion is about the reconstructed mutation "drop `is_closed_course`", and should be re-confirmed against the original mutant if it is recovered.
