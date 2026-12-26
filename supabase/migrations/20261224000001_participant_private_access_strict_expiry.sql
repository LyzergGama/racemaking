-- Pre-production security remediation E: participant access to the precise meeting point and the full route ends EXACTLY at sessions.ends_at.
-- Owner decision (locked): at now() >= ends_at access is denied for every status that previously granted it, including in_progress. No grace period.
-- Forward-only. Replaces the two functions created in 20261212000003 (that file is not edited). The only change is the added predicate
--   and s.ends_at > now()
-- in each WHERE clause. JSON projections, joins, authorization checks, SECURITY DEFINER, the empty search_path, row_security = off, ownership and grants are
-- exactly as before; they are restated below because CREATE OR REPLACE replaces every attribute except owner and ACL.
--
-- This is PRIVATE-ACCESS expiry. It is not session-status expiration and it is not scheduling:
--   * sessions.status is not read or changed here. expire_sessions() is untouched and still moves open/full (at ends_at) and in_progress (24 h after ends_at)
--     to 'expired' only when somebody runs it; nothing schedules it yet (Phase 9).
--   * access is decided from the clock on every call, so it ends at ends_at whether or not the status has changed or expire_sessions has ever run.
-- Boundary: now() is the transaction start time. ends_at > now() is true strictly before ends_at and false at ends_at and after.
-- The organizer's get_my_session and get_route are not touched. NULL stays the single answer for "no access" (no existence oracle).

create or replace function public.get_joined_session(p_id uuid) returns jsonb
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
    and s.status in ('open', 'full', 'in_progress')
    and s.ends_at > now();
$$;

create or replace function public.get_joined_session_route(p_session_id uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = off as $$
  select pg_catalog.jsonb_build_object(
    'id', r.id, 'title', r.title, 'description', r.description, 'distance_m', r.distance_m,
    'waypoints', r.waypoints, 'geometry', extensions.st_asgeojson(r.geometry)::pg_catalog.jsonb, 'created_at', r.created_at)
  from public.routes r
  join public.sessions s on s.id = r.session_id
  join public.session_participants sp on sp.session_id = s.id and sp.user_id = auth.uid() and sp.status = 'active'
  where s.id = p_session_id
    and auth.uid() is not null
    and s.status in ('open', 'full', 'in_progress')
    and s.ends_at > now();
$$;

alter function public.get_joined_session(uuid) owner to postgres;
alter function public.get_joined_session_route(uuid) owner to postgres;
revoke all on function public.get_joined_session(uuid), public.get_joined_session_route(uuid) from public, anon;
grant execute on function public.get_joined_session(uuid), public.get_joined_session_route(uuid) to authenticated;
