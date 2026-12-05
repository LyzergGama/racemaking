# ADR 0010: Venue catalogue and administration (Phase 5 / M6-A)

Status: implemented in M6-A (migration `20261206000001_venue_catalogue.sql`). Builds on ADR 0004 (venue rules). Does not change ADR 0004, M1 or sessions.

## Context
M1 created `approved_venues` (a single `pending/verified/suspended` flag with evidence, used by sessions to gate COMPETE categories). Administrators had no UI, no audit trail, and no way to record candidate venues that are not yet verified. M6 splits the work: **M6-A** catalogue and administration, **M6-B** verified geographic boundaries and real track configurations, **M6-C** route-to-track validation and RACE SESSION enforcement.

## Decision
1. **A separate catalogue** (`venues`, `venue_links`, `venue_audit`) is added next to `approved_venues`. `approved_venues` and everything that reads it (session triggers, discovery, tests) are unchanged, so no working behaviour is redesigned. Nothing in the catalogue makes a venue usable by a session. M6-C is where the two are joined.
2. **Two independent fields.**
   - Lifecycle: `draft, under_review, approved, rejected, suspended, archived`.
   - Verification: `unverified, partially_verified, verified`.
   Every new venue, including every seed, starts `draft` + `unverified` (enforced by trigger for all writers).
3. **Lifecycle state machine** (`venue_transition_allowed`, mirrored in `src/features/venues/model.ts` and checked against the SQL by a unit test):

   | From | To |
   |---|---|
   | draft | under_review, archived |
   | under_review | approved, rejected, draft, archived |
   | approved | suspended, archived |
   | rejected | draft, archived |
   | suspended | under_review, archived (reinstatement needs a new review) |
   | archived | none (terminal, frozen) |

   Rejecting, suspending and archiving require a written reason.
4. **Linking the fields (the only coupling).** Any claim of verification needs at least one `verification_source` link on record. Approval requires `verified`; an approved venue cannot be downgraded without being suspended first. The last verification source cannot be removed while the venue claims verification.
5. **Authorization.** Administrators only (`profiles.role = 'admin'`). Tables have no client write grants; all writes go through `admin_*` security-definer RPCs with an empty `search_path` that re-check the role. Reads are admin-only RLS in M6-A (the catalogue is not public). A non-admin who opens `/admin/*` gets a 404. Becoming an administrator is still a database operation (`update public.profiles set role = 'admin' ...` as the service role); no UI grants it.
6. **Audit.** `venue_audit` is append-only (update/delete blocked for every role). A trigger records creates, field edits (changed fields with before/after), lifecycle changes, verification changes and link add/remove, with the actor (`auth.uid()`, null for seeds) and the reason. Audit rows reference no profile FK so they survive account deletion.
7. **Duplicates.** One live venue per normalised name (case and repeated spaces ignored; an archived venue frees its name). Slugs are unique and immutable (suffix `-2`, `-3` on collision). The same link (venue, kind, URL) cannot be added twice. Links must be `http(s)`.
8. **Reference coordinates only.** `reference_lat/lng` (both or neither, world range) are an informational point. They are not a boundary, not used for authorization, and there is no radius logic. PostGIS geometry is deliberately not added here.
9. **Unknown stays unknown.** Seeds contain only the 19 names the owner supplied. Type, country, province, city, address, coordinates, disciplines and sources are NULL/empty. Sentul Besar, Sentul Karting and Sentul Drag are three separate venues.
10. **Seed.** `public.seed_venue_candidates()` inserts with `ON CONFLICT DO NOTHING` (same slug or same live name is skipped, never overwritten, no audit row for a skipped venue). The migration calls it once; it is not executable by clients and can be re-run safely.

## Boundaries (not in M6-A)
- **M6-B:** verified geographic boundaries and actual track configurations. A venue will have many configurations: add a `track_configurations` table with `venue_id` referencing `venues(id)`. `venues` intentionally has no boundary, length or configuration columns.
- **M6-C:** route-to-track validation and RACE SESSION enforcement.
- **Mandatory future rule (recorded, not implemented):** no APPROVED venue with a matching APPROVED track configuration means no RACE SESSION can be created. Approximate-radius authorization is explicitly rejected.
- Until M6-C, session rules still come from ADR 0004 and `approved_venues`.

## Consequences
- Two venue tables exist until M6-C connects them. This is intentional and documented rather than a silent rewrite of M1.
- Catalogue listing filters in application code (up to 500 rows). Fine for a curated catalogue; revisit if it grows.
- `venue_links` are external URLs shown to administrators with `rel="noopener noreferrer nofollow"`.
