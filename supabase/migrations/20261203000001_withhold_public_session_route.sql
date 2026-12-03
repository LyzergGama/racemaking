-- Phase 5 / M2: withhold public route geometry at launch (ADR 0009, Q2 amendment, owner decision 3 Dec 2026).
-- Forward-only. The function from 20261202000005 is NOT dropped and no earlier migration is rewritten: its logic stays in the
-- repository, but nobody can execute it. Execute is revoked from PUBLIC, anon, authenticated and service_role, and is granted to
-- no one. (The owner role keeps the implicit owner right; it is not reachable by clients.)
-- Reason: the Q2 clip (8 km Euclidean) leaves a boundary exactly 8 km from the start. On a straight first segment the start can
-- be recovered to within about 32 m by extending the first public segment back 8 km (measured on a PostgreSQL 16 stand-in,
-- one case; not a population estimate). Re-enabling public route geometry needs a new owner decision and a changed derivation.
-- PUBLIC is named explicitly because default privileges can grant EXECUTE to anon, authenticated and service_role separately.
-- Not affected: sessions_in_bounds (never reads routes), owner access to routes (RLS, get_route), link_route_to_session, unlink_route.
revoke all on function public.get_public_session_route(uuid) from public, anon, authenticated, service_role;
comment on function public.get_public_session_route(uuid) is 'WITHHELD at launch (ADR 0009 Q2 amendment, 3 Dec 2026): EXECUTE is granted to no role. Do not re-grant without an owner decision on the route-start exposure.';
