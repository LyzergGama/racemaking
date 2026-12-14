# ADR 0015: Join requests UI (Phase 6 M2)

Status: implemented on top of `main` at `da591ad` (Phase 6 M1 merged), not merged. Application code, translations and tests only. **No migration, grant, policy or RPC was added or changed.**
Labels: **Locked** (from the M2 brief and ADR 0014), **Assumed** (chosen here; needs owner sign-off), **Open**.

## Locked
- The UI calls only the M1 RPCs: `request_to_join(p_session_id)`, `withdraw_join_request(p_request_id)`, `leave_session(p_session_id)`, `approve_join_request(p_request_id)`, `reject_join_request(p_request_id)`, `remove_participant(p_participant_id)`, `list_my_join_requests()`, `get_joined_session(p_id)`, `get_joined_session_route(p_session_id)`, plus the existing `transition_session(p_id, p_to)`.
- Every write is a server action using the user's own session. No service-role key, no direct table write. The browser client performs two RLS-guarded reads only.
- Private data (precise meeting point, full route) is read only through `get_joined_session*`, which decide access from the live participant row on every call. The UI never decides it: a `null` answer renders no private field.
- No GPS tracking, timers, leaderboards, chat or notifications.

## Where things live
- `src/features/participation/`: `model.ts` (types, fail-closed parsers, rider-state derivation, seat maths), `errors.ts` (RPC message to i18n key), `actions.ts`, `queries.ts` (server), `useMyJoinRequests.ts` (browser reads), `JoinControls.tsx`, `JoinPanel.tsx`, `MyRequestsList.tsx`, `OrganizerPanel.tsx`.
- Rider: the discovery preview (`DiscoveryPanel`) gains `JoinPanel`; `/sessions/requests` lists the rider's own requests; `/sessions/joined/[id]` shows the participant projection.
- Organizer: `OrganizerPanel` on `/sessions/[id]` (capacity, taken, seats left, pending requests, active participants).
- Routes sit under `/sessions/...` on purpose: that prefix is already private in `proxy.ts`, so no proxy change was needed.

## Design decisions
- **Public preview shows capacity and open/full only.** `sessions_in_bounds` has no title, organizer or seat count and ADR 0009 forbids adding them, so riders see capacity and the `open` / `full` status. Seats taken are visible to the organizer only (A7 of ADR 0014).
- **Rider state is derived from the rider's own rows** (`list_my_join_requests`). An active membership wins, then a pending request; a rejection or removal is final and outranks older withdrawn/left rows (A3). A malformed row makes the whole result unusable (fail closed), because a dropped row could hide a rejection.
- **The Request button is offered only when the session is `open`** and the person has no live or final decision. The database re-checks everything and its refusals are mapped to translated messages, never shown raw.
- **Organizer detection in the preview** uses an RLS-scoped read of the caller's own session row; it only hides the button. The database refuses an organizer's own request regardless.
- **Applicant information** is the public profile only (`profiles_public`: username, alias, region, verification level). No email or private field is read.
- **Destructive or final steps confirm first:** withdraw, leave, reject, remove, open registration.

## Assumed (owner sign-off needed)
- **B1 "Open registration" control.** ADR 0014 A2 says requests are accepted only in `open` and that no UI exposes `published -> open`. Without it the feature cannot be used, so the organizer panel offers it for `published` sessions via the existing `transition_session`. `full` is never requested from the UI (system-only).
- **B2 No applicant vehicle/garage information.** There is no organizer read path to another user's garage, and none was added. Showing it needs a backend decision.
- **B3 The participant page is reached from the preview or the requests list**, not from the organizer's list. Participants see no one else (A7).

## Known limits
- The preview's rider state is loaded from the browser and is a snapshot. Actions reload it; another tab's change appears on the next load.
- Seats taken are not public, so a rider cannot see "3 seats left", only `open` or `full`.
- No notifications: a rider sees a decision only by opening the preview or `/sessions/requests`.

## Tests
`src/features/participation/{model,errors,actions,ui}.test.ts(x)` (Vitest). No SQL test was added because no SQL changed; the M1 pgTAP suites remain the database authority.
