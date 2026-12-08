# ADR 0011: Venue boundaries and track configurations (M6-B)

Status: implemented on `feat/phase5-m6b-boundaries-track-configurations`, not merged.

## Decision
- A **venue boundary** (land the venue occupies) and a **track configuration** (one drivable layout) are separate tables. A boundary is never a layout.
- Both reuse the M6-A lifecycle (`venue_lifecycle`, `venue_transition_allowed`) and the independent verification level. Each has its own status, evidence links, and append-only audit (`venue_geometry_audit`).
- One boundary per venue (`MultiPolygon`, SRID 4326). Many configurations per venue (`LineString` layout, 2-point start/finish gate, optional finish gate, `closed_circuit | point_to_point`, `clockwise | counterclockwise | forward`). Configurations are bound to their venue by FK and cannot be re-parented.
- Validation happens in PostGIS and cannot be bypassed: CHECK constraints plus RPC pre-checks that return a specific reason. Invalid polygons are rejected, never auto-repaired. Declared direction must agree with point order for simple closed layouts; gates must cross the layout exactly once and be 2–100 m; a point-to-point finish must follow the start.
- Review needs a verification-source link and complete geometry. Approval additionally needs VERIFIED status, an APPROVED venue, and (for tracks) an APPROVED + VERIFIED boundary that covers the layout and gates. The database exposes the remaining blockers via `admin_get_venue_geometry`; the UI disables Approve while any remain.
- Geometry is editable only in DRAFT/REJECTED; a geometry change resets verification. A boundary cannot leave APPROVED while the venue has APPROVED configurations.
- All access is admin-only (RLS select + `SECURITY DEFINER` RPCs that re-check `is_admin()`); no client write grants, no service-role key.

## Not in scope (M6-C)
Route-to-track matching, session integration, race authorization. Approval is checked when it happens; a later venue suspension is not cascaded (M6-C must re-check venue, boundary and configuration together).

## Data
Nothing is seeded. No boundary or layout exists for any of the 19 candidate venues until an administrator enters real, evidenced geometry (e.g. Sentul Kecil, which is not among the 19 seeds and must be created in the UI first).
