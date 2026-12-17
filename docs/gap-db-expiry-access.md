# Known gap: database access to private session data is not limited by `ends_at`

Found while implementing Phase 6 M3 (branch `feat/phase6-m3-countdown-directions`, base `2cc0792`). Recorded here, not fixed: M3 allows no migration. Needs an owner decision before any change. **Update (Phase 6 M4):** tracked as pre-production remediation "E" in the roadmap. M4 adds an `ends_at` bound to its own new RPCs and to the start gate, but deliberately leaves `get_joined_session` and `get_joined_session_route` unchanged.

## What the database does today
- `get_joined_session(p_id)` and `get_joined_session_route(p_session_id)` (migration `20261212000003`) return the precise meeting point and the full route to an **active participant** while `s.status in ('open', 'full', 'in_progress')`. They never look at `ends_at`.
- Status moves to `expired` only through `expire_sessions(p_limit)` (migration `20261202000006`), and that function is granted to `service_role` only. Its own header says: "Scheduling is Phase 9; until then an operator can run this by hand". The repository schedules nothing (no `pg_cron` job, no edge function, no config).
- `expire_sessions` expires `open` and `full` sessions once `ends_at < now()`, but an `in_progress` session only once `ends_at` is **more than 24 hours** in the past.
- `get_my_session` (organizer) has no status or time gate by design; it is the organizer's own data and is not part of this gap.

## What that means
| Session state | After `ends_at`, an active participant calling the RPC directly |
|---|---|
| `open` / `full`, `expire_sessions` not yet run | still receives the precise point and the route, for as long as the job has not run (today: until an operator runs it) |
| `in_progress` | still receives them for at least 24 hours after `ends_at`, even if the job runs on time |
| `expired`, `completed`, `cancelled` | no access (status gate works) |

This contradicts the intent recorded in ADR 0014 A4 ("after completion, cancellation or expiry the precise point and the route are no longer served"): the intent holds only once the status has changed, and the status change is not automatic.

## What M3 does about it, and what it does not
- The application hides directions, the route and (on the participant page) the precise point from `ends_at`, using the server clock, and does not fetch them after that moment. See ADR 0016.
- This is a presentation rule. It does not stop a participant who calls the RPC themselves with their own session token, and it does not clear data a page already holds.
- Exposure is limited to people who were already approved participants of that very session and who could see the data during the event. The risk is retention and re-use after the event (for example a private meeting point at someone's home), not access by outsiders. Pending, rejected, removed and left people never had access.

## Options (none applied)
1. **Time-bound the two participant RPCs.** Add `and s.ends_at > now()` to both. Smallest change, closes every row above for participants. Decide whether `in_progress` keeps its 24 h grace for *viewing* (it exists so that an overrunning event stays usable); if so the predicate would be `s.status <> 'in_progress' and s.ends_at > now()` or `s.ends_at > now() - interval '24 hours'` for `in_progress`. Needs `join_private_access.test.sql` cases for the boundary.
2. **Schedule `expire_sessions`** (Phase 9 already plans it). Closes the `open`/`full` rows within one interval; does nothing for the `in_progress` grace.
3. Both. The RPC bound is exact; the schedule keeps statuses honest for everything else (capacity slots, discovery, request closing).

Not recommended: changing `get_my_session`. The organizer owns that data and needs it to edit and to review a finished session.

## Related, smaller notes
- `serverNowMs` in the app is the Next.js server clock; the database decides with its own `now()`. A skew between them moves the app's hiding point by that amount (see ADR 0016, C2).
- Closing the gap in SQL should reuse the same boundary the app uses: hidden at `now >= ends_at`, visible at `now < ends_at`.
