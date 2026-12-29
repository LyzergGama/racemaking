# ADR 0013: Venue and track geometry on session screens and the map (Phase 5 / M6-D)

Status: implemented in M6-D (migration `20261210000001_session_venue_geometry.sql`). Builds on ADR 0010, 0011 and 0012.

## Context
M6-C made competitive sessions depend on approved geometry, but the boundary and track layout tables are administrator-only (RLS), so nobody who actually uses a session could see what it is tied to. M6-D integrates the venue and track selection and shows the stored geometry, without opening those tables.

## Decisions
1. **Selection.** COMPETE keeps the M6-C picker unchanged (`list_session_track_options`; the form sends the venue and a track that belongs to it; PostgreSQL still decides eligibility on create, publish, open and start). RIDE gains an optional venue select (verified `approved_venues`, only the columns clients can already read). A RIDE venue never needs a track configuration or any competitive authorization; choosing one removes the private pin and residential claim and the database uses the venue's public point. Without a venue the pin flow is exactly as before.
2. **One narrow read.** `get_session_venue_geometry(session_id)` is a stable SECURITY DEFINER function with an empty search_path. It returns `{venue:{name,province}, boundary, track}` and nothing else. Boundary: only when the linked catalogue venue and its boundary are approved and verified and valid. Track layout and gates: only for a COMPETE session whose configuration passes `track_session_problem` at the moment of the call. Evidence, links, notes, audit rows, creator ids, operator data, non-approved geometry and the session's meeting point are never returned.
3. **Who can ask.** The organizer (any status of their own session), or anyone, including anon, for a session public discovery lists (published, open or full, and the three-argument `session_venue_listable`). Everyone else gets `null`, never an error that reveals existence. A suspension or a boundary/track change removes the geometry on the next call. RIDE sessions on a private pin have no venue and return `null`.
4. **Display.** The owner detail page shows `VenueGeometry` (map with the schematic fallback). The discovery map draws the selected venue session's boundary and layout through the same `drawPreviewLayers` the admin map uses, and the sheet preview shows the schematic. The client parses the payload strictly (`parseSessionGeometry`): anything malformed is dropped, a bad gate hides the layout, and nothing is repaired or approximated. The view is informational; it authorizes nothing and implies no public-road racing.

## Not changed
No RLS, grant, RPC authorization, trigger or validation of M6-A to M6-C is altered. No geometry is created, inferred or authorized. No live participant location exists.

## Known limits
- The discovery map redraws on selection only; it does not change the viewport.
- There is no public session detail page yet, so public viewers see the geometry in the discovery sheet and map, and organizers on their detail page.
- RIDE venue options list every verified `approved_venues` row; a dedicated RIDE venue flag does not exist.
- The new SQL test has not been executed against a database in the authoring environment; run `npm run db:test`.

Cross-reference: [ADR 0019](0019-race-timing-architecture.md) (planned Phase 8 M8-1) specifies snapshotting approved venue/track geometry on session start (`in_progress`) and extending `get_session_venue_geometry` so active participants retain read access to the immutable snapshot while `in_progress` and before `ends_at`.
