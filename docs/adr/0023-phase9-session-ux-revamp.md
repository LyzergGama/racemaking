# ADR 0023: Phase 9 — Session UX Revamp (Quick Join, Organizer Notifications, Acceptance, Smart Reminders, Dashboard, Session Chat & 9-Kind Visual Identity)

**Date:** 2027-01-02  
**Status:** Accepted (Phase 9)  
**Builds on:** ADR 0003 (Location Privacy, revised), ADR 0009 (Privacy Decisions), ADR 0018 (100 km Discovery), ADR 0022 (Live Session Tracking, Session System Revamp & Drive Telemetry)

---

## Context

Following PR #25 (Live Session Tracking, 9-kind Session System Revamp + Garage Integration, and Drive Telemetry), the end-to-end rider and organizer workflow still required excessive multi-screen navigation and lacked real-time feedback loops:
1. Tapping a map marker opened a generic category preview without session name, organizer name, available slots, or distinct visual identity for the 9 session kinds.
2. Organizers were not notified when riders requested to join, and could not Accept/Decline directly from notifications.
3. Accepted riders had no immediate acceptance confirmation or contextual departure reminder.
4. Session creation defaulted to Save Draft rather than Publish, and organizers could not close registration without cancelling or revoking active participants' private session access.
5. The organizer session detail page was a long unorganized vertical stack without an embedded Live Participant Map or real-time Session Chat.

## Decisions

### D1. Two-Tier Privacy-Preserving Map Discovery & Quick Join
- `public.sessions_nearby(...)` remains **100% unchanged** in signature, grants (`anon, authenticated`), and exact 11-key public GeoJSON allowlist (zero `title`, `organizer_id`, `active_count`, `seats_left`, or private coordinates for unauthenticated scraping).
- `public.get_sessions_map_meta(p_ids uuid[])` (`anon, authenticated`, capped at 500 IDs) returns only `{ id, session_kind, payment_status, registration_closed }` for listable public sessions — closed enums/booleans only, zero free text, zero PII, zero coordinates — allowing `/map` to render accurate 9-kind icons/colors, clusters, filters, and open/closed indicators.
- `public.get_session_quick_preview(p_session_id uuid)` (`authenticated` only, single-session lookup) returns safe Quick Join & public preview metadata for the tapped session: `title`, `session_kind`, `category`, `status`, `starts_at`, `ends_at`, `capacity`, `slots_available` (`GREATEST(0, capacity - active_count)`), `vehicle_kind`, `venue_id`, `venue_name`, `venue_province`, `accepts_requests`, `registration_closed`, `payment_status`, `organizer_name` (`COALESCE(alias, username)` — never `organizer_id` UUID), `organizer_verified`, `description`, `requirements`, `drag_config`, and `track_route_mode`.
- Precise meeting coordinates (`meeting_point`), `area_label`, `destination_label`, `touring_checkpoints`, private routes, check-in metadata, participant lists, and `session_live_locations` remain **strictly withheld** until the rider is an approved active participant of a non-expired session (`get_joined_session`).

### D2. Open / Close Registration Without Revoking Participant Access
- Add `public.sessions.registration_closed boolean not null default false` (no direct client UPDATE grant).
- Add `public.set_session_registration_open(p_session_id uuid, p_open boolean) returns public.session_status` (`SECURITY DEFINER`, organizer-only):
  - `published` + `p_open = true` → transitions `published -> open` and sets `registration_closed = false`.
  - `open | full` + `p_open = false` → sets `registration_closed = true` while preserving `status` (`open`/`full`) so already-approved participants keep access to private logistics, chat, check-in, and live tracking while new join requests are blocked server-side.
  - `open | full` + `p_open = true` → clears `registration_closed = false` (re-opening registration if not frozen by check-in and before `ends_at`).
- All join RPCs (`request_to_join`, `request_to_join_with_vehicle`) and discovery `accepts_requests` projections check `NOT s.registration_closed`.

### D3. Organizer & Rider Join Notifications + Realtime Delivery
- Extend `public.session_notification_kind` enum with `'join_request_received'`, `'join_request_approved'`, and `'join_request_rejected'`.
- Keep `public.session_notifications` locked with **zero direct client table privileges** and zero coordinate/distance columns (preserving ADR 0016 / `arrival_checkin.test.sql` invariants).
- `request_to_join_with_vehicle` (and `request_to_join`), `approve_join_request`, and `reject_join_request` emit corresponding notifications atomically inside the same DB transaction, storing requester/vehicle display metadata (no coordinates) and marking resolved organizer request notifications read.
- `public.list_my_notifications_v3()` enriches notifications with live `request_status` (joined from `session_join_requests`), live `session_status`, `session_kind`, `ends_at`, `accepts_requests`, and privacy-gated `session_title` (only for organizer or active non-expired participant) so stale notifications and duplicate Approve/Decline clicks are safely handled in both UI and DB.
- `public.mark_notification_read(p_notification_id uuid)` allows acknowledging individual notifications (e.g., when dismissing "YOU'RE ACCEPTED!").
- Publish `public.session_join_requests` and `public.session_participants` (`REPLICA IDENTITY FULL`) to `supabase_realtime` — both tables already enforce strict owner/organizer `SELECT` RLS and zero client write grants — enabling instant Realtime organizer alerts and instant rider "YOU'RE ACCEPTED!" celebrations without relaxing `session_notifications` grants.

### D4. Publish-by-Default Session Creation
- Creating a session defaults to **Publish** (`intent = "publish"`), while **Save Draft** (`intent = "draft"`) remains an explicit alternative.
- Server action `createSession` still inserts via the existing validated `INSERT` (`status = 'draft'`) so every database creation guard remains intact, optionally links a chosen saved route (required for `group_ride` / `touring`), transitions `draft -> published -> open`, and redirects straight to `/sessions/[id]` (the Organizer Session Management Dashboard).
- Publishing **never** auto-accepts join requests; all rider requests remain `pending` until explicitly accepted by the organizer.

### D5. Authorized Real-Time Session Chat
- Add `public.session_messages` (`id`, `session_id`, `sender_id`, `body` 1..500 chars, `created_at`) with strict RLS (`SELECT` only for authorized active session members via `public.is_authorized_live_session_member(session_id)`, plus organizer read access for their own sessions), zero direct client write grants, and `REPLICA IDENTITY FULL` on `supabase_realtime`.
- Writes go strictly through `public.send_session_message(p_session_id, p_body)` (authorized active member/organizer while `status IN ('open','full','in_progress') AND ends_at > now()`, max 500 trimmed chars).
- Reads go through `public.list_session_messages(p_session_id, p_limit)` and `public.list_my_session_chats()`, shared across `/sessions/[id]`, `/sessions/joined/[id]`, and `/chats`.

### D6. Smart Departure Reminders (Client-Local, Zero Spam, Auto-Stopping)
- When a rider clicks **Later** on "YOU'RE ACCEPTED!", a session-scoped reminder schedule is tracked with cooldown throttling (minimum 20 minutes between prompts, max 3 prompts per session) and contextual triggers (approaching within 2 hours of `starts_at` or live before `ends_at`).
- Reminders automatically stop and clear whenever the rider starts navigation, taps external directions, withdraws/leaves/is removed, or the session is cancelled/completed/expired.

### D7. Centralized 9-Kind Session Visual Identity
- One shared typed configuration (`src/features/sessions/visualIdentity.ts`) defines a distinct Lucide icon, high-contrast motorsport semantic hex/Tailwind token, and compact marker glyph for all 9 `SessionKind` values.
- Color strictly encodes **session type**; availability/status (`open`, `full`, `closed`, `frozen/check-in`) uses separate visual indicators (status pills, availability dots, lock badges).
- Applied identically across map markers, zoom clusters, Quick Join popups, session cards, session detail headers, type filters, and map legend.

## Consequences
- Zero breaking changes to legacy RPCs (`sessions_nearby`, `sessions_global_premium`, `list_my_notifications`, `list_my_notifications_v2`, `list_my_join_requests`, `transition_session`).
- All existing privacy, venue, geometry, capacity, and strict `ends_at` expiry guarantees remain enforced server-side.
- Requires applying forward-only migration `20270102000004_phase9_session_ux_revamp.sql` to local/hosted Supabase (cloud migration gated on explicit approval).
