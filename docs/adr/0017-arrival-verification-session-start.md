# ADR 0017: Arrival verification and session start control (Phase 6 M4)

Status: implemented on branch `feat/phase6-m4-arrival-verification` (base `main` at `defcf13`), not committed or merged.
Labels: **Locked** (owner brief and the 11 approved decisions, plus approvals A-D), **Assumed** (engineering choices made here), **Open**.
Builds on ADR 0014 (join model), ADR 0015 (participation screens), ADR 0016 (countdown and directions).

## Locked
- The organizer starts a session by an explicit action. A countdown or a passed deadline never starts, removes or expires anything.
- Check-in is a participant action. GPS is read once, in the foreground, only when the participant presses the button. No watching, no background use, no live map.
- The organizer opens check-in, at most 2 hours before the scheduled start. Radius 50-500 m (default 100 m), fixed when check-in opens.
- No new join requests or approvals once check-in opens (approved A, D).
- The arrival deadline starts at the scheduled start. One shared +5 minute extension for everyone not yet verified, at most 6.
- An absent participant can be removed during check-in only after the deadline. Removal stays final. Verified participants and removal at other times behave as before.
- A session without a precise meeting point supports manual verification only. Approved-venue coordinates are never a substitute.
- GPS readings with accuracy worse than 100 m are refused.
- Manual verification is the organizer confirming in person, recorded in an audit trail.
- Only the result and audit metadata are stored: no coordinates and no distance. In-app notifications only. A session with no participants may start.
- Approved A: if check-in opens after the start time, the deadline is the later of the start time and the opening time plus 5 minutes. B: an extension moves the deadline to the later of the current deadline and now, plus 5 minutes. C: check-in, verification, extension and start are refused from `ends_at`. D: join requests are refused too, not only approvals.
- E (participant RPCs serving private data after `ends_at`) is tracked as separate pre-production remediation and not changed here.

## Design
Three forward-only migrations (`20261215000001-3`). No existing function, trigger, grant or row is changed.
1. **Tables** `session_checkins`, `session_arrivals`, `session_checkin_audit` (append-only), `session_notifications`. RLS on, **no client grant**. The audit table has no foreign key on people, so account deletion cannot rewrite history.
2. **RPCs** (SECURITY DEFINER, `search_path = ''`, `auth.uid()` checked inside): `open_check_in`, `check_in_gps`, `verify_arrival_manual`, `extend_arrival_deadline`, `get_my_check_in`, `get_session_arrivals`, `list_my_notifications`, `mark_notifications_read`. Someone else's row and a missing row are the same `P0002`. The database clock is the only clock for deadlines.
3. **Triggers** apply to every writer, including direct `transition_session` calls and privileged updates: `sessions_zz_start_gate` (every active participant verified; refused from `ends_at`), roster freeze on requests and participants, the removal gate, and a removal notification. The `zz` names make existing guards run first.

**Locking.** Session row first, then participant row, in every RPC, consistent with M1. `extend_arrival_deadline` takes the extension count the organizer saw, so a double tap or a second tab cannot spend two extensions.

**GPS.** The server compares the reading with the meeting point (`st_dwithin` on geography), returns `verified`, `outside_radius` or `poor_accuracy`, and discards the numbers. NaN, infinite and out-of-range values are refused. Only the rounded accuracy of a successful reading is stored.

## Application
`src/features/arrival/`: one-shot location reader, server actions, rider check-in panel, organizer arrival board with the Start control, notifications page, and a refresh on focus and every 20 s that never touches location. Indonesian copy under `arrival`. The M3 directions privacy sentence is reworded, because the app now reads location, but only on the check-in button. M3's directions component still never touches geolocation.

## Security model and limits
- GPS is client-reported and can be spoofed. It helps the organizer; it is not proof of presence. Manual verification and the organizer's judgment remain the real control.
- Revocation is immediate on the server. A page already open keeps what it showed until the next refresh, and data already on a device cannot be recalled.
- Notifications carry a category, a time and a kind: no title, point or route.
- Browser geolocation needs HTTPS (localhost excepted). Over plain HTTP the rider is told to see the organizer.
- Leaving after check-in opens is effectively final, because requests are closed. The screen says so.
- Public discovery can still list the session as open during check-in. A request is refused with a clear message.
- Join requests still pending when check-in opens stay pending until start, when the existing trigger closes them.
- Sentul Karting Circuit authorization and all existing data are untouched. Migrations are additive and are applied with `migration up`, never `db:reset`.

## Existing tests changed
`join_private_access.test.sql` and `join_capacity_race.sh` start sessions that have participants. They now first record arrivals, because starting with an unverified participant is exactly what this ADR forbids. No assertion was removed or weakened.

## Tests
pgTAP `arrival_checkin.test.sql` (authorization attacks, GPS limits, gates, notifications, audit immutability, late opening, `ends_at`). `concurrency/arrival_race.sh` (start vs verification and removal, parallel extension, check-in vs removal, double start). Vitest for the location reader, actions, error mapping and components.

## Open
- Notification delivery beyond in-app (push, email) is out of scope.
- Undoing a manual verification is not supported.
- Remediation E.
