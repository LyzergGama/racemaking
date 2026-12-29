-- Phase 7 / M7-1: fixed-radius nearby public session discovery (ADR 0018).
-- Forward-only. No existing migration, table, policy, trigger, or grant is modified.
-- public.sessions_in_bounds remains operational with its existing grants until M7-6 cutover.
--
-- public.sessions_nearby(p_lat, p_lng, p_category, p_vehicle_kind, p_within, p_sort) returns a GeoJSON FeatureCollection:
--   { "type": "FeatureCollection", "radius_m": 100000, "sort": "distance" | "starts_at", "truncated": boolean, "features": [...] }
-- Fixed radius: 100,000 metres hard-coded server-side (never client-supplied).
-- Spatial filtering and distance calculation use ONLY sessions.public_location (never meeting_point), using
-- extensions.st_dwithin(s.public_location, v_origin, c_radius_m) so the GiST index sessions_public_location_gix is usable.
-- Visibility rules match sessions_in_bounds (20261208000002):
--   * s.status in ('published', 'open', 'full')
--   * s.ends_at > now()
--   * s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id)
-- Filters:
--   * p_category: optional public.session_category
--   * p_vehicle_kind: optional public.vehicle_kind; sessions with vehicle_kind IS NULL ("any vehicle") always match
--     (verified against sessions_core.sql, ADR 0009, and sessions_in_bounds)
--   * p_within: null or closed set ('24h', '7d', '30d'); starts between now() and now() + interval
--   * p_sort: 'distance' (default, including when null) or 'starts_at'
-- Joinability:
--   * accepts_requests = (s.status = 'open' and s.ends_at > now() and not exists (select 1 from public.session_checkins c where c.session_id = s.id))
--   * Distinguishes visible/open/frozen sessions without exposing active_count, seats_left, or check-in metadata.
-- Projection allowlist (11 keys):
--   id, category, vehicle_kind, status, starts_at, ends_at, capacity, venue_id, venue_name, distance_m, accepts_requests.
-- Never returned: title, description, requirements, area_label, destination_label, organizer_id, meeting_point,
--   residential_confirmed, location_visibility, created_at, updated_at, active_count, seats_left, check-in metadata, routes.
-- Note: user GPS coordinates (p_lat, p_lng) are transient and never stored by PostgreSQL.

create function public.sessions_nearby(
  p_lat double precision,
  p_lng double precision,
  p_category public.session_category default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null,
  p_sort text default 'distance'
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_radius_m constant double precision := 100000;
  c_cap constant integer := 500;
  v_origin extensions.geography;
  v_within interval;
  v_sort text;
  v_features jsonb;
  v_truncated boolean;
begin
  if p_lat is null or p_lng is null then
    raise exception 'coordinates are required' using errcode = '22023';
  end if;
  -- NaN and +/-Infinity compare outside finite bounds and are rejected.
  if not (p_lat between -90 and 90 and p_lng between -180 and 180) then
    raise exception 'coordinates out of range' using errcode = '22023';
  end if;
  if p_within is null then
    v_within := null;
  elsif p_within = '24h' then
    v_within := interval '24 hours';
  elsif p_within = '7d' then
    v_within := interval '7 days';
  elsif p_within = '30d' then
    v_within := interval '30 days';
  else
    raise exception 'unknown time window' using errcode = '22023';
  end if;
  v_sort := coalesce(p_sort, 'distance');
  if v_sort not in ('distance', 'starts_at') then
    raise exception 'unknown sort order' using errcode = '22023';
  end if;

  v_origin := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;

  with candidates as (
    select
      s.id,
      s.category,
      s.vehicle_kind,
      s.status,
      s.starts_at,
      s.ends_at,
      s.capacity,
      s.venue_id,
      v.name as venue_name,
      extensions.st_x(s.public_location::extensions.geometry) as x,
      extensions.st_y(s.public_location::extensions.geometry) as y,
      extensions.st_distance(s.public_location, v_origin) as dist_exact_m,
      (
        s.status = 'open'
        and s.ends_at > now()
        and not exists (select 1 from public.session_checkins c where c.session_id = s.id)
      ) as accepts_requests
    from public.sessions s
    left join public.approved_venues v on v.id = s.venue_id
    where s.status in ('published', 'open', 'full')
      and s.ends_at > now()
      and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id))
      and (p_category is null or s.category = p_category)
      and (p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)
      and (v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))
      and extensions.st_dwithin(s.public_location, v_origin, c_radius_m)
  ), ordered as (
    select
      c.*,
      least(c_radius_m::integer, greatest(0, round(c.dist_exact_m)::integer)) as distance_m
    from candidates c
    order by
      case when v_sort = 'distance' then c.dist_exact_m else null end asc,
      c.starts_at asc,
      c.dist_exact_m asc,
      c.id asc
    limit c_cap + 1
  ), numbered as (
    select
      ordered.*,
      row_number() over (
        order by
          case when v_sort = 'distance' then dist_exact_m else null end asc,
          starts_at asc,
          dist_exact_m asc,
          id asc
      ) as rn
    from ordered
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'type', 'Feature',
          'geometry', jsonb_build_object(
            'type', 'Point',
            'coordinates', jsonb_build_array(
              trim_scale(round(x::numeric, 6)),
              trim_scale(round(y::numeric, 6))
            )
          ),
          'properties', jsonb_build_object(
            'id', id,
            'category', category,
            'vehicle_kind', vehicle_kind,
            'status', status,
            'starts_at', starts_at,
            'ends_at', ends_at,
            'capacity', capacity,
            'venue_id', venue_id,
            'venue_name', venue_name,
            'distance_m', distance_m,
            'accepts_requests', accepts_requests
          )
        )
        order by rn
      ) filter (where rn <= c_cap),
      '[]'::jsonb
    ),
    coalesce(bool_or(rn > c_cap), false)
  into v_features, v_truncated
  from numbered;

  return jsonb_build_object(
    'type', 'FeatureCollection',
    'radius_m', c_radius_m::integer,
    'sort', v_sort,
    'truncated', v_truncated,
    'features', v_features
  );
end $$;

-- Explicit grants: Supabase default privileges would otherwise grant execute to every role.
revoke all on function public.sessions_nearby(double precision, double precision, public.session_category, public.vehicle_kind, text, text) from public;
grant execute on function public.sessions_nearby(double precision, double precision, public.session_category, public.vehicle_kind, text, text) to anon, authenticated;
