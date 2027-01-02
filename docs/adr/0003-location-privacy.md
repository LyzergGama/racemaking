# ADR 0003: Location privacy

Public discovery shows coarse or venue-level positions only. Precise meeting points and full routes are readable by the organizer and approved participants through RLS. Coarsening snaps to a grid in the database. Organizers confirm the place is not a private home.

## Deliberate Revision (2027-01-02): Authorized Opt-In Live Session Sharing & Owner-Private Drive Telemetry

The original blanket "No live tracking" rule is amended with two strictly bounded, foreground-only capabilities (specified in full in [ADR 0022](0022-live-session-revamp-drive-telemetry.md)):

1. **Authorized Opt-In Live Session Sharing (`public.session_live_locations`)**
   - Strictly **opt-in** per active session (`is_sharing` defaults to `false`). Participants and organizers may disable sharing at any time, which deletes their live row immediately.
   - Strictly **authorized and time-bounded**: readable via RLS and Supabase Realtime ONLY by the session organizer and currently `active` participants of that exact session while `status in ('open', 'full', 'in_progress')` AND `now() < ends_at`.
   - **Zero public exposure**: public discovery RPCs (`sessions_nearby`, `sessions_in_bounds`, `sessions_global_premium`) never expose live participant coordinates, roster members, or sharing status.
   - **Zero live-location history**: only one ephemeral current-location row per `(session_id, user_id)` exists (`UPSERT` in place). Leaving (`left`), removal (`removed`), or session end (`completed`, `cancelled`, `expired`) immediately deletes live rows via database triggers.
   - **Foreground-only**: sharing pauses when the browser tab is hidden; background tracking is never claimed.

2. **Owner-Private Drive Telemetry (`public.drive_recordings`)**
   - Strictly **user-initiated** (explicit Start Drive and explicit user-triggered Finish — never automatic).
   - Strictly **owner-only** RLS (`user_id = auth.uid()`); no public or cross-user read path exists.
   - Strictly **separate** from Phase 8 closed-circuit RACE lap timing (`race_runs`, `race_laps`, `race_session_configs`).
   - Interpolated visual map coordinates are never persisted or used as telemetry/routing/arrival input.

Cross-references: [ADR 0017](0017-arrival-verification-session-start.md) (one-shot foreground arrival check-in; coordinates discarded), [ADR 0018](0018-nearby-discovery.md) (one-shot foreground 100 km nearby discovery; coordinates in memory only), [ADR 0019](0019-race-timing-architecture.md) (Phase 8 foreground-only, rider-armed closed-circuit lap timing at approved venues; raw coordinates discarded immediately after server validation; no background tracking), [ADR 0020](0020-in-app-gps-navigation.md) (standalone foreground-only in-app GPS navigation at `/navigate`), and [ADR 0022](0022-live-session-revamp-drive-telemetry.md) (Live Session Tracking, Session System Revamp + Garage Integration, and Drive Telemetry).
