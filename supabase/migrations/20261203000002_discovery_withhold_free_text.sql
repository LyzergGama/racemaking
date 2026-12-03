-- Phase 5 / M2: withhold free-text fields from public discovery (ADR 0009, Q1/Q2 amendment, owner decision 3 Dec 2026).
-- Forward-only; migration 20261202000004 is not edited. CREATE OR REPLACE is allowed because the signature and the jsonb
-- return type are unchanged; the existing grants (anon, authenticated; revoked from public) are kept and restated below.
-- Change: the points-tier projection no longer contains title, area_label or destination_label. They are free text written
-- by organizers and can name an address or destination, so they must not be public. The cells tier never carried them.
-- Points properties are now: id, category, vehicle_kind, status, starts_at, ends_at, capacity, venue_id, venue_name.
-- The columns remain in public.sessions, with their existing owner-only access; no data is changed or deleted.
-- Everything else (signature, SECURITY DEFINER, empty search_path, bbox checks and clamp, filters, time window, venue rule,
-- 500-row cap, ordering, cells tier) is identical to 20261202000004. Participant access to these fields is Phase 6 work.
create or replace function public.sessions_in_bounds(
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
      select s.id, s.category, s.vehicle_kind, s.status, s.starts_at, s.ends_at, s.capacity,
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
                 'id', id, 'category', category, 'vehicle_kind', vehicle_kind, 'status', status,
                 'starts_at', starts_at, 'ends_at', ends_at, 'capacity', capacity,
                 'venue_id', venue_id, 'venue_name', venue_name))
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
