-- Phase 6 / M1, patch 3: approved-participant access to the precise meeting point and the full route of ONE session. Forward-only.
-- No policy or column grant is added to sessions or routes (ADR 0009 D3: all non-owner reads go through definer functions with fixed projections).
-- Access is decided from the LIVE participant row on every call, so revoking a membership (removal, leaving) ends access in the same transaction.
--   * pending, rejected, withdrawn, closed requests: no access (no participant row)
--   * removed or left participants: no access
--   * active participants: access only while the session is open, full or in_progress (not before approvals, not after the event is over)
--   * only the ONE session named in the call, and only the route linked to that session: nothing about any other session or route
-- The organizer keeps get_my_session and get_route; these functions are for participants and return NULL for everyone else (no existence oracle).

-- get_joined_session: participant projection. Excludes residential_confirmed, timestamps and every organizer-only field. Includes the precise meeting point.
create function public.get_joined_session(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = off as $$
  select pg_catalog.jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'description', s.description,
    'category', s.category,
    'status', s.status,
    'starts_at', s.starts_at,
    'ends_at', s.ends_at,
    'capacity', s.capacity,
    'requirements', s.requirements,
    'vehicle_kind', s.vehicle_kind,
    'area_label', s.area_label,
    'destination_label', s.destination_label,
    'venue_id', s.venue_id,
    'approved_venues', case when v.id is null then null else pg_catalog.jsonb_build_object('name', v.name, 'province', v.province) end,
    'organizer', pg_catalog.jsonb_build_object('id', o.id, 'username', o.username, 'alias', o.alias),
    'meeting_point', case when s.meeting_point is null then null else pg_catalog.jsonb_build_object(
      'lat', extensions.st_y(s.meeting_point::extensions.geometry), 'lng', extensions.st_x(s.meeting_point::extensions.geometry)) end,
    'has_route', exists (select 1 from public.routes r where r.session_id = s.id)
  )
  from public.sessions s
  join public.session_participants sp on sp.session_id = s.id and sp.user_id = auth.uid() and sp.status = 'active'
  left join public.approved_venues v on v.id = s.venue_id
  join public.profiles_public o on o.id = s.organizer_id
  where s.id = p_id
    and auth.uid() is not null
    and s.status in ('open', 'full', 'in_progress');
$$;

-- get_joined_session_route: the full route linked to that session, in the same shape as get_route. NULL when there is no access or no linked route.
create function public.get_joined_session_route(p_session_id uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = off as $$
  select pg_catalog.jsonb_build_object(
    'id', r.id, 'title', r.title, 'description', r.description, 'distance_m', r.distance_m,
    'waypoints', r.waypoints, 'geometry', extensions.st_asgeojson(r.geometry)::pg_catalog.jsonb, 'created_at', r.created_at)
  from public.routes r
  join public.sessions s on s.id = r.session_id
  join public.session_participants sp on sp.session_id = s.id and sp.user_id = auth.uid() and sp.status = 'active'
  where s.id = p_session_id
    and auth.uid() is not null
    and s.status in ('open', 'full', 'in_progress');
$$;

alter function public.get_joined_session(uuid) owner to postgres;
alter function public.get_joined_session_route(uuid) owner to postgres;
revoke all on function public.get_joined_session(uuid), public.get_joined_session_route(uuid) from public, anon;
grant execute on function public.get_joined_session(uuid), public.get_joined_session_route(uuid) to authenticated;
