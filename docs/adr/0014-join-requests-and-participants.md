# ADR 0014: Join requests, participants and participant access (Phase 6 M1)

Status: implemented on branch `feat/phase6-m1-join-requests-participants` (base `main` at `4719c28`), not merged. Database only; no application code changed.
Labels: **Locked** (owner decision for Phase 6 M1), **Assumed** (chosen here to proceed; needs owner sign-off), **Open**.

## Locked decisions
- `session_join_requests` and `session_participants` are separate tables.
- Request history is preserved: a resolved request is frozen for every writer and clients have no delete grant.
- A pending request grants no private access.
- Approval and capacity reservation are one atomic step, safe under concurrency.
- No approvals once a session is `in_progress` or terminal.
- A participant gains access to the one session they joined and the route linked to it, nothing else.
- Revoking a membership revokes private access.
- Out of scope and not built: GPS tracking, arrival verification, timers, leaderboards, chat, moderation, notifications.

## Design
- **Tables** (migration `20261212000001`): requests are `pending | approved | rejected | withdrawn | closed`; memberships are `active | removed | left`. Partial unique indexes allow one pending request and one active membership per person and session. A re-approved person gets a new membership row; old rows stay as history. Clients have SELECT only, on explicit columns, scoped by RLS: a person sees their own rows, an organizer sees the rows of their own sessions, participants do not see each other.
- **Integrity triggers apply to every writer, service role included:** the organizer cannot request or join their own session; a resolved request and an ended membership are immutable; a participant row needs an approved request for the same person and session; the participant insert takes the session row `FOR UPDATE`, requires status `open` or `full`, and re-checks capacity; capacity cannot be lowered below the active count; pending requests are closed when a session starts or ends (any writer of `sessions.status`, including `transition_session` and `expire_sessions`).
- **RPCs** (`20261212000002`), all `SECURITY DEFINER`, `search_path = ''`, revoked from `public` and `anon`: `request_to_join`, `withdraw_join_request`, `approve_join_request`, `reject_join_request`, `remove_participant`, `leave_session`, `list_my_join_requests`. Someone else's row and a missing row raise the same `P0002`; a session that is not publicly visible looks like a missing one.
- **Concurrency:** lock order is session row, then request row, then participant row (the order the route link functions use). Approval, removal and leaving take the session row `FOR UPDATE`; requesting and withdrawing take it `FOR SHARE`. Capacity is counted from live rows under that lock, then the request, the participant and the `open`/`full` flip happen in the same transaction.
- **Private access** (`20261212000003`): `get_joined_session(id)` returns the precise meeting point and a fixed participant projection; `get_joined_session_route(session_id)` returns the full route linked to that session. Both read the live membership row on every call and return `NULL` for everyone else. No policy or grant was added to `sessions` or `routes`; `get_my_session`, `get_route` and the organizer's own access are unchanged.

## Assumed (owner sign-off needed)
- **A1 Capacity counts participants only.** The organizer does not take a seat. One function (`session_participants_guard`, plus the counts in the RPCs) would change if the organizer should count.
- **A2 `open` accepts requests; `published` does not.** The organizer opens registration with the existing `transition_session(published -> open)`; no UI exposes it yet (`canPublish` already notes that `open` belongs to Phase 6). Requests to `full` sessions are refused; there is no waitlist.
- **A3 Rejection and removal are final for that session.** A rejected person or a removed participant cannot ask again. Withdrawing or leaving does not block a new request.
- **A4 Private access only while the session is `open`, `full` or `in_progress`.** After completion, cancellation or expiry the precise point and the route are no longer served, even though the membership row stays `active` as history.
  - **Amended by remediation E (migration `20261224000001`, owner decision).** Access also ends exactly at `sessions.ends_at`: both functions add `and s.ends_at > now()`, so at `now() >= ends_at` they return `NULL` even for `in_progress`, with no grace period and without waiting for the status to change. This is private-access expiry only; session-status expiration (`expire_sessions`) and its scheduling are unchanged. See `docs/gap-db-expiry-access.md`.
- **A5 Per-person cap of 20 pending requests.**
- **A6 No free-text join message.** Avoids adding unmoderated text before Phase 8.
- **A7 Participants do not see each other.** Only the organizer lists a session's participants.
  - **Cross-reference (ADR 0019, planned Phase 8 — A7 preserved):** Participant anonymity is preserved without exception across join requests, participant lists, arrivals, `get_joined_session`, and Phase 8 shared results. `get_session_race_results` shows ranked anonymous competitors (`rank`, `is_me` only — zero usernames, aliases, names, UUIDs, avatars, or verification levels) for riders who arm timing and record at least one valid lap, visible only to the organizer and `active` or voluntarily `left` participants (never `removed` participants).
- **A8 Removal and leaving are refused after a session ended** (history is not edited); they are allowed while it is `in_progress`.

## Known limits
- If a venue loses approval while a session is `full`, removing a participant still succeeds but the session stays `full` (reopening re-runs the M1/M6-C venue checks, and a revocation must not fail on them). Approval counts seats from rows, so a `full` session with a free seat still admits and heals to `open`; new requests wait until it is `open`.
- Deleting a profile frees its seats but does not flip a `full` session back to `open` (approval heals it, as above).
- The rate limiter is still a no-op (ADR 0009 D8); the pending-request cap is a database control only.
- Join requests are not public, but whether a person has requested a session is visible to that session's organizer, by design.

## Tests
`supabase/tests/join_schema_rls.test.sql` (51), `join_lifecycle.test.sql` (103), `join_private_access.test.sql` (108), plus `supabase/tests/concurrency/join_capacity_race.sh` (13 checks over real concurrent connections; pgTAP cannot do this because it runs in one transaction). See the milestone report for what was executed and where.
