# ADR 0019: RACE session and closed-circuit lap timing architecture (Phase 8)

Status: **accepted (M8-0 merged in PR #14 at `9e1e62f`; M8-1–M8-5 implemented & locally verified on `feat/phase8-race-timing`; physical mobile device field validation & hosted deployment remain open)**.  
Original specification baseline: `main` at `957e0d767ee4d398cfde4eb8c18fa1653ce8757b` (PRs #1–#13 merged, including Phase 7 M7-0–M7-5).  
Implemented migrations: `20261230000001_race_session_configs_and_geometry.sql` (M8-1) and `20261230000002_race_timing_schema_and_validation.sql` (M8-2). Note on timestamp anchoring: `submit_lap_attempt` anchors `lap_started_at`/`lap_ended_at` directly to server `race_runs.armed_at + t_mono_ms` (relative monotonic ms elapsed since online `start_race_run`) while still using `get_timing_clock()` on the client for RTT-calibrated cutoff display, avoiding reliance on untrusted device wall clocks.

Labels used in this document:
- **Locked:** Approved product, safety, privacy, and scope decisions ratified for Phase 8.
- **Proposed:** Engineering design and initial numeric thresholds specified for M8-1–M8-5, subject to review before coding.
- **Implemented:** Behavior verified in the repository at `957e0d7`.
- **Planned / Deferred / Pre-Launch Blocker:** Work not yet implemented or external launch gates explicitly tracked (never claimed solved).

Builds on [ADR 0003](0003-location-privacy.md) (location privacy), [ADR 0004](0004-venue-rules.md) (venue rules), [ADR 0006](0006-vehicle-garage.md) (vehicle garage), [ADR 0009](0009-session-privacy-and-discovery.md) (session privacy and discovery), [ADR 0010](0010-venue-catalogue.md)–[ADR 0013](0013-session-venue-geometry-integration.md) (venue catalogue, boundaries, track configurations, validation, geometry integration), [ADR 0014](0014-join-requests-and-participants.md)–[ADR 0015](0015-join-requests-ui.md) (join requests and participants), [ADR 0016](0016-session-countdown-directions.md) (countdown and server clock), [ADR 0017](0017-arrival-verification-session-start.md) (arrival verification and start gate), and [ADR 0018](0018-nearby-discovery.md) (nearby discovery).

---

## 1. Purpose, Scope, and Non-Goals

### Purpose
Provide structured, server-validated closed-circuit lap timing for authorized participants in active COMPETE sessions at approved venues using phone-only GPS (plus optional summarized motion telemetry) without mandatory external transponders. Phase 8 records private personal lap history and private shared GROUP session results while preserving RaceMAKING's closed-course, privacy, RLS, and physical-safety boundaries.

### Scope (Locked)
Phase 8 (M8-0 through M8-5) covers:
1. **Approved track configurations directly:** Uses existing `sessions.track_configuration_id` linked to an approved, verified `track_configurations` row and `venue_boundaries` polygon (Decision 1).
2. **Closed-circuit continuous Start/Finish timing:** Supports `track_configurations.layout_kind = 'closed_circuit'` for eligible COMPETE sessions (`track_session`, `track_day`) (Decision 2). Note: `track_discipline_fits` (`20261208000001`) permits `track_session`/`track_day` on `point_to_point` non-drag disciplines; Phase 8 gates timing specifically on `layout_kind = 'closed_circuit'` and disables timing cleanly on `point_to_point` layouts until a later milestone.
3. **Authorized participant timing:** Only active, arrival-verified session participants (`session_participants.status = 'active'` with a `session_arrivals` row) may start runs and submit laps (Decision 3).
4. **Foreground opt-in GPS capture with zero raw-coordinate DB retention:** Explicitly started by the rider in the foreground during an active `in_progress` session; completed lap packets may buffer temporarily in client-side IndexedDB during connectivity drops and are purged immediately on ack or sync-window expiry; the server validates submitted evidence and discards raw coordinates immediately after validation. Live rider positions are never broadcast (Decision 4).
5. **Honest browser verification tier:** Web-captured laps carry an explicit `web_unverified` / provisional label, appear in personal history and private session group results when valid, and are permanently ineligible for official global leaderboards (Decision 5).
6. **Optional garage vehicle binding:** Riders may optionally bind an owned vehicle from `public.vehicles` when starting a run, validated for ownership and `vehicle_kind` compatibility (Decision 6).
7. **Unchanged COMPETE arrival verification:** Preserves existing manual check-in (`verify_arrival_manual`, ADR 0017) without redesigning check-in (Decision 7).
8. **Private shared GROUP session results (ADR 0014 A7 strictly preserved):** Ranked anonymous competitors (`rank`, `is_me` only — zero usernames, aliases, names, UUIDs, avatars, or verification levels) visible only to the session organizer and `active` or voluntarily `left` participants (never `removed` participants) via a results-only endpoint that remains readable after `completed`/`ends_at` without exposing any private session or location details. Only riders who arm timing and record ≥ 1 valid lap appear (Decision 8).
9. **Strict session cutoff with bounded delayed sync:** Pre-grid run arming (`start_race_run`) happens online while `in_progress` and before `ends_at`. No crossing after `closed_at` (`completed`/`cancelled`) or `ends_at` qualifies; completed lap packets captured before cutoff may upload for up to 30 minutes after cutoff without ever extending private session/location access (Decision 10).
10. **Immutable track geometry snapshots:** Approved venue boundary and track configuration geometry are snapshotted into a standalone immutable `race_session_configs` record when a RACE session starts (`-> in_progress`) so historical laps never silently drift and organizer account deletion is never blocked by `ON DELETE RESTRICT` (Decision 11).
11. **Zero-touch moving safety:** Pre-grid arming, passive high-contrast OLED timing HUD, no moving interaction, no background tracking, no live position sharing (Decision 12).

### Non-Goals (Locked — Explicitly Excluded from Phase 8)
- **RIDE session timing (Decision 9):** Zero timing, elapsed completion rankings, winners, badges, or rewards for `meet_up`, `convoy`, or `community_event`. Public-road RIDE timing (even private elapsed timing) is explicitly excluded from Phase 8.
- **Custom-route reuse / import for RACE (Decision 1):** Deferred to Phase 9. `public.routes` and `routes_session_link_guard` remain unchanged (convoy and community_event only).
- **Drag / point-to-point timing (Decision 2):** `drag_event` and `track_configurations.layout_kind = 'point_to_point'` (separate `start_finish_line` and `finish_line`) are deferred to a separately scoped milestone after M8-5.
- **Organizer-as-racer / solo organizer timing (Decision 3):** Organizers cannot record competitive laps through their organizer identity in Phase 8.
- **Official global and weekly leaderboards:** Deferred to Phase 11. Browser-captured `web_unverified` laps never qualify.
- **Groups / Guilds identity and group leaderboards:** Deferred to Phase 10.
- **User reporting, moderation queues, and formal dispute workflows:** Deferred to Phase 12.
- **Scheduled `expire_sessions` execution:** Deferred to Phase 13.
- **Arrival/check-in redesign (Decision 7) or Phase 7 M7-6 cutover:** `open_check_in`, `check_in_gps`, `verify_arrival_manual`, `sessions_zz_start_gate`, `sessions_nearby`, and `sessions_in_bounds` remain intact.
- **Background GPS tracking, live rider-location maps, mandatory external transponders, or a `touring` session category.**

---

## 2. Existing Architecture to Reuse (Implemented vs. Planned)

### Implemented Baseline to Reuse Without Rebuilding (`main` at `957e0d7`)

| System | Implemented Objects / Modules | Source Migrations / Files | Existing Tests |
|---|---|---|---|
| **Categories & COMPETE/RIDE isolation** | `public.session_category` (`track_session`, `drag_event`, `track_day` = `compete`; `meet_up`, `convoy`, `community_event` = `ride`), `public.session_group()` | `20261202000001_sessions_core.sql`, `src/features/sessions/lifecycle.ts` | `sessions_core.test.sql` |
| **Session state machine & terminal immutability** | `public.session_status`, `public.session_transition_allowed`, `public.transition_session(uuid, session_status)`, terminal immutability trigger, `public.expire_sessions` (24 h grace on `in_progress`, unscheduled) | `20261202000001_sessions_core.sql`, `20261202000002_sessions_hardening.sql`, `20261202000006_expire_sessions.sql`, `20261204000001_sessions_terminal_immutable.sql` | `sessions_hardening.test.sql`, `sessions_expiry.test.sql`, `sessions_terminal_immutable.test.sql` |
| **Venue catalogue, boundaries & track configs** | `public.venues`, `public.approved_venues`, `public.venue_boundaries` (`MultiPolygon`, SRID 4326), `public.track_configurations` (`layout`, `layout_kind`, `direction`, validated 2-point straight `start_finish_line` 2–100 m crossing `layout` once, `finish_line`, `layout_length_m`, `discipline`), `venue_boundary_problem`, `track_gate_problem`, `track_geometry_problem`, `admin_create_session_venue` | `20261206000001_venue_catalogue.sql`, `20261207000001_venue_boundaries_track_configurations.sql`, `20261209000001_admin_session_venue_authorization.sql` | `venue_catalogue.test.sql`, `venue_geometry.test.sql`, `venues_admin.test.sql`, `session_venue_authorization.test.sql` |
| **Session-to-track eligibility** | `sessions.track_configuration_id` (immutable for clients), CHECKs `sessions_track_only_compete` & `sessions_track_needs_venue`, `track_discipline_fits`, `track_session_problem`, `track_session_lock`, `session_assert_track` (re-checked on insert, publish, open, start), `list_session_track_options` | `20261208000001_session_track_validation.sql` | `session_track_validation.test.sql`, `src/features/sessions/track-options.test.ts` |
| **Route exclusion for COMPETE** | `public.routes`, `routes_session_link_guard` (allows linking only to `convoy` and `community_event`) | `20261201000001_routes.sql`, `20261205000001_route_session_integration.sql` | `routes_rls.test.sql`, `routes_session_integration.test.sql`, `routes_session_link.test.sql` |
| **Join requests, participants & strict expiry** | `public.session_join_requests`, `public.session_participants` (`active \| removed \| left`, organizer excluded, atomic capacity), `get_joined_session`, `get_joined_session_route` (strict `s.ends_at > now()` cutoff) | `20261212000001_join_requests_participants_schema.sql`, `20261212000002_join_request_rpcs.sql`, `20261224000001_participant_private_access_strict_expiry.sql` | `join_schema_rls.test.sql`, `join_lifecycle.test.sql`, `join_private_access.test.sql`, `concurrency/join_capacity_race.sh` |
| **Arrival check-in, freeze & start gate** | `public.session_checkins`, `public.session_arrivals`, `public.session_checkin_audit` (append-only pattern), `verify_arrival_manual`, `sessions_zz_start_gate`, `join_requests_zz_freeze`, `session_participants_zz_freeze`, `startSession` (`src/features/arrival/actions.ts`) | `20261215000001_arrival_schema.sql`–`20261215000003_arrival_gates.sql`, `src/features/arrival/` | `arrival_checkin.test.sql`, `concurrency/arrival_race.sh`, `src/features/arrival/*.test.ts(x)` |
| **Profiles & vehicle garage** | `public.profiles_public`, `public.vehicles` (`owner_id`, `kind`, `make`, `model`, `year`) | `20261130000002_profiles.sql`, `20261130000003_garage.sql` | `profiles_rls.test.sql`, `garage_rls.test.sql` |
| **Server clock helpers & HTTP caching** | `clockOffsetMs`, `estimateServerNowMs`, `useServerClock`, `Cache-Control: private, no-store` on `/sessions/*` | `src/features/directions/countdown.ts`, `src/features/directions/useServerClock.ts`, `next.config.ts` | `src/features/directions/countdown.test.ts` |

### Verified Prerequisites in Existing Code (Planned for M8-1)
Three concrete gaps exist in `main` at `957e0d7` and must be addressed in M8-1 before timing tables or UI can operate:
1. **Participant geometry vanishes on `in_progress`:** `public.get_session_venue_geometry(p_session_id)` (`20261211000001_session_venue_geometry_public_catalogue_gate.sql`) authorizes only `v_is_organizer` or `s.status in ('published', 'open', 'full')`. Once a session starts (`in_progress`), active participants receive `NULL`, and `src/app/(app)/sessions/joined/[id]/page.tsx` loses the track geometry. Also, `sessions.track_configuration_id` is INSERT-only for `authenticated` and omitted from `get_my_session`, `get_joined_session`, and `get_session_venue_geometry`.
2. **No organizer UI/action to complete a running session:** `transition_session` already permits `in_progress -> completed`, and `sessions_before_update` allows completing even if the venue was later suspended, but `src/features/sessions/LifecycleActions.tsx` and `src/features/sessions/actions.ts` expose only `publishSession`, `cancelSession`, and `deleteDraft` (while `src/features/arrival/actions.ts` exposes only `startSession`).
3. **Mutable approved track geometry on recycle:** `track_configurations_before_write` (`20261207000001`) permits editing `layout`, `start_finish_line`, `finish_line`, `layout_kind`, and `direction` whenever `lifecycle_status in ('draft', 'rejected')`, and `venue_transition_allowed` allows `approved -> suspended -> under_review -> rejected`. Without snapshotting at session start, historical results referencing `track_configuration_id` could silently diverge from the geometry that was driven.

### Isolation of Existing Location Helpers (Locked)
`src/features/arrival/location.ts` (one-shot check-in) and `src/features/map/discovery/location.ts` (one-shot 100 km discovery) must **not** be modified or reused for continuous timing. Phase 8 will introduce a dedicated, isolated foreground capture module under `src/features/timing/` (planned M8-3).

---

## 3. Closed-Circuit Continuous Start/Finish Timing State Machine (Locked Semantics, Proposed States)

Phase 8 timing applies only when the session has an immutable `race_session_configs` snapshot with `layout_kind = 'closed_circuit'` and `sessions.status = 'in_progress'`.

### Run Lifecycle (`race_runs.status`)

```
[pre-grid / idle]
   │  Rider explicitly taps "Arm Timing" online (closed-course safety notice + optional owned vehicle)
   ▼
[armed]  ──(rider cancels before first S/F crossing / session ends)──► [aborted]
   │  First valid forward crossing of start_finish_line at t_cross_0
   ▼
[running]  ◄──(each subsequent valid forward crossing at t_cross_k records Lap k
   │            and opens Lap k+1; session/run timer NEVER stops between laps)
   │
   ├──(rider stops while stationary / organizer completes session / ends_at reached /
   │   participant leaves or is removed / exits venue boundary)──► [finished]
   └──(unrecoverable capture failure with 0 completed laps)──────► [aborted]
```

### Continuous Start/Finish Rules (Locked)
1. **Online pre-grid arming (`armed`):** Performed stationary in pit/staging while `sessions.status = 'in_progress'` and `now() < ends_at`. The rider acknowledges the closed-course safety notice and calls `start_race_run` **online** to obtain a server-verified `run_id` (no offline run creation; offline buffering applies strictly to subsequent `submit_lap_attempt` packets for that server-issued `run_id` — see §9). The lap stopwatch stays at `00:00.000` until the first valid crossing.
2. **First valid crossing (`armed -> running`):** The first valid forward crossing of `start_finish_line` anchors `timer_started_at = t_cross_0`, starts the continuous session/run timer, and opens Lap 1 (`lap_number = 1`).
3. **Subsequent valid crossings (`running -> running`):** Crossing #k ($k \ge 1$ after start) closes Lap $k$ with duration $t_{\text{cross}, k} - t_{\text{cross}, k-1}$, queues the completed lap evidence packet for immediate server validation, immediately opens Lap $k+1$ anchored at $t_{\text{cross}, k}$, and **never stops or pauses the running timer**.
4. **Ending a run (`running -> finished`):** Stopping the run while stationary, session close (`closed_at`), reaching `ends_at`, leaving/removal from the session, or sustained exit outside `venue_boundaries.boundary` ends capture cleanly. Any uncompleted in-progress partial lap after the final crossing is discarded (never fabricated as a timed lap).
5. **Re-arming:** A participant may start multiple runs within one `in_progress` session (e.g., separate pit stints), up to the per-session run cap (§12).

---

## 4. Client Capture vs. Authoritative Server Validation (Locked Boundary)

| Responsibility | Client (`src/features/timing/`, Planned M8-3) | PostgreSQL / PostGIS RPCs (Planned M8-2) |
|---|---|---|
| **Session & participant eligibility** | UI gating only (shows timing controls only for eligible `in_progress` closed-circuit sessions) | **Authoritative:** checks `auth.uid()`, COMPETE category, `closed_circuit` snapshot, active `session_participants`, verified `session_arrivals`, organizer exclusion, cutoff window |
| **GPS / motion acquisition** | Explicit opt-in foreground `watchPosition` (`enableHighAccuracy: true`) + monotonic clock (`performance.now()`) + optional summarized `DeviceMotion` metrics | Never trusts raw client verdicts; validates every coordinate, timestamp, and payload bound |
| **Crossing detection & lap time** | Runs pure TypeScript crossing detector strictly for **live zero-touch HUD display** and lap-packet segmentation | **Authoritative:** re-intersects `start_finish_line` in PostGIS against the immutable snapshot and computes `server_lap_ms`; client `lap_ms` is never trusted as official |
| **Qualification verdict** | Displays tentative local status (`syncing` / `queued_offline`) until server ack | **Authoritative:** assigns `validation_status` (`valid` \| `rejected`), `verification_tier` (`web_unverified`), and structured `rejection_reasons[]` |
| **Coordinate retention** | Keeps current lap buffer in memory; stores unsynced completed lap packets in IndexedDB only until server ack or sync-window expiry, then purges immediately | **Zero persistence:** validates submitted fixes inside the RPC transaction and **discards raw coordinates immediately**; persists only scalar metrics and a trace digest |

---

## 5. Crossing Interpolation, Direction, GPS Accuracy, Stale Fixes, and Dropout Handling (Proposed Contract)

Both the pure TypeScript live-HUD engine (M8-3) and the authoritative PostgreSQL/PostGIS validator (M8-2) must implement the exact same deterministic geometry and filtering contract so client HUD times closely match server-validated lap times.

### 5.1 Input Normalization & Stale/Invalid Fix Filtering
Each submitted fix contains `{ t_mono_ms, t_gps_ms, lat, lng, acc_m, speed_mps?, heading_deg? }`.
- Reject the entire submission (`22023` / `23514`) if any numeric field is `NULL`, `NaN`, infinite, out of WGS84 range (`lat` not in `[-90, 90]`, `lng` not in `[-180, 180]`), or `acc_m < 0`.
- Require strictly increasing monotonic timestamps: $t_{\text{mono}, i} > t_{\text{mono}, i-1}$. Non-monotonic sequences fail validation (`non_monotonic_timestamps`).
- **Stale / cached fix detection:** Compare $\Delta t_{\text{gps}} = t_{\text{gps}, i} - t_{\text{gps}, i-1}$ against $\Delta t_{\text{mono}} = t_{\text{mono}, i} - t_{\text{mono}, i-1}$. Drop or flag fixes with identical `(lat, lng, t_gps_ms)` duplicates or clock divergence $|\Delta t_{\text{gps}} - \Delta t_{\text{mono}}| > 2000\text{ ms}$ (`stale_gps_fix`).
- **Monotonic duration vs. server wall clock:** Measure all lap durations from monotonic timestamps (`performance.now()` on web; `elapsedRealtimeNanos` on future native), never `Date.now()`. Anchor run start wall-clock time via a lightweight `get_timing_clock()` RPC using RTT-midpoint calibration ($\text{offset} = t_{\text{server}} - (t_{\text{send}} + t_{\text{recv}}) / 2$, upgrading `clockOffsetMs` in `src/features/directions/countdown.ts`).

### 5.2 Start/Finish Gate Intersection & Interpolation
`track_configurations.start_finish_line` is already validated by `track_gate_problem` (`20261207000001`) as a 2-point straight segment of length 2–100 m crossing `layout` exactly once.
- **Strict segment intersection (no circular geofence):** Test 2D segment intersection between consecutive fix segment $(P_{i-1}, P_i)$ and `snapshot.start_finish_line` (projected into a local metric planar CRS / UTM or local equirectangular tangent plane centered on the gate so interpolation is metrically accurate).
- **Linear crossing-time interpolation:** If the segments properly intersect at fraction $\alpha \in [0, 1]$ along $(P_{i-1}, P_i)$, compute:
  $$t_{\text{cross}} = t_{\text{mono}, i-1} + \alpha \cdot (t_{\text{mono}, i} - t_{\text{mono}, i-1})$$
  Server lap duration is `server_lap_ms := round(t_cross_end - t_cross_start)`.

### 5.3 Direction Enforcement
`track_geometry_problem` (`20261207000001`) already validates that `layout` vertex order agrees with declared `direction` (`clockwise` or `counterclockwise`).
- Derive the unit forward tangent vector $\hat{d}$ of `snapshot.layout` at its unique intersection with `snapshot.start_finish_line`.
- A crossing segment $(P_{i-1}, P_i)$ is valid **only if** $(P_i - P_{i-1}) \cdot \hat{d} > 0$ (and movement displacement $\|P_i - P_{i-1}\| \ge 1.0\text{ m}$ to prevent sub-meter stationary jitter across the line).
- Reverse crossings are ignored for lap start/completion (and flagged `reverse_crossing` if submitted).

### 5.4 Accuracy, Dropout, Progression, and Physics Thresholds (Proposed Initial Defaults)
Thresholds below are **Proposed** initial engineering defaults for M8-2 and must be tuned against M8-5 real-device field tests before public launch:

| Rule | Qualifying Threshold (`valid`) | Failure Handling (`rejected` + Personal History) |
|---|---|---|
| **Venue boundary containment** | 100% of lap fixes satisfy `ST_Covers(snapshot.boundary, fix)` | `outside_venue_boundary` (hard rejection) |
| **Gate-bracketing fix accuracy** | Both $P_{i-1}$ and $P_i$ on start & end crossings have `acc_m <= 15` m | `poor_gate_accuracy` (recorded in personal history if $\le 40\text{ m}$) |
| **Lap-wide accuracy** | Median `acc_m <= 25` m and $\ge 90\%$ of fixes have `acc_m <= 25` m | `poor_gps_accuracy` |
| **Gate-bracketing inter-fix gap** | $\Delta t \le 3000\text{ ms}$ across both start and end gate segments | `gap_over_gate` (prevents straight-line teleport across gate) |
| **Mid-lap GPS dropout** | Max consecutive inter-fix gap $\le 5000\text{ ms}$ | `gps_dropout` (missed crossing / dropout never split into two laps) |
| **Corridor adherence** | $\ge 95\%$ of **bracketed lap fixes** (`[v_start_seg - 1 .. v_end_seg]`) covered by a single precomputed 40 m geodesic corridor buffer (`ST_Buffer(snapshot.layout::geography, 40.0, 'quad_segs=4')::geometry` + planar `ST_Covers`) | `off_track_corridor` |
| **Track progression & anti-shortcut** | Monotonic progression through auto-derived layout quarters (25%, 50%, 75% via `ST_LineLocatePoint`) and interpolated cumulative distance $\ge 0.80 \times \text{layout\_length\_m}$, evaluated **strictly over the bracketed lap** between Crossing #1 and Crossing #2 (trailing/leading padding fixes cannot satisfy progression or distance) | `incomplete_lap_progression` / `insufficient_distance` |
| **Minimum lap time / debounce** | `server_lap_ms >= max(5000, round(0.60 * layout_length_m / 105.56 * 1000))` (ceiling 380 km/h $\approx 105.56\text{ m/s}$). Client applies a 5 s crossing debounce to avoid premature splits; server intentionally fails closed if noisy jitter produces > 2 crossings or a reverse crossing in a submitted lap packet | `implausible_lap_time` / `missed_crossing_or_gap` |
| **Segment physics ceiling** | No bracketed lap segment implies speed $> 380\text{ km/h}$ or sustained acceleration $> 25\text{ m/s}^2$ across $\ge 1\text{ s}$ | `implausible_physics` |
| **Session cutoff window** | `started_at <= lap_started_at < lap_ended_at <= cutoff_at` (`cutoff_at = least(coalesce(closed_at, ends_at), ends_at)`) | `after_session_cutoff` / `before_session_start` |
| **Anti-replay & non-overlap** | Session-scoped shift-invariant spatial+relative-$\Delta t$ digest (`trace_sha256`) and non-overlapping interval check against prior `valid` laps for the same rider on the same snapshot (with 50 ms boundary tolerance for continuous back-to-back laps) | `duplicate_trace` / `overlapping_lap` |

**Missed crossings (Locked principle):** If GPS drops out across `start_finish_line`, the client and server **must never fabricate or retroactively split** a merged multi-lap stint into two qualifying laps. The merged attempt is persisted only in personal history as `rejected` (`missed_crossing_or_gap`) and excluded from shared group results.

---

## 6. Track Geometry Snapshots and Immutability (Locked Decision 11)

### Why Snapshotting Is Required
In `20261207000001_venue_boundaries_track_configurations.sql`, `track_configurations` rows remain editable whenever `lifecycle_status in ('draft', 'rejected')`, and `venue_transition_allowed` permits `approved -> suspended -> under_review -> rejected`. Referencing mutable `track_configurations` directly from historical laps would allow later layout or gate edits to invalidate past comparisons or break server validation mid-session.

### Account-Deletion and Historical-Results Behavior (Verified Against Existing `ON DELETE` FKs)
Verified existing cascade rules in `supabase/migrations/`:
- `profiles.id -> auth.users (id) on delete cascade` (`20261130000002`)
- `sessions.organizer_id -> profiles (id) on delete cascade` (`20261202000001`)
- `session_join_requests.session_id`, `session_participants.session_id`, `session_checkins.session_id`, `session_arrivals.participant_id`, `session_checkin_audit.session_id` all `on delete cascade` (`20261212000001`, `20261215000001`)
- `routes.session_id -> sessions (id) on delete set null` (`20261202000003` — existing precedent for preserving user-owned records when a session is deleted)
- Every user-owned table (`vehicles`, `routes`, `sessions`, `session_join_requests`, `session_participants`, `session_notifications`) uses `on delete cascade` on its owner/user FK.

To preserve immutable snapshots, participants' personal lap history, clean account deletion, and fail-closed authorization simultaneously:

| Deletion / Mutation Event | Planned FK & Cascade Path | Personal Lap History (`list_my_laps`) | Shared Group Results (`get_session_race_results`) | Audit (`race_lap_audit`) |
|---|---|---|---|---|
| **Organizer deletes account** (`auth.users -> profiles -> sessions` cascade) | `sessions` and `session_participants` cascade-delete. `race_session_configs.session_id`, `race_runs.session_id`, and `race_runs.participant_id` all use **`ON DELETE SET NULL`** (never `RESTRICT` and never `CASCADE` on `session_id`/`participant_id`). `race_runs.config_id -> race_session_configs (id)` stays intact (`ON DELETE RESTRICT` on snapshot row, which is never deleted). | **Preserved for every participant:** `race_runs` and `race_laps` survive intact with venue/track metadata (`venue_name`, `track_name`, `discipline`, `layout_kind`, `layout_length_m`, `geometry_sha256`, `started_at`, `closed_at`) from `race_session_configs`. | **Fail-closed (`NULL` / unavailable):** Once `sessions` and `session_participants` cascade-delete, membership proof no longer exists, so `get_session_race_results(p_session_id)` returns `NULL` (guaranteeing removed riders can never regain access). Active `submit_lap_attempt` calls also fail closed if the session was deleted mid-run. | **Preserved** (append-only, no FK to `profiles` or `sessions`, zero PII). |
| **Participant deletes account** (`auth.users -> profiles` cascade) | `session_participants`, `vehicles`, and `race_runs` (`user_id ... on delete cascade`) -> `race_laps` (`run_id ... on delete cascade`) cascade-delete. `race_session_configs` is untouched. | **Erased cleanly** (honors user account deletion; matches every other user-owned table in RaceMAKING). | **Deleted rider's anonymous row is removed and remaining competitors re-rank cleanly (`1, 2, ...`).** No orphaned unowned rows remain. | **Preserved** (no FK to `profiles`, zero PII — opaque `lap_id`, `config_id`, validation outcome, scalar quality metrics, timestamp). |
| **Participant deletes a garage vehicle** | `race_runs.vehicle_id -> vehicles (id) on delete set null`. | **Preserved:** immutable `vehicle_kind` and `vehicle_label` snapshots on `race_runs` stay intact. | **Preserved:** `vehicle_kind` snapshot on `race_runs` stays intact. | Untouched. |
| **Admin later edits/suspends track** | `track_configurations` edited after recycle (`suspended -> under_review -> rejected`) or suspended; `race_session_configs` is an independent snapshot. | **Unchanged** (`geometry_sha256`, layout length, and names never drift). | **Unchanged** (bound to `race_session_configs.id`). | Untouched. |

### Planned Design (M8-1)
- Create `public.race_session_configs` (RLS enabled, no direct client write grants):
  - `id uuid primary key default gen_random_uuid()`
  - `session_id uuid unique references public.sessions (id) on delete set null`
  - `approved_venue_id uuid references public.approved_venues (id) on delete set null`
  - `catalogue_venue_id uuid references public.venues (id) on delete set null`
  - `track_configuration_id uuid references public.track_configurations (id) on delete set null`
  - Copied immutable metadata (`not null`): `session_category public.session_category`, `session_starts_at timestamptz`, `session_ends_at timestamptz`, `venue_name text`, `track_name text`, `discipline public.motorsport_discipline`, `layout_kind public.track_layout_kind`, `direction public.track_direction`, `layout_length_m double precision`
  - Copied immutable PostGIS geometry: `boundary extensions.geometry(MultiPolygon, 4326) not null`, `layout extensions.geometry(LineString, 4326) not null`, `start_finish_line extensions.geometry(LineString, 4326) not null`, `finish_line extensions.geometry(LineString, 4326)` (nullable; `NULL` for closed circuits)
  - `geometry_sha256 text not null` (canonical WKB digest for auditability and layout-version equality)
  - `started_at timestamptz not null default now()`
  - `closed_at timestamptz null` (set once when `sessions.status` transitions `in_progress -> completed | cancelled | expired`)
- **Downstream FK ownership (M8-2):** `race_runs` holds `config_id uuid not null references public.race_session_configs (id) on delete restrict`, `session_id uuid references public.sessions (id) on delete set null`, `participant_id uuid references public.session_participants (id) on delete set null` (crucial: must be `ON DELETE SET NULL`, never `CASCADE` or `RESTRICT`, so organizer account deletion cascades `session_participants` cleanly without wiping riders' personal lap history), and `user_id uuid not null references public.profiles (id) on delete cascade`. `race_laps` references `race_runs (id) on delete cascade`. `race_lap_audit` keeps no FK to `profiles` or `sessions`.
- **Atomic creation on start:** When a COMPETE session transitions to `in_progress` (after existing `sessions_before_update` / `session_assert_track` / `sessions_zz_start_gate` succeed while `track_session_lock` holds `FOR SHARE` locks on the venue, boundary, and track rows), an `AFTER UPDATE` trigger inserts the `race_session_configs` snapshot in the same transaction.
- **Immutability trigger (`BEFORE UPDATE OR DELETE`):** Blocks `DELETE` and blocks `UPDATE` on every geometry, metadata, digest, and `started_at` column. Permits only: (1) a single transition of `closed_at` from `NULL` to `now()` when `sessions.status` leaves `in_progress` (`completed`, `cancelled`, or `expired`), and (2) `ON DELETE SET NULL` nullification (`OLD.<col> IS NOT NULL AND NEW.<col> IS NULL`) on the four nullable parent FK columns (`session_id`, `approved_venue_id`, `catalogue_venue_id`, `track_configuration_id`) so PostgreSQL FK cascades during account deletion succeed while repointing (`NULL -> uuid` or `uuid1 -> uuid2`) remains impossible.
- **Participant geometry access fix (M8-1):** Update `public.get_session_venue_geometry(p_session_id)` so that while `s.status = 'in_progress'` and `s.ends_at > now()`, an active `session_participants` member receives the venue boundary, layout, `start_finish_line`, `layout_kind`, `direction`, `length_m`, and `track_configuration_id` directly from `race_session_configs` (guaranteeing parity with server validation even if the live catalogue venue is suspended mid-session). Non-participants, removed/left participants, completed/cancelled sessions, and expired sessions (`now() >= ends_at`) continue receiving `NULL`.
- **Organizer completion control (M8-1):** Add explicit `completeSession` Server Action and confirmation dialog in `src/features/sessions/LifecycleActions.tsx` calling existing `transition_session(id, 'completed')`.

---

## 7. Identity, Authorization, Vehicle Binding, and Group-Result Visibility

### Authorization Matrix (Locked Decisions 3, 6, 7, 8, 9)

| Operation (Planned M8-2 RPCs) | Caller Requirement | Explicit Exclusions |
|---|---|---|
| `get_timing_clock()` | `authenticated` | `anon` rejected |
| `start_race_run(p_session_id, p_vehicle_id default null)` | **Online pre-grid call only:** `auth.uid()` is an `active` `session_participants` member with a `session_arrivals` row; session is `compete`, `in_progress`, `now() < ends_at`, and `race_session_configs.layout_kind = 'closed_circuit'` | Organizer (`s.organizer_id = auth.uid()`), RIDE categories, `point_to_point` layouts (`drag_event` or non-drag `point_to_point` tracks), unverified arrivals, removed/left participants, post-cutoff/offline run starts, non-participants (`P0002`) |
| `submit_lap_attempt(p_run_id, p_idempotency_key, p_fixes, p_motion_summary default null)` | Caller owns server-issued `race_runs.user_id = auth.uid()`; session still exists (`session_id is not null`); run was armed before cutoff; `now() <= cutoff_at + interval '30 minutes'`; lap crossing timestamps strictly inside `[started_at, cutoff_at]` (and before `participant_ended_at` if left/removed) | Cross-user run IDs (`P0002`), unknown/offline-invented run IDs, deleted session, crossings after `closed_at`/`ends_at`, submissions after 30-min sync grace, payload > 600 points |
| `finish_race_run(p_run_id)` | Caller owns `race_runs.user_id = auth.uid()` | Other users (`P0002`) |
| `list_my_laps(...)` / `get_my_run(p_run_id)` | Owner only (`user_id = auth.uid()`) | Other users, organizer, `anon` |
| `get_session_race_results(p_session_id)` | Closed-circuit COMPETE session (`c.layout_kind = 'closed_circuit'`). Caller is the session organizer (`s.organizer_id = auth.uid()`) OR a participant with `status = 'active'` OR (`status = 'left'` AND `ended_at >= c.started_at` AND verified `session_arrivals` row), AND **no** `status = 'removed'` row for that session. Remains readable after `completed`/`ends_at` as an anonymous results-only read model. | `anon`, non-participants, `drag_event` / `point_to_point` layouts, pre-start drop-outs who left before check-in/`in_progress`, `removed` participants (even if they had an earlier `left` row before rejoining), pending/rejected requesters, deleted session (`NULL` / `P0002`) |

All RPCs are `SECURITY DEFINER`, `set search_path = ''`, revoked from `public` and `anon`, with `auth.uid()` checked inside and `P0002` parity so unauthorized callers cannot probe session or run existence. No client `INSERT`/`UPDATE`/`DELETE` grants are placed on `race_session_configs`, `race_runs`, `race_laps`, or `race_lap_audit`.

### Optional Vehicle Binding (Locked Decision 6)
- `race_runs` stores:
  - `vehicle_id uuid null references public.vehicles (id) on delete set null`
  - Immutable snapshot columns `vehicle_kind public.vehicle_kind null` and `vehicle_label text null` (derived server-side as `make || ' ' || model || ' (' || year || ')'` at run start).
- On `start_race_run`: if `p_vehicle_id IS NOT NULL`, the RPC selects from `public.vehicles` where `id = p_vehicle_id and owner_id = auth.uid()`.
  - Not found → raise `P0002` (does not leak existence of another user's vehicle).
  - Compatibility check: if `sessions.vehicle_kind IS NOT NULL` and `vehicles.kind <> sessions.vehicle_kind` → raise `23514` (`vehicle kind does not match this session`). If `sessions.vehicle_kind IS NULL` ("any vehicle"), either `car` or `motorcycle` is accepted.

### Anonymous Shared Group Results — ADR 0014 A7 Strictly Preserved (Locked Decision 8)
ADR 0014 A7 ("Participants do not see each other") and `participants_select` (`20261212000001`) are **preserved without exception** — Phase 8 does **not** override A7.

`get_session_race_results(p_session_id)` enforces five strict rules:
1. **Anonymous competitors ranked by lap time (`is_me` only):** Competitors are ordered by `best_lap_ms asc, best_lap_recorded_at asc` and represented solely by `rank` (1, 2, 3…) and `is_me` (`boolean`, `true` only on the caller's own row).
2. **Zero peer identity:** Never returns usernames, aliases, names, UUIDs (`user_id`, `run_id`, `participant_id`), avatars, `verification_level`, or identifying `vehicle_label` strings. Exact `vehicle_label` stays private to the owner in `list_my_laps`.
3. **Opt-in (timed valid laps only):** Only riders who explicitly armed timing (`start_race_run`) and recorded **at least 1 valid lap** appear on the board. Untimed attendees never appear, preventing participant-count/roster inference.
4. **Access control (`active` + post-start voluntarily `left`, never `removed` or pre-start drop-outs):**
   - Readable by the session organizer (`s.organizer_id = auth.uid()`) OR a participant who satisfies:
     ```sql
     exists (
       select 1 from public.session_participants p
       where p.session_id = p_session_id and p.user_id = auth.uid()
         and (
           p.status = 'active'
           or (
             p.status = 'left'
             and p.ended_at is not null
             and p.ended_at >= c.started_at
             and exists (select 1 from public.session_arrivals a where a.participant_id = p.id)
           )
         )
     )
     and not exists (
       select 1 from public.session_participants p
       where p.session_id = p_session_id and p.user_id = auth.uid()
         and p.status = 'removed'
     )
     ```
     Requiring `p.ended_at >= c.started_at` and verified `session_arrivals` for `status = 'left'` guarantees pre-start drop-outs who left during `open` before check-in/`in_progress` cannot read results from a race they never attended, while checking `not exists (... status = 'removed')` closes the rejoin-then-remove edge case (`20261230000003_race_timing_audit_hardening.sql`).
   - **Mid-session leave / removal behavior (Locked):** If a participant calls `leave_session` or is removed via `remove_participant` during `in_progress`, a trigger freezes any open `race_runs` at `now()` (`ended_at`), blocking any crossings after that instant. Riders who voluntarily leave retain read access to `get_session_race_results` and their valid pre-leave laps remain eligible anonymously on the board (and in their personal history); `removed` participants lose read access and their laps are excluded from `get_session_race_results` (while remaining in their own `list_my_laps`).
5. **After session end (results-only endpoint):** Because `get_joined_session` returns `NULL` once a session completes or reaches `ends_at` (`20261224000001`), `get_session_race_results` remains accessible after `completed` and after `ends_at` through a dedicated **results-only endpoint/view** while private session and location access stays strictly expired at `ends_at`:
   - **Session header allowlist:** `session_id`, `category`, `starts_at`, `session_status`, `venue_name`, `track_name`, `layout_kind`, `geometry_sha256`, `started_at`, `closed_at` (all non-private snapshot metadata; `NULL` returned for non-`closed_circuit` layouts).
   - **Ranked row allowlist:** `rank` (`integer`), `is_me` (`boolean`), `vehicle_kind` (`car | motorcycle | null`), `best_lap_ms` (`integer`), `valid_lap_count` (`integer`), `best_lap_recorded_at` (`timestamptz`), `verification_tier` (`web_unverified`).
   - **Explicitly omitted:** usernames, aliases, names, UUIDs, avatars, `verification_level`, `vehicle_label`, untimed participants, rejected personal attempts, peer rejection diagnostics, raw GPS coordinates, `meeting_point`, private `description`/`requirements`, venue geometry, private routes, and garage photos/modifications.

### COMPETE Check-In Unchanged (Locked Decision 7)
Existing manual verification (`verify_arrival_manual`, ADR 0017) remains the arrival flow for COMPETE sessions (`sessions.meeting_point IS NULL`). `check_in_gps`, `open_check_in`, `extend_arrival_deadline`, and `sessions_zz_start_gate` are not redesigned or altered.

---

## 8. Personal History vs. Shared Group Results vs. Future Global Leaderboards (Locked Decisions 5 & 8)

| Layer | Audience | Included Laps | Verification Label | Lifetime | Phase |
|---|---|---|---|---|---|
| **Personal Lap History** | Recording rider only (`user_id = auth.uid()`) | All completed attempts (`valid` and `rejected`), with machine-readable `rejection_reasons[]`, optional `vehicle_label`, and quality summary (`median_accuracy_m`, `fix_count`, `corridor_pct`) | `web_unverified` (provisional) | Persistent (owner-only; survives session end and organizer account deletion via `race_session_configs`) | Phase 8 (M8-4) |
| **Shared GROUP Session Results** | Session organizer + `active` or voluntarily `left` participants (never `removed`) | Qualifying (`validation_status = 'valid'`) laps for opt-in timed riders (≥ 1 valid lap, excluding `removed`) ranked by `best_lap_ms asc`; **anonymous competitors** (`rank`, `is_me` only — zero peer identity) | Prominently badged `web_unverified` / provisional | Readable during `in_progress` and after `completed`/`ends_at` via results-only endpoint (zero private session/location data; fail-closed if organizer deletes session) | Phase 8 (M8-4) |
| **Official Global & Weekly Leaderboards** | Public / community | **NOT built in Phase 8.** Schema enforces `verification_tier` separation so `web_unverified` rows are **hard-excluded** from any future global/weekly leaderboard query or materialized view | Requires future native attestation / verified hardware / moderation workflow | Future Phase 11 | Phase 11+ |

---

## 9. GPS Privacy, Retention, Offline Sync, and Session Cutoff (Locked Decisions 4 & 10)

### Reconciliation with ADR 0003 ("No Live Tracking")
Phase 8 upholds ADR 0003's core privacy commitment:
- **No live tracking:** No rider coordinate is ever stored in a live-position table, broadcast over Supabase Realtime, or rendered to organizers or peers.
- **No background tracking:** `watchPosition` runs exclusively while the browser tab is active in the foreground inside a rider-armed `in_progress` COMPETE session, and stops immediately on run finish, session close, `ends_at`, or sustained venue-boundary exit.
- **Zero raw-coordinate database retention (Decision 4):** `submit_lap_attempt` parses transient fixes in memory inside PostgreSQL, performs PostGIS validation, stores only scalar validation metrics (`fix_count`, `median_accuracy_m`, `max_gap_ms`, `corridor_pct`, `measured_distance_m`, `trace_sha256` duplicate digest), and discards every `(lat, lng)` value before the transaction commits. No table stores raw GPS traces.
- **Inherited Pre-Launch Blocker (Request-Body & Slow-Query Parameter Logging):** As documented in ADR 0018 for `sessions_nearby`, submitting transient GPS arrays to `POST /rest/v1/rpc/submit_lap_attempt` places coordinates in the HTTP request body and passes them as a SQL `jsonb` parameter (`p_fixes`). Production infrastructure (Supabase API gateway/Kong, PostgREST, PostgreSQL `log_statement` AND `log_min_duration_statement` slow-query parameter logging, Vercel/CDN/WAF, APM) must be audited before public launch to ensure request bodies and SQL parameters containing GPS coordinates are never logged or retained.

### Online Pre-Grid Arming & Bounded 30-Minute Offline Lap Sync (Locked Decision 10)
Circuits commonly have weak cellular coverage on track and in pit garages.
- **Online arming required (`start_race_run`):** A rider must arm their run online while `sessions.status = 'in_progress'` and `now() < ends_at` to receive a server-issued `run_id`. Offline run fabrication is never allowed.
- **Temporary client-side IndexedDB buffer (completed laps only):** Once a server-issued `run_id` is active, completed lap packets are buffered temporarily in browser IndexedDB on the rider's own device keyed by `(run_id, idempotency_key)` until synced, and **purged immediately** upon server acknowledgment or once `cutoff_at + 30 minutes` elapses (evaluated against server-calibrated `get_timing_clock()`, never raw device `Date.now()`, so skewed phone clocks cannot prematurely delete valid pre-cutoff laps while offline).
- **Idempotency:** `race_laps` enforces `UNIQUE (run_id, idempotency_key)`. Retries after connectivity recovery return the existing validation result without duplicating laps.
- **Strict session cutoff:**
  - Define `cutoff_at := least(coalesce(race_session_configs.closed_at, sessions.ends_at), sessions.ends_at)`.
  - Every lap crossing timestamp must satisfy `race_session_configs.started_at <= lap_started_at < lap_ended_at <= cutoff_at`. Crossings after `closed_at` (`completed`/`cancelled`) or `ends_at` are always rejected (`after_session_cutoff`).
  - Delayed upload of pre-cutoff laps is accepted only while `now() <= cutoff_at + interval '30 minutes'`. After +30 minutes, `submit_lap_attempt` refuses uploads with `23514` (`sync_window_closed`).
- **Strict isolation from private-access expiry (`20261224000001`):**
  - `get_joined_session` and `get_joined_session_route` are **never modified** by Phase 8 and continue cutting off strictly at `now() >= ends_at` (and terminal statuses) with zero grace period.
  - `get_session_venue_geometry` for participants also cuts off strictly at `now() >= ends_at` or when `sessions.status <> 'in_progress'`.
  - During the 30-minute delayed upload window, `submit_lap_attempt` is a write-only submission endpoint returning only `{ lap_id, lap_number, server_lap_ms, validation_status, verification_tier, rejection_reasons }` — zero location, venue, or private session details.
  - After session end, `get_session_race_results` serves only the anonymous results-only summary (§7) with zero private session/location fields.

---

## 10. Web vs. Future Capacitor / Native Verification Limitations

| Capability | Current Web App (Next.js in Mobile Chrome / Safari) | Future Capacitor / Native Android (Planned) |
|---|---|---|
| **GPS sampling rate & accuracy** | Typically ~1 Hz with OS jitter, 3–15 m horizontal error (at 150 km/h $\approx 41.7\text{ m/s}$, 1 Hz + error yields ~0.15–0.50 s timing uncertainty even with linear gate interpolation) | 1–10 Hz fused GNSS + optional raw GNSS API |
| **Screen lock / backgrounding** | Mobile OS suspends JS and `watchPosition` when screen locks or tab backgrounds; `navigator.wakeLock` can be dropped by OS power policies or unsupported in older WebViews | Native foreground service with persistent notification survives screen-off in pocket/suit |
| **Motion sensors (`DeviceMotion`)** | Optional; requires explicit user-gesture permission on iOS Safari; variable sample rate; easily throttled | Deterministic native IMU/accelerometer sampling synchronized with GNSS |
| **Anti-spoofing & attestation** | **None:** Browser JS exposes zero mock-location flags (`isMock`), zero satellite/CN0 telemetry, and zero Play Integrity / App Attest proof | OS mock-location detection, GNSS sanity signals, Play Integrity / App Attest, IMU-to-GPS cross-correlation |
| **Leaderboard eligibility** | **`web_unverified` (provisional only):** personal history & private session group results; **permanently excluded** from official global leaderboards | Eligible for higher verification tier once native attestation and Phase 12 moderation are implemented |

---

## 11. Physical Safety and Zero-Touch Requirements (Locked Decision 12)

1. **Pre-grid arming only:** Riders arm timing online while stationary in paddock/staging after acknowledging a concise closed-course safety notice (approved venue only; mount device securely; never operate phone while moving; valid laps appear anonymously on this session's private results board). For `point_to_point` sessions, timing controls stay disabled with an explicit "closed-circuit timing only" notice.
2. **Zero-touch active HUD:** Once armed, continuous S/F detection requires zero taps to start timing or record laps. The active timing screen uses a dark, OLED-friendly high-contrast numeric layout (Obsidian `#101114`, White `#F2F2F2`, Acid Lime `#B6FF00`, Signal Orange `#FF4D24`; Bebas Neue + IBM Plex Mono) displaying elapsed time, current/last/best lap, lap count, and GPS lock quality.
3. **No live map during active timing:** Do not render a continuously re-centering MapLibre vector map while `armed`/`running` — this prevents driver distraction, excessive battery drain, and thermal throttling in Indonesian ambient heat (30–38 °C).
4. **Motion-guarded controls:** Non-emergency UI actions and dialogs are disabled/hidden while GPS speed exceeds 10 km/h (with automatic unlock on GPS loss or > 5 s fix blackout so a parked rider in a covered pit garage is never trapped); ending a run requires an explicit stationary 1.5 s hold-to-stop gesture. Sustained `>= 15 s` exit outside `snapshot.boundary` (`Polygon | MultiPolygon`) automatically terminates foreground GPS and finishes the run.
5. **Wake Lock & dropout honesty:** Request `navigator.wakeLock` on arming and display a clear warning if Wake Lock is unsupported or released (explaining that locking the screen pauses browser GPS).
6. **Public-road prohibition:** Enforced at the database layer (`session_group(category) = 'compete'` + approved `race_session_configs` snapshot + 100% venue boundary containment). No RIDE session can ever create a run or lap.

---

## 12. Anti-Cheat Limitations, Dispute Boundaries, Rate Limiting, and Payload Caps

### Anti-Cheat Reality & Boundaries
- **Caught server-side:** Out-of-venue points, off-track shortcuts, trailing/leading padding outside the bracketed lap crossings, reverse crossings, skipped quarters, GPS gaps over the gate, poor accuracy, impossible speed/acceleration, wall-clock tampering, stale/cached or clock-divergent fixes, duplicate trace replay (via shift-invariant session-scoped `trace_sha256`), overlapping valid lap intervals (`overlapping_lap`), unauthorized riders, and out-of-window submissions.
- **NOT catchable on web clients:** A motivated attacker crafting a smooth, physically plausible synthetic GPS trajectory along the real track geometry and submitting it directly to PostgREST or through a mocked browser geolocation provider. Because browser JS lacks hardware attestation and OS mock-location flags, this ceiling is fundamental to web timing and is the primary reason `web_unverified` results are excluded from official global leaderboards.
- **Audit & future dispute boundary:**
  - `public.race_lap_audit` (append-only, no client grants, no cascading FK on `profiles` or `sessions` so account deletion cannot erase history, mirroring `session_checkin_audit` in ADR 0017) records lap submission, validation outcome, quality metrics, run finish/freeze transitions, and future moderation actions. Idempotent replay audit inserts (`lap_idempotent_replay`) are bounded to at most **5 rows per `lap_id` within the 30-minute sync window** and **0 rows after the sync window closes** to prevent unbounded audit write amplification (`20261230000003_race_timing_audit_hardening.sql`).
  - `race_laps` includes `moderation_status` (`none` \| `disputed` \| `revoked`, writable only by future admin/moderator RPCs) so Phase 12 moderation can flag or revoke contested results without schema rewrites.
  - **Privacy vs. dispute trade-off (explicitly accepted via Decision 4):** Because raw GPS coordinates are discarded immediately after validation, future Phase 12 moderators reviewing a `web_unverified` dispute will rely on stored validation metrics, timestamps, audit history, and organizer corroboration rather than raw trace playback.

### Rate Limiting and Payload-Size Requirements
- **Unresolved Pre-Launch Blocker (Q7, ADR 0009 D8, ADR 0018):** `src/lib/rate-limit/index.ts` remains `NoopRateLimiter`, and PostgREST RPCs can be called directly bypassing Next.js. Exposing PostGIS trace-validation RPCs publicly without gateway/edge rate limiting is a CPU DoS vector and remains a **mandatory pre-launch blocker** before public launch.
- **Mandatory DB-enforced hard limits (built in M8-2, non-bypassable via PostgREST):**
  - **Payload cap:** Maximum **600 fixes per `submit_lap_attempt`** call (and max JSON payload size ~128 KB); rejected immediately before executing PostGIS spatial functions.
  - **Session/run caps:** Maximum **10 runs** per participant per session, **120 lap attempts** per run, and **200 lap attempts** per participant per session.
  - **Burst guard:** Serialize per-user submissions with `pg_advisory_xact_lock` and enforce a rolling SQL burst limit (e.g., max **20 `submit_lap_attempt` calls per user per 60 seconds**) to bound database CPU during reconnect bursts while protecting against floods.

---

## 13. Required Test Strategy (Across M8-1–M8-5)

1. **Unit tests (Vitest):** Pure TypeScript crossing detector (segment intersection, collinear/endpoint cases, direction dot-product, linear interpolation, `Polygon | MultiPolygon` boundary containment, accuracy & stale/clock-divergent fix filters, gap-preserving `capLapFixes`, dropout rejection, debounce & quarter progression, continuous S/F state machine, RTT-calibrated monotonic clock math, IndexedDB offline lap queue serialization, idempotency retry & immediate purge).
2. **Database / pgTAP tests (`supabase/tests/`):**
   - `get_session_venue_geometry` returns snapshot geometry to active participants during `in_progress` and returns `NULL` to non-participants, removed/left participants, completed/cancelled sessions, and after `ends_at`.
   - `race_session_configs` snapshot creation on `-> in_progress`, `closed_at` write-once on `completed`/`cancelled`/`expired` (including `expire_sessions()`), full geometry immutability, independence from later `track_configurations` edits, and **account-deletion cascade tests**: (a) deleting the organizer's profile/account succeeds cleanly, sets `race_session_configs.session_id`, `race_runs.session_id`, and `race_runs.participant_id` to `NULL`, preserves participants' personal lap history via `list_my_laps`, and makes `get_session_race_results` fail closed (`NULL`); (b) deleting a participant's profile/account erases their `race_runs`/`race_laps`, re-ranks remaining anonymous competitors, and preserves `race_session_configs` and PII-free `race_lap_audit`; (c) deleting a garage vehicle sets `race_runs.vehicle_id` to `NULL` while preserving `vehicle_kind`/`vehicle_label` snapshots.
   - Default-deny RLS on `race_session_configs`, `race_runs`, `race_laps`, `race_lap_audit`.
   - Authorization denials: RIDE sessions, `point_to_point` layouts (`drag_event` and non-drag `point_to_point` tracks), organizers, unverified arrivals, removed/left participants calling `start_race_run`, offline/unknown `run_id`, foreign `vehicle_id`, mismatched `vehicle_kind`, `anon`.
   - Deterministic PostGIS validator test vectors: valid lap, reverse crossing, shortcut, trailing-padding bypass rejection, `+1 ms` shifted overlapping replay rejection vs. valid continuous back-to-back Lap 2, outside-boundary fix, poor accuracy, gap over gate, mid-lap dropout, impossible speed/accel, duplicate `idempotency_key` with bounded replay audit, crossing after `closed_at`/`ends_at`, valid +29 min delayed upload vs. rejected +31 min upload, >600-fix payload rejection, zero raw coordinates persisted in any table.
   - `get_session_race_results` anonymous contract: `closed_circuit` COMPETE only (`NULL` for `drag_event` / `point_to_point`); readable by organizer and `active` or post-start arrival-verified `left` participants (including after `completed`/`ends_at` with zero private session fields); `NULL` for pre-start drop-outs who left before check-in/`in_progress`, `removed` participants (including the left-then-rejoined-then-removed case), non-participants, and `anon`; returns only `rank`, `is_me`, `vehicle_kind`, lap summary, and `verification_tier` — zero usernames, aliases, names, UUIDs, avatars, `verification_level`, `vehicle_label`, untimed attendees, rejected attempts, or private locations.
3. **Concurrency tests (`supabase/tests/concurrency/`):** Parallel duplicate `submit_lap_attempt` with identical `idempotency_key`; concurrent `submit_lap_attempt` vs. `completeSession` / `remove_participant` / `leave_session`; concurrent `startSession` snapshotting vs. admin track suspension.
4. **Real local Supabase + PostGIS full-stack integration (`npm run test:integration:local`):** Zero mocked RPCs — exercises real GoTrue JWT auth, real PostgREST endpoints, real `get_race_session_config` `MultiPolygon` parsing via `parseRaceSessionConfig`, real `LapTimingEngine` ↔ PostGIS `submit_lap_attempt` `<= 2 ms` parity on a 500-vertex realistic smooth circuit, live exploit rejections over PostgREST, and post-end anonymous results.
5. **Mocked UI/A11y E2E tests (`npm run e2e:timing`):** Playwright closed-circuit race UI flow via controllable synthetic geolocation against an isolated mock Supabase HTTP server (online arming, continuous multi-lap, motion lock, brief-tap vs. 1.5 s hold-to-stop, offline queue + reconnect sync, post-end results-only anonymous view & personal history, WCAG 2A/2AA axe-core audit), plus full Phase 1–7 regression.
6. **Performance & real-device field verification (M8-5 gate before public rollout):**
   - PostGIS latency benchmark under 30 concurrent lap uploads (re-benchmarked after `20261230000003`: `p95 = 900.9 ms` on 5-vertex / `914.1 ms` on 500-vertex circuit, 30/30 valid; single-call 500-vertex CPU `16.4 ms` for 200 pts / `44.7 ms` for 600 pts).
   - Real mobile field test on Android Chrome and iOS Safari documenting measured GPS accuracy error bounds, Wake Lock reliability, thermal behavior, and cellular dropout recovery (**remains open hardware gate**).

---

## 14. Milestone Breakdown, Dependencies, and Acceptance Criteria (M8-0–M8-5)

### M8-0 — Architecture Decision Record & Roadmap Alignment (**DONE — Merged in PR #14, `9e1e62f`**)
- **Scope:** Author ADR 0019 (`docs/adr/0019-race-timing-architecture.md`), align `docs/ROADMAP.md` (and `README.md` / ADR cross-references) to approved Phase 8 scope and M8-0–M8-5 sequence.
- **Dependencies:** Phase 7 M7-0–M7-5 merged on `main` (`957e0d7`); owner approval of Decisions 1–12, the anonymous results-board rules (ADR 0014 A7 preserved), and the account-deletion/historical-results cascade matrix.
- **Affected files:** `docs/adr/0019-race-timing-architecture.md`, `docs/ROADMAP.md`, `README.md`, cross-reference notes in ADRs 0003, 0013, and 0014.
- **Acceptance criteria:** All 12 approved defaults, anonymous results rules, and account-deletion cascades documented cleanly; implemented baseline distinguished from planned work; zero code, migration, or hosted DB changes.
- **Required tests:** Diff review, link/reference verification, doc consistency checks.
- **Security/privacy risks:** None (documentation only); prevents premature coding against conflicting roadmap or RLS assumptions.

### M8-1 — Session Lifecycle & Immutable Geometry Prerequisites (**IMPLEMENTED — Local Branch `feat/phase8-race-timing`**)
- **Scope:**
  1. Forward-only migration (`20261230000001_race_session_configs_and_geometry.sql`) adding standalone immutable `public.race_session_configs` (surrogate `id` PK, `ON DELETE SET NULL` parent FKs + `BEFORE UPDATE` trigger allowance so organizer account deletion is never blocked) populated atomically when a COMPETE session starts (`-> in_progress`), setting `closed_at` once on `-> completed`/`cancelled`/`expired`.
  2. Update `get_session_venue_geometry(p_session_id)` to serve snapshot geometry (including `track_configuration_id`) to active participants during `in_progress` while `s.ends_at > now()`, keeping `NULL` for everyone else, completed/cancelled sessions, and after expiry.
  3. Expose explicit organizer `completeSession` action (`in_progress -> completed`) with confirmation dialog in `src/features/sessions/LifecycleActions.tsx` and `src/features/sessions/actions.ts`.
- **Dependencies:** M8-0 approved and merged.
- **Affected areas:** `supabase/migrations/20261230000001_race_session_configs_and_geometry.sql`, `supabase/tests/race_session_configs.test.sql`, `supabase/tests/session_venue_geometry.test.sql`, `src/features/sessions/LifecycleActions.tsx`, `src/features/sessions/actions.ts`, `src/features/sessions/lifecycle.ts`, `src/app/(app)/sessions/[id]/page.tsx`, `src/app/(app)/sessions/joined/[id]/page.tsx`.
- **Acceptance criteria:** Active participants retain venue boundary, track layout, and S/F gate during `in_progress`; organizer can cleanly complete a running session; later admin track edits do not mutate `race_session_configs`; organizer account deletion cascades cleanly with `session_id` nulled; `get_joined_session` strict `ends_at` expiry remains untouched.
- **Required tests:** pgTAP (geometry access matrix, snapshot immutability, `closed_at` transitions, organizer deletion cascade, strict cutoff), Vitest (lifecycle/actions), Playwright lifecycle test.
- **Security/privacy risks:** Widening `get_session_venue_geometry` must never expose geometry to non-participants, removed/left participants, completed sessions, or expired sessions.

### M8-2 — Timing Schema, RLS, and Authoritative PostGIS Validator (**IMPLEMENTED & AUDIT-HARDENED — Local Branch `feat/phase8-race-timing`**)
- **Scope:** Forward-only migrations (`20261230000002_race_timing_schema_and_validation.sql` + `20261230000003_race_timing_audit_hardening.sql`) adding `public.race_runs`, `public.race_laps`, `public.race_lap_audit`, RLS default-deny, triggers (freezing open runs on leave/removal, blocking RIDE/`point_to_point`/organizer runs), and `SECURITY DEFINER` RPCs (`get_timing_clock`, online-only `start_race_run`, `submit_lap_attempt`, `finish_race_run`, `list_my_laps`, `get_my_run`, post-end anonymous results-only `get_session_race_results`) implementing deterministic bracketed PostGIS crossing/direction/boundary/corridor/progression/physics validation, shift-invariant `trace_sha256` & `overlapping_lap` rejection, bounded idempotent replay auditing, immediate raw-coordinate discard, optional vehicle validation, 30-minute delayed lap upload window, ADR 0014 A7-preserving anonymous group results (`closed_circuit` only; `rank`, `is_me`, zero peer identity; organizer + `active` or post-start arrival-verified `left` minus `removed`), idempotency, account-deletion cascade safety (`participant_id`/`session_id` `ON DELETE SET NULL`; `user_id` `ON DELETE CASCADE`), and DB payload/burst caps.
- **Dependencies:** M8-1 complete and verified.
- **Affected areas:** Forward-only migrations in `supabase/migrations/`, pgTAP test suites `supabase/tests/race_timing_schema_auth.test.sql` and `supabase/tests/race_timing_validation.test.sql`, concurrency test `supabase/tests/concurrency/race_timing_race.sh`.
- **Acceptance criteria:** All validation vectors pass deterministically; zero raw coordinates stored; `web_unverified` tier enforced; RIDE, `point_to_point`, organizer, unverified arrival, offline run creation, and post-cutoff crossings all fail closed; `get_session_race_results` exposes zero peer identity, honors `active`/post-start `left` vs. `removed`/pre-start `left` access, and stays readable post-end without private session fields; account-deletion cascades pass all matrix cases; idempotent retries and concurrency races safe.
- **Required tests:** Full pgTAP suite (including organizer/participant/vehicle deletion and exploit regressions) + concurrency harness + PostGIS validation latency check.
- **Security/privacy risks:** CPU DoS if payload/burst limits are weak; RLS/definer privilege leaks; accidental leakage of peer identities, untimed attendees, `removed` riders, private locations, or other riders' rejected attempts in `get_session_race_results`.

### M8-3 — Pure Timing Engine, Foreground Capture & Offline Sync Client (**IMPLEMENTED & AUDIT-HARDENED — Local Branch `feat/phase8-race-timing`**)
- **Scope:** Dedicated `src/features/timing/` module (`engine.ts`, `capture.ts`, `clock.ts`, `queue.ts`, `client.ts`, `queries.ts`, `types.ts`, `errors.ts`): pure TS closed-circuit continuous S/F crossing detector mirroring M8-2 math with `Polygon | MultiPolygon` boundary support, SQL-matched GPS clock divergence rejection, gap-preserving `capLapFixes`, foreground `watchPosition` capture (isolated from `arrival/location.ts` and `map/discovery/location.ts`), optional `DeviceMotion` summary, Wake Lock wrapper, RTT clock sync, IndexedDB offline lap retry queue keyed by `(run_id, idempotency_key)` with server-clock-calibrated purge and immediate post-ack/window-expiry deletion.
- **Dependencies:** M8-2 complete and verified.
- **Affected areas:** `src/features/timing/` directory and unit test suite.
- **Acceptance criteria:** Crossing interpolation parity (`<= 2 ms`) between TS engine and real PostGIS validator; arming requires online `start_race_run`; completed offline laps survive page reloads and cellular loss and sync idempotently within the 30-minute window then purge immediately from IndexedDB; GPS stops immediately on end/cutoff/boundary exit; zero modifications to existing arrival or discovery location helpers.
- **Required tests:** Comprehensive Vitest unit test suite covering geometry, edge cases, clock drift, dropout/missed crossings, and offline queue recovery/purge.
- **Security/privacy risks:** Residual raw GPS points left in IndexedDB if purge fails on error/expiry; silent clock skew or Wake Lock drop misleading riders.

### M8-4 — Zero-Touch Timing HUD, Personal Lap History & Anonymous Shared Group Results UI (**IMPLEMENTED & AUDIT-HARDENED — Local Branch `feat/phase8-race-timing`**)
- **Scope:** High-contrast dark OLED zero-touch timing HUD for active closed-circuit COMPETE sessions (online pre-grid arming + optional compatible garage vehicle picker + closed-course safety notice + `point_to_point` unsupported notice + Wake Lock warning + motion-locked controls with GPS-loss unlock + stationary 1.5 s hold-to-stop + automatic stop on `>= 15 s` venue exit), personal lap history screen (`/sessions/laps`), and dedicated results-only anonymous GROUP session results view (`/sessions/results/[id]`, accessible during `in_progress` and after `completed`/`ends_at` without re-opening private session details, displaying anonymous ranked competitors + `is_me` highlight + honest `web_unverified` / provisional badges). Indonesian (`messages/id.json`) copy (matching repo's single-locale i18n setup). `Cache-Control: private, no-store, max-age=0` headers cover `/sessions/:path*`.
- **Dependencies:** M8-3 complete and verified.
- **Affected areas:** `src/features/timing/*.tsx`, `src/app/(app)/sessions/joined/[id]/page.tsx`, `src/app/(app)/sessions/[id]/page.tsx`, `src/app/(app)/sessions/laps/page.tsx`, `src/app/(app)/sessions/results/[id]/page.tsx`, `messages/id.json`.
- **Acceptance criteria:** Rider can arm online, cross S/F to start continuous timer, record laps without touching screen, review personal history separately from group results, and view private anonymous group results (badged `web_unverified`, `is_me` only) even after session completion while private session details stay expired; no map rendering while timing; `no-store` headers enforced.
- **Required tests:** Vitest component tests, Playwright accessibility checks, UI state tests (frozen/rejected/offline/cutoff/`point_to_point`/post-end results/hold-to-stop/outside-venue auto-stop states).
- **Security/privacy risks:** Driver distraction if interactive controls remain reachable at speed; displaying rejected attempts as qualified; exposing peer identities or group results to unauthorized viewers; caching private pages.

### M8-5 — End-to-End Verification, Security Review & Field Validation (**AUTOMATED VERIFICATION COMPLETE; PHYSICAL DEVICE FIELD TESTING & RE-AUDIT OPEN**)
- **Scope:** Real local Supabase/PostGIS full-stack integration suite (`npm run test:integration:local`), mocked Playwright closed-circuit race E2E & a11y suite (`npm run e2e:timing`), full regression across Phase 1–7 tests, PostGIS concurrency & 30-rider load benchmark, adversarial security/RLS/diff hardening, and real-device field test checklist (Android Chrome & iOS Safari).
- **Dependencies:** M8-4 complete.
- **Affected areas:** `src/features/timing/integration.local.test.ts`, `e2e-timing/`, verification report, documentation status updates.
- **Acceptance criteria:** All automated checks (`lint`, `typecheck`, Vitest, `db:test`, `test:integration:local`, concurrency scripts, Playwright E2E, production `build`) pass; real-device accuracy and Wake Lock behavior documented before public launch; unresolved pre-launch blockers (Q3 sparse-area privacy, Q7 edge/PostgREST rate limiting, production GPS request-body & Postgres `log_min_duration_statement` logging audit, physical device testing, Phase 12 moderation/disputes, native Capacitor attestation for Phase 11 official leaderboards) explicitly reported without false claims.
- **Required tests:** Complete automated test matrix + real local PostGIS integration + concurrency scripts + PostGIS load benchmark + documented real-device field run.
- **Security/privacy risks:** Public rollout before Q7 rate limiting or request-body/slow-query logging audit; treating `web_unverified` results as spoof-proof.
