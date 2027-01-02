# ADR 0022: Live Session Tracking, Session System Revamp + Garage Integration & Drive Telemetry

**Status:** Accepted  
**Date:** 2027-01-02  
**Amends:** [ADR 0003](0003-location-privacy.md), [ADR 0006](0006-vehicle-garage.md), [ADR 0009](0009-session-privacy-and-discovery.md), [ADR 0014](0014-join-requests-and-participants.md), [ADR 0020](0020-in-app-gps-navigation.md)

## Context

RaceMAKING requires three coordinated capabilities while preserving all existing Phase 1–8 data, venue/geometry validation, RLS guarantees, and Phase 8 RACE lap timing isolation:

1. **Live Session Tracking & Route Monitoring**: authorized real-time participant location sharing during active sessions with vehicle badges on the navigation map, smooth visual interpolation, and organizer off-route / lag notifications.
2. **Session System Revamp + Garage Integration**: expanded RIDE and RACE taxonomy, mandatory Garage vehicle selection when requesting to join (with immutable historical snapshots), default vehicle support, and an active-session participant roster.
3. **Drive Telemetry**: explicit user-started and user-finished navigation drive telemetry (distance, speed, 0–100 km/h, 100m/200m/400m/1000m splits, estimated left/right lean angle) and owner-private Drive History, strictly isolated from Phase 8 RACE lap timing.

## Decisions

### 1. Session System Revamp & Backward-Compatible Legacy Migration (`20270102000001`)
- Introduce `public.session_kind` enum (`meet_up`, `group_ride`, `community_event`, `touring`, `premium_event`, `track_day_solo`, `track_day_multiplayer`, `drag_race_solo`, `drag_race_multiplayer`) alongside preserved `public.session_category`.
- Backfill all existing sessions deterministically (`meet_up -> meet_up`, `convoy -> group_ride`, `community_event -> community_event`, `track_day|track_session -> track_day_multiplayer`, `drag_event -> drag_race_multiplayer`). Legacy inserts supplying only `category` auto-derive `session_kind`; new inserts supplying `session_kind` auto-derive and validate `category`.
- Product rules enforced at DB + UI layers:
  - `meet_up`: route prohibited/not required.
  - `group_ride`: linked route required before publish.
  - `community_event`: route optional.
  - `touring`: linked route required before publish + `touring_checkpoints` JSONB array (1–20 ordered stops within Indonesia bbox; kept private to organizer and active participants).
  - `premium_event`: route optional; `payment_status` forced to `'coming_soon'` (payments disabled until implemented); globally discoverable beyond the 100 km nearby radius via `public.sessions_global_premium(...)` (public-safe projection using `public_location` only, zero private coordinates or free text).
  - `track_day_solo` / `track_day_multiplayer`: approved closed-course venue + verified track configuration (unchanged M6-C validation); supports `track_route_mode` (`'preset_circuit'` or `'custom_venue_route'` referencing an owner route strictly validated via `ST_CoveredBy(route.geometry, venue_boundaries.boundary)`). SOLO permits `capacity` from `1..500`.
  - `drag_race_solo` / `drag_race_multiplayer`: approved closed-course drag venue + verified drag track configuration + validated `drag_config` JSONB (`distance_m` in `{201, 402, 500, 800, 1000}`, `timing_mode` in `{'standing_start', 'rolling_start'}`). SOLO permits `capacity` from `1..500`.

### 2. Garage Default Vehicle & Participation Vehicle Snapshots (`20270102000001`)
- Add `vehicles.is_default boolean not null default false` with partial unique index `vehicles_one_default_per_owner` and atomic `public.set_default_vehicle(p_vehicle_id uuid)` RPC.
- Add `vehicle_id` (`ON DELETE SET NULL`) and `vehicle_snapshot jsonb` to `session_join_requests` and `session_participants`.
- Add `public.request_to_join_with_vehicle(p_session_id uuid, p_vehicle_id uuid default null)` which requires an owned Garage vehicle (defaulting to `is_default` or newest vehicle; failing closed when Garage is empty), enforces session `vehicle_kind` compatibility, and snapshots vehicle identity + `cover_photo_path` server-side.
- `approve_join_request` copies `vehicle_id` and `vehicle_snapshot` onto `session_participants`.
- `update_my_participant_vehicle(p_session_id uuid, p_vehicle_id uuid)` allows ONLY the participant themselves (`user_id = auth.uid()`) to switch their own active-session vehicle; organizers and other participants cannot modify another user's vehicle.
- Deleting or editing a Garage vehicle later preserves historical `vehicle_snapshot` on past sessions.

### 3. Live Session Tracking, Realtime & Route Monitoring (`20270102000002`)
- Single-row ephemeral table `public.session_live_locations` (`PRIMARY KEY (session_id, user_id)`): zero historical live-location storage.
- Direct client table writes are revoked; all writes go through `upsert_live_location(...)` and `stop_live_location(...)` (`SECURITY DEFINER`, `search_path = ''`), which enforce `is_authorized_live_session_member(session_id, auth.uid())`, coordinate/accuracy/freshness validation, rate-limit throttling, and server-side PostGIS `ST_Distance` / `ST_LineLocatePoint` route-progress computation when a linked route exists.
- `SELECT` RLS policy enforces `is_authorized_live_session_member(session_id, auth.uid())` (`open|full|in_progress` AND `ends_at > now()`); table is added to `supabase_realtime` with `REPLICA IDENTITY FULL` so Supabase Realtime scopes subscriptions strictly by RLS and broadcasts immediate `DELETE` events on stop/leave/remove/end.
- Triggers immediately delete live location rows when a participant transitions out of `active` (`left`/`removed`) or when a session reaches a terminal state (`completed`/`cancelled`/`expired`).
- Authorized active-session roster is served by `public.get_session_roster(p_session_id uuid)` (keeping raw `session_participants` direct table RLS unchanged so non-member isolation remains intact).
- Organizer route monitoring alerts (`participant_off_route`, `participant_behind`) are recorded via `report_session_route_alert(...)` with server-side per-`(session_id, participant_user_id, alert_kind)` cooldowns (`session_route_alerts` + advisory lock) and delivered into `session_notifications` without storing raw coordinates.
- Client rendering reuses `GpsMarkerInterpolator` / `GpsMarkerAnimator` (`src/features/navigation/markerInterpolation.ts`) strictly for visual marker motion; interpolated positions are never fed into routing, monitoring, arrival verification, or DB writes.

### 4. Drive Telemetry — Strictly Separate from RACE Timing (`20270102000003`)
- Dedicated owner-private table `public.drive_recordings` and `SECURITY DEFINER` RPCs (`save_drive_recording`, `list_my_drives`, `get_my_drive`, `delete_my_drive`).
- Zero shared tables, queues, or RPCs with Phase 8 `race_*` timing.
- Recording starts only when a user explicitly starts a drive and finishes only when the user clicks Finish (shown instead of Stop when approaching destination; never auto-finished).
- Consumes only real validated GPS samples and optional DeviceMotion/DeviceOrientation IMU samples (honest permission handling and foreground-only disclosure).
- Computes distance, average speed, top speed, fastest 0–100 km/h, fastest 100m/200m/400m/1000m splits, and clearly labeled estimated left/right lean angles, rejecting unreliable/gapped/low-accuracy windows and never fabricating missing values.
- Performance metrics carry an explicit controlled-environment / closed-course safety disclaimer.

## Security & Operational Notes
- All new tables enable RLS, revoke direct privileges from `public, anon`, and enforce authorization server-side.
- All new `SECURITY DEFINER` functions set `search_path = ''`, explicitly revoke from `public, anon`, check `auth.uid()`, and return identical `P0002`/`NULL` for missing vs. unauthorized targets.
- Migrations must be reviewed and approved before applying to any production/cloud Supabase instance.
