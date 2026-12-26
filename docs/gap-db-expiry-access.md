# Database access to private session data and `ends_at` (remediation E)

**Status: closed for participants by migration `20261224000001_participant_private_access_strict_expiry.sql`** (branch `fix/m4-strict-participant-expiry`). Found in Phase 6 M3, tracked through M4 as pre-production remediation "E", decided by the owner, fixed here.

**Owner decision (locked):** a participant's access to the precise meeting point and the full route ends exactly at `sessions.ends_at`. At `now() >= ends_at` access is denied, including for `in_progress` sessions. No grace period.

## Two different things, kept apart
| | Private-access expiry (this document) | Session-status expiration and scheduling |
|---|---|---|
| What it controls | whether `get_joined_session` / `get_joined_session_route` answer | whether `sessions.status` becomes `expired` |
| Decided by | the clock, on every call: `s.ends_at > now()` | `expire_sessions(p_limit)` when someone runs it |
| Needs a job | no | yes, and none exists (Phase 9 plans one) |
| Changed by remediation E | **yes** | **no**: `expire_sessions` is untouched, nothing is scheduled |
| `in_progress` after `ends_at` | denied at once | still `in_progress` until `ends_at` is more than 24 h past and the function is run |

Access therefore ends at `ends_at` whether or not the status has changed or `expire_sessions` has ever run. The status keeps its own rules (capacity, discovery, request closing, the 24 h `in_progress` window); this change neither shortens nor depends on them.

## What was wrong
`get_joined_session(p_id)` and `get_joined_session_route(p_session_id)` (migration `20261212000003`) returned the precise point and the route to an active participant while `s.status in ('open', 'full', 'in_progress')` and never read `ends_at`. Status moves to `expired` only through `expire_sessions`, which is granted to `service_role` only and is not scheduled; for `in_progress` it waits until `ends_at` is more than 24 hours past. So after the event a participant calling the RPC directly with their own token kept receiving the data for as long as the job had not run, and for at least 24 hours for `in_progress`. This contradicted ADR 0014 A4.

## What changed
- New forward-only migration replaces the two functions with `create or replace` and adds `and s.ends_at > now()` to each access predicate. The original migration is not edited.
- JSON projections, joins, authorization checks, `SECURITY DEFINER`, empty `search_path`, `row_security = off`, owner `postgres` and grants (`EXECUTE` revoked from `public` and `anon`, granted to `authenticated`) are unchanged; owner, ACL, signature and configuration were compared before and after on a database built from the previous migrations and are identical.
- `now()` is the transaction start time. `ends_at > now()` is true strictly before `ends_at` and false at `ends_at` and after. `NULL` remains the only answer for "no access", so there is no existence oracle.
- Not touched: `get_my_session` and `get_route` (organizer), `expire_sessions`, any scheduler, any application code.

## Resulting behaviour
| Session state | Participant, before `ends_at` | Participant, at or after `ends_at` |
|---|---|---|
| `open`, `full`, `in_progress` | access | **denied**, whether or not the status has changed |
| `expired`, `completed`, `cancelled`, other | denied | denied |
| Organizer (`get_my_session`, `get_route`) | unchanged | unchanged (the organizer owns that data) |

The participant page receives `null` and shows its existing "no access" panel with the person's own request state. The application's own hiding at `ends_at` (ADR 0016) stays as a second layer and as a way to drop data from a tab that is already open.

## Tests
`supabase/tests/join_private_access.test.sql` (plan 108, 39 new): for `open`, `full` and `in_progress` and for both functions, access 1 hour before `ends_at` and 1 microsecond before it; denial exactly at `ends_at`, 1 microsecond after, and 1 hour after (no `in_progress` grace); statuses and memberships unchanged afterwards (the denial is the clock alone); organizer access unchanged; access returns when `ends_at` is moved back into the future; `SECURITY DEFINER`, `search_path` and `row_security` settings and ownership are asserted. Run against the previous functions, the 18 time-based denials fail; with `>=` instead of `>` 6 fail; with a one-minute grace 12 fail.

## Remaining limits
- The database decides with its own `now()`; the application hides with the Next.js server clock (ADR 0016, C2). A skew between them moves only the application's hiding point.
- Nothing revokes data a client already holds: a page or tab that fetched the point before `ends_at` still has it in memory.
- Scheduling `expire_sessions` stays a Phase 9 item. It is no longer needed to end private access, but statuses stay stale (`open`/`full`/`in_progress` after the event) until it runs.
