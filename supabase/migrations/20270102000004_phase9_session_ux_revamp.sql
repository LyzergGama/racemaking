-- Phase 9: Session UX Revamp (ADR 0023)
-- Forward-only migration adding:
--   1. sessions.registration_closed + set_session_registration_open() RPC (open/close registration without revoking approved participants).
--   2. get_sessions_map_meta() (anon/authenticated 9-kind visual metadata) & get_session_quick_preview() (authenticated Quick Join + safe detail preview; zero private coords/organizer_id).
--   3. Notification kinds: join_request_received, join_request_approved, join_request_rejected + atomic triggers/writes inside join RPCs + list_my_notifications_v3() & mark_notification_read().
--   4. Realtime publication of session_join_requests & session_participants (preserving zero client grants on session_notifications).
--   5. Authorized real-time Session Chat (public.session_messages + RPCs + Realtime publication).

-- ============================================================
-- 1. Notification enum extensions (idempotent)
-- ============================================================
alter type public.session_notification_kind add value if not exists 'join_request_received';
alter type public.session_notification_kind add value if not exists 'join_request_approved';
alter type public.session_notification_kind add value if not exists 'join_request_rejected';

-- ============================================================
-- 2. Open / Close Registration toggle without revoking active members
-- ============================================================
alter table public.sessions
  add column if not exists registration_closed boolean not null default false;

comment on column public.sessions.registration_closed is
  'Phase 9: Organizer-toggled flag pausing new join requests on an open/full session without revoking already-approved participants'' private access. Mutated solely via set_session_registration_open().';

create or replace function public.set_session_registration_open(
  p_session_id uuid,
  p_open boolean
)
returns public.session_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions%rowtype;
  v_next public.session_status;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_open is null then
    raise exception 'p_open is required' using errcode = '22023';
  end if;

  select * into v_s from public.sessions where id = p_session_id for update;
  if not found or v_s.organizer_id <> v_uid then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  if v_s.status in ('completed', 'cancelled', 'expired', 'in_progress', 'draft') then
    raise exception 'registration cannot be changed in current session status' using errcode = '23514';
  end if;
  if v_s.ends_at <= now() then
    raise exception 'session has ended' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_checkins c where c.session_id = p_session_id) then
    raise exception 'registration is frozen because check-in has opened' using errcode = '23514';
  end if;

  if p_open then
    if v_s.status = 'published' then
      v_next := public.transition_session(p_session_id, 'open');
      update public.sessions set registration_closed = false where id = p_session_id;
      return v_next;
    else
      update public.sessions set registration_closed = false where id = p_session_id;
      return v_s.status;
    end if;
  else
    if v_s.status = 'published' then
      update public.sessions set registration_closed = true where id = p_session_id;
      return v_s.status;
    end if;
    update public.sessions set registration_closed = true where id = p_session_id;
    return v_s.status;
  end if;
end;
$$;

revoke all on function public.set_session_registration_open(uuid, boolean) from public, anon;
grant execute on function public.set_session_registration_open(uuid, boolean) to authenticated;

-- Update accepts_requests in sessions_nearby & sessions_global_premium to honor registration_closed
-- (exact same signatures, exact same return keys!)
create or replace function public.sessions_nearby(
  p_lat double precision,
  p_lng double precision,
  p_category public.session_category default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null,
  p_sort text default 'distance'
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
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

  with matched as (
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
      extensions.st_x(s.public_location::extensions.geometry) as lon,
      extensions.st_y(s.public_location::extensions.geometry) as lat,
      round(extensions.st_distance(s.public_location, v_origin))::integer as distance_m,
      (
        s.status = 'open'
        and not s.registration_closed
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
    order by
      case when v_sort = 'distance' then extensions.st_distance(s.public_location, v_origin) end asc nulls last,
      s.starts_at asc,
      s.id asc
    limit c_cap + 1
  ),
  meta as (
    select count(*) > c_cap as truncated from matched
  ),
  trimmed as (
    select * from matched
    order by
      case when v_sort = 'distance' then distance_m end asc nulls last,
      starts_at asc,
      id asc
    limit c_cap
  ),
  feats as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'type', 'Feature',
          'geometry', jsonb_build_object(
            'type', 'Point',
            'coordinates', jsonb_build_array(round(lon::numeric, 6), round(lat::numeric, 6))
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
        order by
          case when v_sort = 'distance' then distance_m end asc nulls last,
          starts_at asc,
          id asc
      ),
      '[]'::jsonb
    ) as items
    from trimmed
  )
  select f.items, m.truncated into v_features, v_truncated from feats f, meta m;

  return jsonb_build_object(
    'type', 'FeatureCollection',
    'radius_m', c_radius_m::integer,
    'sort', v_sort,
    'truncated', coalesce(v_truncated, false),
    'features', v_features
  );
end;
$$;

revoke all on function public.sessions_nearby(double precision, double precision, public.session_category, public.vehicle_kind, text, text) from public;
grant execute on function public.sessions_nearby(double precision, double precision, public.session_category, public.vehicle_kind, text, text) to anon, authenticated;

create or replace function public.sessions_global_premium(
  p_lat double precision default null,
  p_lng double precision default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null,
  p_sort text default 'starts_at'
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_cap constant integer := 200;
  v_origin extensions.geography := null;
  v_within interval;
  v_sort text := coalesce(nullif(trim(p_sort), ''), 'starts_at');
  v_features jsonb;
  v_truncated boolean;
begin
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;
  if p_lat is not null then
    if p_lat <> p_lat or p_lng <> p_lng
       or p_lat = 'Infinity'::double precision or p_lat = '-Infinity'::double precision
       or p_lng = 'Infinity'::double precision or p_lng = '-Infinity'::double precision
       or p_lat < -90 or p_lat > 90
       or p_lng < -180 or p_lng > 180 then
      raise exception 'invalid coordinates' using errcode = '22023';
    end if;
    v_origin := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;

  if p_within is not null then
    v_within := case p_within
      when '24h' then interval '24 hours'
      when '7d'  then interval '7 days'
      when '30d' then interval '30 days'
      else null
    end;
    if v_within is null then
      raise exception 'invalid within window' using errcode = '22023';
    end if;
  end if;

  if v_sort not in ('starts_at', 'distance') then
    raise exception 'invalid sort order' using errcode = '22023';
  end if;
  if v_sort = 'distance' and v_origin is null then
    v_sort := 'starts_at';
  end if;

  with matched as (
    select
      s.id,
      s.category,
      s.session_kind,
      s.vehicle_kind,
      s.status,
      s.starts_at,
      s.ends_at,
      s.capacity,
      s.venue_id,
      v.name as venue_name,
      s.payment_status,
      extensions.st_x(s.public_location::extensions.geometry) as lon,
      extensions.st_y(s.public_location::extensions.geometry) as lat,
      case
        when v_origin is not null then round(extensions.st_distance(s.public_location, v_origin))::integer
        else null
      end as distance_m,
      (
        s.status = 'open'
        and not s.registration_closed
        and s.ends_at > now()
        and not exists (select 1 from public.session_checkins c where c.session_id = s.id)
      ) as accepts_requests
    from public.sessions s
    left join public.approved_venues v on v.id = s.venue_id
    where s.session_kind = 'premium_event'
      and s.status in ('published', 'open', 'full')
      and s.ends_at > now()
      and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id))
      and (p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)
      and (v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))
    order by
      case when v_sort = 'distance' then
        case when v_origin is not null then extensions.st_distance(s.public_location, v_origin) end
      end asc nulls last,
      s.starts_at asc,
      s.id asc
    limit c_cap + 1
  ),
  meta as (
    select count(*) > c_cap as truncated from matched
  ),
  trimmed as (
    select * from matched
    order by
      case when v_sort = 'distance' then distance_m end asc nulls last,
      starts_at asc,
      id asc
    limit c_cap
  ),
  feats as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'type', 'Feature',
          'geometry', jsonb_build_object(
            'type', 'Point',
            'coordinates', jsonb_build_array(round(lon::numeric, 6), round(lat::numeric, 6))
          ),
          'properties', jsonb_build_object(
            'id', id,
            'category', category,
            'session_kind', session_kind,
            'vehicle_kind', vehicle_kind,
            'status', status,
            'starts_at', starts_at,
            'ends_at', ends_at,
            'capacity', capacity,
            'venue_id', venue_id,
            'venue_name', venue_name,
            'distance_m', distance_m,
            'accepts_requests', accepts_requests,
            'payment_status', payment_status
          )
        )
        order by
          case when v_sort = 'distance' then distance_m end asc nulls last,
          starts_at asc,
          id asc
      ),
      '[]'::jsonb
    ) as items
    from trimmed
  )
  select f.items, m.truncated into v_features, v_truncated from feats f, meta m;

  return jsonb_build_object(
    'type', 'FeatureCollection',
    'scope', 'global_premium',
    'sort', v_sort,
    'truncated', coalesce(v_truncated, false),
    'features', v_features
  );
end;
$$;

revoke all on function public.sessions_global_premium(double precision, double precision, public.vehicle_kind, text, text) from public;
grant execute on function public.sessions_global_premium(double precision, double precision, public.vehicle_kind, text, text) to anon, authenticated;

-- ============================================================
-- 3. Map 9-kind Visual Metadata + Authenticated Quick Join Preview
-- ============================================================

-- Public-safe enum/boolean enrichment for map markers (zero free text, zero PII, zero coordinates)
create or replace function public.get_sessions_map_meta(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_out jsonb;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return '[]'::jsonb;
  end if;
  -- Hard cap at 500 UUIDs per request
  v_ids := p_ids[1:least(cardinality(p_ids), 500)];

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'session_kind', s.session_kind,
        'payment_status', s.payment_status,
        'registration_closed', s.registration_closed
      )
    ),
    '[]'::jsonb
  ) into v_out
  from public.sessions s
  where s.id = any(v_ids)
    and s.status in ('published', 'open', 'full')
    and s.ends_at > now()
    and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id));

  return v_out;
end;
$$;

revoke all on function public.get_sessions_map_meta(uuid[]) from public;
grant execute on function public.get_sessions_map_meta(uuid[]) to anon, authenticated;

-- Authenticated single-session Quick Join & public-safe detail preview (ADR 0023 D1).
-- Never exposes meeting_point, area_label, destination_label, touring_checkpoints, routes, organizer_id, or live locations.
create or replace function public.get_session_quick_preview(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions%rowtype;
  v_org_name text;
  v_org_verified public.verification_level;
  v_venue_name text;
  v_venue_province text;
  v_active integer;
  v_accepts boolean;
  v_is_member boolean := false;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_s from public.sessions where id = p_session_id;
  if not found then
    return null;
  end if;

  v_is_member := (v_s.organizer_id = v_uid)
    or exists (
      select 1 from public.session_participants sp
      where sp.session_id = v_s.id and sp.user_id = v_uid and sp.status = 'active'
    );

  if not v_is_member then
    if v_s.status not in ('published', 'open', 'full') or v_s.ends_at <= now() then
      return null;
    end if;
    if v_s.venue_id is not null and not public.session_venue_listable(v_s.venue_id, v_s.category, v_s.track_configuration_id) then
      return null;
    end if;
  end if;

  select coalesce(nullif(trim(p.alias), ''), p.username), p.verification_level
    into v_org_name, v_org_verified
  from public.profiles p
  where p.id = v_s.organizer_id;

  if v_s.venue_id is not null then
    select av.name, av.province into v_venue_name, v_venue_province
    from public.approved_venues av where av.id = v_s.venue_id;
  end if;

  select count(*)::integer into v_active
  from public.session_participants sp
  where sp.session_id = v_s.id and sp.status = 'active';

  v_accepts := v_s.status = 'open'
    and not v_s.registration_closed
    and v_s.ends_at > now()
    and not exists (select 1 from public.session_checkins c where c.session_id = v_s.id);

  return jsonb_build_object(
    'id', v_s.id,
    'title', v_s.title,
    'session_kind', v_s.session_kind,
    'category', v_s.category,
    'status', v_s.status,
    'starts_at', v_s.starts_at,
    'ends_at', v_s.ends_at,
    'capacity', v_s.capacity,
    'slots_available', greatest(0, v_s.capacity - v_active),
    'vehicle_kind', v_s.vehicle_kind,
    'venue_id', v_s.venue_id,
    'venue_name', v_venue_name,
    'venue_province', v_venue_province,
    'accepts_requests', v_accepts,
    'registration_closed', v_s.registration_closed,
    'payment_status', v_s.payment_status,
    'organizer_name', coalesce(v_org_name, 'Organizer'),
    'organizer_verified', v_org_verified,
    'description', v_s.description,
    'requirements', v_s.requirements,
    'drag_config', v_s.drag_config,
    'track_route_mode', v_s.track_route_mode
  );
end;
$$;

revoke all on function public.get_session_quick_preview(uuid) from public, anon;
grant execute on function public.get_session_quick_preview(uuid) to authenticated;

-- Also expose registration_closed in get_session_revamp_meta() for Organizer Dashboard
create or replace function public.get_session_revamp_meta(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.sessions%rowtype;
  v_is_org boolean;
  v_is_active boolean;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_s from public.sessions where id = p_session_id;
  if not found then
    return null;
  end if;

  v_is_org := (v_s.organizer_id = v_uid);
  v_is_active := exists (
    select 1 from public.session_participants sp
    where sp.session_id = v_s.id and sp.user_id = v_uid and sp.status = 'active'
  );

  if not v_is_org and not (v_is_active and v_s.status in ('open', 'full', 'in_progress') and v_s.ends_at > now()) then
    return null;
  end if;

  return jsonb_build_object(
    'session_kind', v_s.session_kind,
    'touring_checkpoints', v_s.touring_checkpoints,
    'drag_config', v_s.drag_config,
    'track_route_mode', v_s.track_route_mode,
    'custom_venue_route_id', v_s.custom_venue_route_id,
    'payment_status', v_s.payment_status,
    'registration_closed', v_s.registration_closed
  );
end;
$$;

revoke all on function public.get_session_revamp_meta(uuid) from public, anon;
grant execute on function public.get_session_revamp_meta(uuid) to authenticated;

-- ============================================================
-- 4. Join RPCs: enforce registration_closed + emit atomic notifications
-- ============================================================

-- Legacy request_to_join updated to honor registration_closed + emit organizer notification
create or replace function public.request_to_join(p_session_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  v_id uuid;
  v_req_name text;
  v_req_username text;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select organizer_id, status, ends_at, registration_closed, title into s
    from public.sessions
   where id = p_session_id and status in ('published', 'open', 'full')
   for share;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.organizer_id = auth.uid() then raise exception 'organizers cannot join their own session' using errcode = '23514'; end if;
  if s.registration_closed then raise exception 'registration is closed' using errcode = '23514'; end if;
  if s.status <> 'open' then raise exception 'session is not accepting join requests' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;

  perform pg_advisory_xact_lock(hashtextextended('join_requests:' || auth.uid()::text, 0));
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active') then
    raise exception 'you are already a participant' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_join_requests where session_id = p_session_id and requester_id = auth.uid() and status = 'rejected') then
    raise exception 'your request to join this session was declined' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'removed') then
    raise exception 'you were removed from this session' using errcode = '23514';
  end if;
  if (select count(*) from public.session_join_requests where requester_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'too many pending join requests' using errcode = '23514';
  end if;

  begin
    insert into public.session_join_requests (session_id, requester_id)
    values (p_session_id, auth.uid())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'a join request is already pending' using errcode = '23505';
  end;

  select coalesce(nullif(trim(p.alias), ''), p.username), p.username
    into v_req_name, v_req_username
  from public.profiles p where p.id = auth.uid();

  insert into public.session_notifications (recipient_id, session_id, kind, subject_user_id, metadata)
  values (
    s.organizer_id,
    p_session_id,
    'join_request_received',
    auth.uid(),
    jsonb_build_object(
      'request_id', v_id,
      'requester_name', coalesce(v_req_name, 'Rider'),
      'requester_username', coalesce(v_req_username, 'rider'),
      'session_title', s.title
    )
  );

  return v_id;
end;
$$;

revoke all on function public.request_to_join(uuid) from public, anon;
grant execute on function public.request_to_join(uuid) to authenticated;

create or replace function public.request_to_join_with_vehicle(
  p_session_id uuid,
  p_vehicle_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  v public.vehicles;
  v_snapshot jsonb;
  v_id uuid;
  v_req_name text;
  v_req_username text;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select organizer_id, status, ends_at, vehicle_kind, registration_closed, title into s
    from public.sessions
   where id = p_session_id and status in ('published', 'open', 'full')
   for share;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.organizer_id = auth.uid() then raise exception 'organizers cannot join their own session' using errcode = '23514'; end if;
  if s.registration_closed then raise exception 'registration is closed' using errcode = '23514'; end if;
  if s.status <> 'open' then raise exception 'session is not accepting join requests' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;

  if p_vehicle_id is not null then
    select * into v from public.vehicles where id = p_vehicle_id and owner_id = auth.uid();
    if not found then
      raise exception 'selected vehicle not found in your garage' using errcode = '23514';
    end if;
  else
    select * into v
      from public.vehicles
     where owner_id = auth.uid()
       and (s.vehicle_kind is null or kind = s.vehicle_kind)
     order by is_default desc, created_at desc
     limit 1;
    if not found then
      if exists (select 1 from public.vehicles where owner_id = auth.uid()) then
        raise exception 'selected vehicle kind does not match session requirement' using errcode = '23514';
      end if;
      raise exception 'vehicle registration required in garage before joining' using errcode = '23514';
    end if;
  end if;

  if s.vehicle_kind is not null and v.kind <> s.vehicle_kind then
    raise exception 'selected vehicle kind does not match session requirement' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('join_requests:' || auth.uid()::text, 0));
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active') then
    raise exception 'you are already a participant' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_join_requests where session_id = p_session_id and requester_id = auth.uid() and status = 'rejected') then
    raise exception 'your request to join this session was declined' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'removed') then
    raise exception 'you were removed from this session' using errcode = '23514';
  end if;
  if (select count(*) from public.session_join_requests where requester_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'too many pending join requests' using errcode = '23514';
  end if;

  v_snapshot := public.build_vehicle_snapshot(v);

  begin
    insert into public.session_join_requests (session_id, requester_id, vehicle_id, vehicle_snapshot)
    values (p_session_id, auth.uid(), v.id, v_snapshot)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'a join request is already pending' using errcode = '23505';
  end;

  select coalesce(nullif(trim(p.alias), ''), p.username), p.username
    into v_req_name, v_req_username
  from public.profiles p where p.id = auth.uid();

  insert into public.session_notifications (recipient_id, session_id, kind, subject_user_id, metadata)
  values (
    s.organizer_id,
    p_session_id,
    'join_request_received',
    auth.uid(),
    jsonb_build_object(
      'request_id', v_id,
      'requester_name', coalesce(v_req_name, 'Rider'),
      'requester_username', coalesce(v_req_username, 'rider'),
      'vehicle_label', v_snapshot->>'label',
      'vehicle_kind', v_snapshot->>'kind',
      'vehicle_photo_path', v_snapshot->>'cover_photo_path',
      'session_title', s.title
    )
  );

  return v_id;
end;
$$;

revoke all on function public.request_to_join_with_vehicle(uuid, uuid) from public, anon;
grant execute on function public.request_to_join_with_vehicle(uuid, uuid) to authenticated;

create or replace function public.approve_join_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sid uuid;
  s record;
  r record;
  v_taken integer;
  v_pid uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id;
  select organizer_id, status, capacity, ends_at, title, session_kind into s
    from public.sessions
   where id = v_sid and organizer_id = auth.uid()
   for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;

  select id, requester_id, status, vehicle_id, vehicle_snapshot into r
    from public.session_join_requests
   where id = p_request_id
   for update;
  if r.status <> 'pending' then raise exception 'request is not pending' using errcode = '23514'; end if;
  if s.status not in ('open', 'full') then raise exception 'session is not accepting approvals' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;

  select count(*) into v_taken from public.session_participants where session_id = v_sid and status = 'active';
  if v_taken >= s.capacity then raise exception 'session is full' using errcode = '23514'; end if;

  update public.session_join_requests set status = 'approved', resolved_at = now() where id = p_request_id;
  insert into public.session_participants (session_id, user_id, request_id, vehicle_id, vehicle_snapshot)
  values (v_sid, r.requester_id, p_request_id, r.vehicle_id, r.vehicle_snapshot)
  returning id into v_pid;

  perform public.session_sync_seat_status(v_sid);

  -- Mark organizer's join_request_received notification read
  update public.session_notifications
  set read_at = coalesce(read_at, now())
  where recipient_id = auth.uid()
    and session_id = v_sid
    and kind = 'join_request_received'
    and metadata->>'request_id' = p_request_id::text;

  -- Notify the accepted rider (triggers "YOU'RE ACCEPTED!" experience)
  insert into public.session_notifications (recipient_id, session_id, kind, subject_user_id, metadata)
  values (
    r.requester_id,
    v_sid,
    'join_request_approved',
    auth.uid(),
    jsonb_build_object(
      'request_id', p_request_id,
      'participant_id', v_pid,
      'session_title', s.title,
      'session_kind', s.session_kind::text
    )
  );

  return v_pid;
end;
$$;

revoke all on function public.approve_join_request(uuid) from public, anon;
grant execute on function public.approve_join_request(uuid) to authenticated;

create or replace function public.reject_join_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sid uuid;
  r record;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id;
  perform 1 from public.sessions where id = v_sid and organizer_id = auth.uid() for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;

  select id, requester_id, status into r
    from public.session_join_requests
   where id = p_request_id
   for update;
  if r.status <> 'pending' then raise exception 'request is not pending' using errcode = '23514'; end if;

  update public.session_join_requests set status = 'rejected', resolved_at = now() where id = p_request_id;

  -- Mark organizer's join_request_received notification read
  update public.session_notifications
  set read_at = coalesce(read_at, now())
  where recipient_id = auth.uid()
    and session_id = v_sid
    and kind = 'join_request_received'
    and metadata->>'request_id' = p_request_id::text;

  -- Notify the declined rider (no private session title leaked)
  insert into public.session_notifications (recipient_id, session_id, kind, subject_user_id, metadata)
  values (
    r.requester_id,
    v_sid,
    'join_request_rejected',
    auth.uid(),
    jsonb_build_object('request_id', p_request_id)
  );
end;
$$;

revoke all on function public.reject_join_request(uuid) from public, anon;
grant execute on function public.reject_join_request(uuid) to authenticated;

-- ============================================================
-- 5. Notifications v3 RPC & Single Notification Mark-Read
-- ============================================================

create or replace function public.list_my_notifications_v3()
returns table (
  notification_id uuid,
  session_id uuid,
  kind public.session_notification_kind,
  new_deadline timestamptz,
  created_at timestamptz,
  read_at timestamptz,
  session_category public.session_category,
  session_kind public.session_kind,
  session_status public.session_status,
  starts_at timestamptz,
  ends_at timestamptz,
  accepts_requests boolean,
  request_status public.join_request_status,
  session_title text,
  metadata jsonb
)
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  return query
  select
    n.id as notification_id,
    n.session_id,
    n.kind,
    n.new_deadline,
    n.created_at,
    n.read_at,
    s.category as session_category,
    s.session_kind,
    s.status as session_status,
    s.starts_at,
    s.ends_at,
    (
      s.status = 'open'
      and not s.registration_closed
      and s.ends_at > now()
      and not exists (select 1 from public.session_checkins c where c.session_id = s.id)
    ) as accepts_requests,
    r.status as request_status,
    case
      when s.organizer_id = v_uid then s.title
      when s.status in ('open', 'full', 'in_progress')
           and s.ends_at > now()
           and exists (
             select 1 from public.session_participants sp
             where sp.session_id = s.id and sp.user_id = v_uid and sp.status = 'active'
           ) then s.title
      else null
    end as session_title,
    n.metadata
  from public.session_notifications n
  join public.sessions s on s.id = n.session_id
  left join public.session_join_requests r
    on (n.metadata ? 'request_id')
   and (n.metadata->>'request_id') ~ '^[0-9a-fA-F-]{36}$'
   and r.id = (n.metadata->>'request_id')::uuid
  where n.recipient_id = v_uid
  order by n.created_at desc, n.id desc
  limit 100;
end;
$$;

revoke all on function public.list_my_notifications_v3() from public, anon;
grant execute on function public.list_my_notifications_v3() to authenticated;

create or replace function public.mark_notification_read(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update public.session_notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_id = v_uid;

  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.mark_notification_read(uuid) from public, anon;
grant execute on function public.mark_notification_read(uuid) to authenticated;

-- ============================================================
-- 6. Publish join requests & participants to supabase_realtime
-- (Existing owner/organizer SELECT RLS enforces strict isolation; zero client write grants)
-- ============================================================
alter table public.session_join_requests replica identity full;
alter table public.session_participants replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'session_join_requests'
    ) then
      execute 'alter publication supabase_realtime add table public.session_join_requests';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'session_participants'
    ) then
      execute 'alter publication supabase_realtime add table public.session_participants';
    end if;
  end if;
end $$;

-- ============================================================
-- 7. Authorized Real-Time Session Chat (public.session_messages)
-- ============================================================
create table if not exists public.session_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists session_messages_session_created_idx
  on public.session_messages (session_id, created_at desc, id desc);

alter table public.session_messages enable row level security;
alter table public.session_messages force row level security;

-- Zero direct client write grants; RLS SELECT granted strictly to authorized members or session organizer
revoke all on table public.session_messages from public, anon, authenticated;
grant select on table public.session_messages to authenticated;

drop policy if exists session_messages_select on public.session_messages;
create policy session_messages_select
  on public.session_messages
  for select
  to authenticated
  using (
    public.is_authorized_live_session_member(session_id)
    or exists (
      select 1 from public.sessions s
      where s.id = session_messages.session_id and s.organizer_id = auth.uid()
    )
  );

alter table public.session_messages replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'session_messages'
    ) then
      execute 'alter publication supabase_realtime add table public.session_messages';
    end if;
  end if;
end $$;

create or replace function public.send_session_message(
  p_session_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := trim(coalesce(p_body, ''));
  v_id uuid;
  v_created timestamptz;
  v_sender_name text;
  v_sender_username text;
  v_is_org boolean := false;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if char_length(v_clean) < 1 or char_length(v_clean) > 500 then
    raise exception 'message must be between 1 and 500 characters' using errcode = '23514';
  end if;

  if not public.is_authorized_live_session_member(p_session_id) then
    raise exception 'not authorized for session chat' using errcode = 'P0002';
  end if;

  insert into public.session_messages (session_id, sender_id, body)
  values (p_session_id, v_uid, v_clean)
  returning id, created_at into v_id, v_created;

  select coalesce(nullif(trim(p.alias), ''), p.username), p.username
    into v_sender_name, v_sender_username
  from public.profiles p where p.id = v_uid;

  select (s.organizer_id = v_uid) into v_is_org
  from public.sessions s where s.id = p_session_id;

  return jsonb_build_object(
    'id', v_id,
    'session_id', p_session_id,
    'sender_id', v_uid,
    'sender_name', coalesce(v_sender_name, 'Rider'),
    'sender_username', coalesce(v_sender_username, 'rider'),
    'is_organizer', coalesce(v_is_org, false),
    'is_me', true,
    'body', v_clean,
    'created_at', v_created
  );
end;
$$;

revoke all on function public.send_session_message(uuid, text) from public, anon;
grant execute on function public.send_session_message(uuid, text) to authenticated;

create or replace function public.list_session_messages(
  p_session_id uuid,
  p_limit integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 60), 100));
  v_s public.sessions%rowtype;
  v_can_send boolean := false;
  v_messages jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_s from public.sessions where id = p_session_id;
  if not found then
    return null;
  end if;

  v_can_send := public.is_authorized_live_session_member(p_session_id);
  if not v_can_send and v_s.organizer_id <> v_uid then
    return null;
  end if;

  with latest as (
    select
      m.id,
      m.session_id,
      m.sender_id,
      coalesce(nullif(trim(p.alias), ''), p.username) as sender_name,
      p.username as sender_username,
      (m.sender_id = v_s.organizer_id) as is_organizer,
      (m.sender_id = v_uid) as is_me,
      m.body,
      m.created_at
    from public.session_messages m
    join public.profiles p on p.id = m.sender_id
    where m.session_id = p_session_id
    order by m.created_at desc, m.id desc
    limit v_limit
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', id,
        'session_id', session_id,
        'sender_id', sender_id,
        'sender_name', sender_name,
        'sender_username', sender_username,
        'is_organizer', is_organizer,
        'is_me', is_me,
        'body', body,
        'created_at', created_at
      )
      order by created_at asc, id asc
    ),
    '[]'::jsonb
  ) into v_messages
  from latest;

  return jsonb_build_object(
    'session_id', p_session_id,
    'can_send', v_can_send,
    'messages', v_messages
  );
end;
$$;

revoke all on function public.list_session_messages(uuid, integer) from public, anon;
grant execute on function public.list_session_messages(uuid, integer) to authenticated;

create or replace function public.list_my_session_chats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  with my_sessions as (
    select
      s.id,
      s.title,
      s.session_kind,
      s.category,
      s.status,
      s.starts_at,
      s.ends_at,
      (s.organizer_id = v_uid) as is_organizer,
      (
        select jsonb_build_object(
          'body', m.body,
          'sender_name', coalesce(nullif(trim(p.alias), ''), p.username),
          'created_at', m.created_at
        )
        from public.session_messages m
        join public.profiles p on p.id = m.sender_id
        where m.session_id = s.id
        order by m.created_at desc, m.id desc
        limit 1
      ) as last_message,
      (
        select count(*)::integer from public.session_messages m where m.session_id = s.id
      ) as message_count
    from public.sessions s
    where s.status in ('open', 'full', 'in_progress')
      and s.ends_at > now()
      and (
        s.organizer_id = v_uid
        or exists (
          select 1 from public.session_participants sp
          where sp.session_id = s.id and sp.user_id = v_uid and sp.status = 'active'
        )
      )
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'session_id', id,
        'title', title,
        'session_kind', session_kind,
        'category', category,
        'status', status,
        'starts_at', starts_at,
        'ends_at', ends_at,
        'is_organizer', is_organizer,
        'message_count', message_count,
        'last_message', last_message
      )
      order by coalesce((last_message->>'created_at')::timestamptz, starts_at) desc, id asc
    ),
    '[]'::jsonb
  ) into v_out
  from my_sessions;

  return v_out;
end;
$$;

revoke all on function public.list_my_session_chats() from public, anon;
grant execute on function public.list_my_session_chats() to authenticated;
