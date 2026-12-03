-- Phase 5 / M2, patch 2: public session discovery (ADR 0009 D1, D2, D3; owner decision Q1, 2 Dec 2026).
-- Forward-only. No public SELECT policy is added to sessions or routes: public reads go only through this definer
-- function, which has a fixed, explicitly listed projection (never sessions.*).
--
-- sessions_in_bounds(bbox, zoom, filters) returns a GeoJSON FeatureCollection (jsonb):
--   { "type": "FeatureCollection", "tier": "cells" | "points", "truncated": boolean, "features": [...] }
--   zoom <= 8 ("cells", the client's CELL_ZOOM_MAX): aggregated cells, one Point per non-empty cell at the cell centre,
--     properties { count }. The cell size is the client's gridStep(zoom) = 360 / 2^(zoom + 2) degrees.
--   zoom  > 8 ("points"): one Point per session at its stored public_location (venue location, or the centre of its
--     0.05 degree grid cell), properties: id, title, category, vehicle_kind, status, starts_at, ends_at, capacity,
--     area_label, destination_label, venue_id, venue_name.
--   Never returned: organizer_id, meeting_point, residential_confirmed, location_visibility, description, requirements,
--     created_at, updated_at, or anything derived from the precise point.
-- Visible rows: status published, open or full, AND ends_at in the future (scheduled expiry does not exist until Phase 9),
--   AND, for venue sessions, public.session_venue_listable (the M1 publish-time venue rule: verified and, for COMPETE categories, closed course permitting the category).
-- Inputs: all of west, south, east, north, zoom are required, finite, in range, west < east and south < north (else 22023).
--   The bbox is clamped to the Indonesia envelope the constraints already use (94.5, -11.5, 141.5, 6.5); that clamp is also
--   the bound on the bbox span. A bbox entirely outside the envelope returns an empty collection. Zoom is clamped to 0-20.
--   Filters: p_category, p_vehicle_kind (a session whose vehicle_kind is null means "any" and always matches), and
--   p_within, a closed set: '24h', '7d', '30d' (session starts between now and that time from now; a session that has already started does not match). Anything else raises 22023.
--   At most 500 features (the client's ROW_CAP) are returned; "truncated" says whether more existed.
-- Shared venue predicate (audit C2). It mirrors the M1 rule applied when a session is published, opened or started
-- (sessions_before_update in 20261202000002): the venue must currently be verified and, for COMPETE categories,
-- a closed course that permits the session's category. M1 triggers are not edited; this is the same condition for public reads.
-- Definer with a fixed search_path, executable by the owner only (called from other definer functions, never by clients).
create function public.session_venue_listable(p_venue_id uuid, p_category public.session_category) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.approved_venues v
     where v.id = p_venue_id and v.verification_status = 'verified'
       and (public.session_group(p_category) <> 'compete' or (v.is_closed_course and p_category = any (v.permitted_event_types))))
$$;
revoke all on function public.session_venue_listable(uuid, public.session_category) from public, anon, authenticated;

create function public.sessions_in_bounds(
  p_west double precision, p_south double precision, p_east double precision, p_north double precision,
  p_zoom integer,
  p_category public.session_category default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c_cap constant integer := 500;
  v_west double precision; v_south double precision; v_east double precision; v_north double precision;
  v_zoom integer; v_within interval; v_tier text; v_step double precision;
  v_features jsonb; v_truncated boolean;
begin
  if p_west is null or p_south is null or p_east is null or p_north is null or p_zoom is null then
    raise exception 'bbox and zoom are required' using errcode = '22023';
  end if;
  -- NaN and Infinity fail these range checks, because they compare outside any finite range
  if not (p_west between -180 and 180 and p_east between -180 and 180 and p_south between -90 and 90 and p_north between -90 and 90) then
    raise exception 'bbox out of range' using errcode = '22023';
  end if;
  if p_west >= p_east or p_south >= p_north then raise exception 'bbox must have west < east and south < north' using errcode = '22023'; end if;
  if p_within is null then v_within := null;
  elsif p_within = '24h' then v_within := interval '24 hours';
  elsif p_within = '7d' then v_within := interval '7 days';
  elsif p_within = '30d' then v_within := interval '30 days';
  else raise exception 'unknown time window' using errcode = '22023';
  end if;
  v_zoom := least(greatest(p_zoom, 0), 20);
  v_tier := case when v_zoom <= 8 then 'cells' else 'points' end;
  v_west := greatest(p_west, 94.5); v_east := least(p_east, 141.5); v_south := greatest(p_south, -11.5); v_north := least(p_north, 6.5);
  if v_west >= v_east or v_south >= v_north then
    return jsonb_build_object('type', 'FeatureCollection', 'tier', v_tier, 'truncated', false, 'features', '[]'::jsonb);
  end if;

  if v_tier = 'points' then
    with visible as (
      select s.id, s.title, s.category, s.vehicle_kind, s.status, s.starts_at, s.ends_at, s.capacity, s.area_label, s.destination_label,
             s.venue_id, v.name as venue_name,
             extensions.st_x(s.public_location::extensions.geometry) as x, extensions.st_y(s.public_location::extensions.geometry) as y
        from public.sessions s
        left join public.approved_venues v on v.id = s.venue_id
       where s.status in ('published', 'open', 'full')
         and s.ends_at > now()
         and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category))
         and (p_category is null or s.category = p_category)
         and (p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)
         and (v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))
         and extensions.st_x(s.public_location::extensions.geometry) between v_west and v_east
         and extensions.st_y(s.public_location::extensions.geometry) between v_south and v_north
       order by s.starts_at, s.id
       limit c_cap + 1
    ), numbered as (
      select visible.*, row_number() over (order by starts_at, id) as rn from visible
    )
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'type', 'Feature',
               'geometry', jsonb_build_object('type', 'Point', 'coordinates', jsonb_build_array(trim_scale(round(x::numeric, 6)), trim_scale(round(y::numeric, 6)))),
               'properties', jsonb_build_object(
                 'id', id, 'title', title, 'category', category, 'vehicle_kind', vehicle_kind, 'status', status,
                 'starts_at', starts_at, 'ends_at', ends_at, 'capacity', capacity, 'area_label', area_label,
                 'destination_label', destination_label, 'venue_id', venue_id, 'venue_name', venue_name))
             order by rn) filter (where rn <= c_cap), '[]'::jsonb),
           coalesce(bool_or(rn > c_cap), false)
      into v_features, v_truncated
      from numbered;
  else
    v_step := 360 / power(2::double precision, (v_zoom + 2)::double precision); -- same as gridStep() in src/lib/geo/viewport.ts
    with visible as (
      select floor(extensions.st_x(s.public_location::extensions.geometry) / v_step)::bigint as cx,
             floor(extensions.st_y(s.public_location::extensions.geometry) / v_step)::bigint as cy
        from public.sessions s
        left join public.approved_venues v on v.id = s.venue_id
       where s.status in ('published', 'open', 'full')
         and s.ends_at > now()
         and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category))
         and (p_category is null or s.category = p_category)
         and (p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)
         and (v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))
         and extensions.st_x(s.public_location::extensions.geometry) between v_west and v_east
         and extensions.st_y(s.public_location::extensions.geometry) between v_south and v_north
    ), cells as (
      select cx, cy, count(*) as n from visible group by cx, cy
    ), numbered as (
      select cells.*, row_number() over (order by n desc, cx, cy) as rn from cells
    )
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'type', 'Feature',
               'geometry', jsonb_build_object('type', 'Point', 'coordinates', jsonb_build_array(
                  trim_scale(round((cx * v_step + v_step / 2)::numeric, 6)), trim_scale(round((cy * v_step + v_step / 2)::numeric, 6)))),
               'properties', jsonb_build_object('count', n))
             order by rn) filter (where rn <= c_cap), '[]'::jsonb),
           coalesce(bool_or(rn > c_cap), false)
      into v_features, v_truncated
      from numbered;
  end if;

  return jsonb_build_object('type', 'FeatureCollection', 'tier', v_tier, 'truncated', v_truncated, 'features', v_features);
end $$;

-- Explicit grants: Supabase default privileges would otherwise grant execute to every role.
revoke all on function public.sessions_in_bounds(double precision, double precision, double precision, double precision, integer, public.session_category, public.vehicle_kind, text) from public;
grant execute on function public.sessions_in_bounds(double precision, double precision, double precision, double precision, integer, public.session_category, public.vehicle_kind, text) to anon, authenticated;
