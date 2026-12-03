-- Phase 5 / M2, patch 3: privacy-safe public route (ADR 0009 D5; owner decision Q2, 2 Dec 2026).
-- Forward-only. No public policy is added to routes: this definer function is the only public read path, with a fixed output.
--
-- get_public_session_route(session_id) returns a GeoJSON Feature { type, geometry, properties: { distance_m } }, or SQL NULL.
-- NULL is returned, with no distinction between the cases, when: the session does not exist, is not publicly visible
-- (status published, open or full, ends_at in the future, and a listable venue if it has one, exactly as in discovery),
-- is not a convoy, has no linked route, or too little line remains after clipping.
-- Derivation (Q2): remove everything within 8 km (Euclidean, buffer around the point, not distance along the line) of BOTH the
--   route's start and end points, so a route that loops back near its start is clipped there too. The remaining pieces' TOTAL
--   length, measured before coordinate rounding, must be at least 5 km, otherwise NULL (no geometry). Coordinates are then
--   rounded to 3 decimals. distance_m is computed from the returned geometry, never copied from routes.distance_m.
-- Never returned: start_point, end_point, waypoints, the stored geometry, the owner or any other column.
-- Margin: the buffer uses 32 segments per quarter circle (the polygon is at most about 3 m inside the true 8 km circle) and
--   rounding to 0.001 degree moves a vertex by at most about 80 m, so every returned point stays more than 7.9 km from both
--   endpoints, which exceeds the 0.05 degree grid-cell diagonal (about 7.86 km near the equator).
create function public.get_public_session_route(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_radius constant double precision := 8000;
  c_min_remaining constant double precision := 5000;
  g extensions.geometry; sp extensions.geography; ep extensions.geography;
  zone extensions.geometry; clipped extensions.geometry; rounded extensions.geometry;
begin
  if p_session_id is null then return null; end if;
  select r.geometry::extensions.geometry, r.start_point, r.end_point into g, sp, ep
    from public.sessions s
    join public.routes r on r.session_id = s.id
   where s.id = p_session_id
     and s.category = 'convoy'
     and s.status in ('published', 'open', 'full')
     and s.ends_at > now()
     and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category));
  if g is null then return null; end if;

  zone := extensions.st_union(extensions.st_buffer(sp, c_radius, 32)::extensions.geometry, extensions.st_buffer(ep, c_radius, 32)::extensions.geometry);
  clipped := extensions.st_linemerge(extensions.st_collectionextract(extensions.st_difference(g, zone), 2)); -- merge pieces the overlay split at input vertices, so a continuous remainder is one line
  if clipped is null or extensions.st_isempty(clipped) then return null; end if;
  if extensions.st_length(clipped::extensions.geography) < c_min_remaining then return null; end if; -- total of all pieces, before rounding

  rounded := extensions.st_collectionextract(extensions.st_snaptogrid(clipped, 0.001), 2);
  if rounded is null or extensions.st_isempty(rounded) then return null; end if;
  return jsonb_build_object(
    'type', 'Feature',
    'geometry', extensions.st_asgeojson(rounded, 3)::jsonb,
    'properties', jsonb_build_object('distance_m', round(extensions.st_length(rounded::extensions.geography))::integer));
end $$;

-- Explicit grants: Supabase default privileges would otherwise grant execute to every role.
revoke all on function public.get_public_session_route(uuid) from public;
grant execute on function public.get_public_session_route(uuid) to anon, authenticated;
