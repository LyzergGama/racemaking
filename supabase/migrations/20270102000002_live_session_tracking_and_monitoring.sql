-- Milestone: Live Session Tracking, Realtime Sharing, Active Roster & Route Monitoring Alerts (ADR 0003 revision, ADR 0022).
-- Forward-only migration:
--   * Ephemeral single-row live location per (session_id, user_id) — ZERO live-location history stored.
--   * Strict server-side authorization: organizer + active participants ONLY while session is open/full/in_progress AND ends_at > now().
--   * Automatic deletion triggers when a participant leaves/is removed or when a session ends.
--   * Supabase Realtime publication enabled with REPLICA IDENTITY FULL + strict RLS.
--   * Organizer route-monitoring alerts with server-side cooldown deduplication and zero raw coordinates in notifications.

-- ============================================================================
-- 1. CENTRAL AUTHORIZATION HELPER FOR ACTIVE LIVE SESSIONS
-- ============================================================================
create function public.is_authorized_live_session_member(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select p_session_id is not null
     and auth.uid() is not null
     and exists (
       select 1
       from public.sessions s
       where s.id = p_session_id
         and s.status in ('open', 'full', 'in_progress')
         and s.ends_at > now()
         and (
           s.organizer_id = auth.uid()
           or exists (
             select 1
             from public.session_participants sp
             where sp.session_id = s.id
               and sp.user_id = auth.uid()
               and sp.status = 'active'
           )
         )
     )
$$;

revoke all on function public.is_authorized_live_session_member(uuid) from public, anon;
grant execute on function public.is_authorized_live_session_member(uuid) to authenticated;

-- ============================================================================
-- 2. EPHEMERAL LIVE LOCATIONS TABLE (ONE ROW PER USER PER SESSION — NO HISTORY)
-- ============================================================================
create table public.session_live_locations (
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  is_sharing boolean not null default true,
  lat double precision not null,
  lng double precision not null,
  accuracy_m double precision not null,
  heading_deg double precision,
  speed_mps double precision,
  route_progress_m double precision,
  off_route_distance_m double precision,
  is_off_route boolean not null default false,
  is_behind boolean not null default false,
  is_stationary boolean not null default false,
  fix_recorded_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (session_id, user_id),
  constraint live_loc_lat_range check (lat between -90 and 90),
  constraint live_loc_lng_range check (lng between -180 and 180),
  constraint live_loc_accuracy_range check (accuracy_m between 0 and 500),
  constraint live_loc_heading_range check (heading_deg is null or (heading_deg >= 0 and heading_deg < 360)),
  constraint live_loc_speed_range check (speed_mps is null or (speed_mps >= 0 and speed_mps <= 120)),
  constraint live_loc_progress_nonneg check (route_progress_m is null or route_progress_m >= 0),
  constraint live_loc_off_route_nonneg check (off_route_distance_m is null or off_route_distance_m >= 0)
);

create index session_live_locations_session_updated_idx
  on public.session_live_locations (session_id, updated_at desc)
  where is_sharing = true;

alter table public.session_live_locations enable row level security;
revoke all on public.session_live_locations from public, anon, authenticated;

-- Clients get RLS-scoped SELECT only (required for Supabase Realtime postgres_changes subscriptions).
-- Zero direct INSERT/UPDATE/DELETE grants: every write goes through SECURITY DEFINER RPCs.
grant select on public.session_live_locations to authenticated;

create policy live_locations_select_authorized on public.session_live_locations
  for select to authenticated
  using (public.is_authorized_live_session_member(session_id));

-- Enable Supabase Realtime with REPLICA IDENTITY FULL so DELETE events carry old session_id & user_id
alter table public.session_live_locations replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'session_live_locations'
    ) then
      alter publication supabase_realtime add table public.session_live_locations;
    end if;
  end if;
end $$;

-- ============================================================================
-- 3. AUTOMATIC TERMINATION TRIGGERS (LEAVE, REMOVAL, SESSION END)
-- ============================================================================
create function public.clear_live_location_on_membership_end()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.session_live_locations
   where session_id = new.session_id
     and user_id = new.user_id;
  return null;
end $$;

revoke all on function public.clear_live_location_on_membership_end() from public, anon, authenticated;

create trigger session_participants_zz_clear_live_location
  after update of status on public.session_participants
  for each row
  when (old.status = 'active' and new.status <> 'active')
  execute function public.clear_live_location_on_membership_end();

create function public.clear_live_locations_on_session_end()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('completed', 'cancelled', 'expired') and new.status is distinct from old.status then
    delete from public.session_live_locations
     where session_id = new.id;
  end if;
  return null;
end $$;

revoke all on function public.clear_live_locations_on_session_end() from public, anon, authenticated;

create trigger sessions_zz_clear_live_locations
  after update of status on public.sessions
  for each row
  execute function public.clear_live_locations_on_session_end();

-- ============================================================================
-- 4. LIVE LOCATION WRITE RPCs & AUTHORIZED ACTIVE ROSTER RPC
-- ============================================================================
create function public.upsert_live_location(
  p_session_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy_m double precision,
  p_heading_deg double precision default null,
  p_speed_mps double precision default null,
  p_fix_recorded_at timestamptz default now(),
  p_is_off_route boolean default false,
  p_is_behind boolean default false,
  p_is_stationary boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_pt_geom extensions.geometry;
  v_pt_geog extensions.geography;
  v_route_geom extensions.geography;
  v_route_dist_m integer;
  v_progress_m double precision := null;
  v_off_route_m double precision := null;
  v_prev_updated timestamptz;
  v_fix_ts timestamptz;
  v_heading double precision := p_heading_deg;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  if not public.is_authorized_live_session_member(p_session_id) then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  if p_lat is null or p_lng is null or p_accuracy_m is null
     or not (p_lat between -90 and 90)
     or not (p_lng between -180 and 180)
     or not (p_accuracy_m between 0 and 500) then
    raise exception 'invalid live location reading' using errcode = '22023';
  end if;

  if v_heading is not null then
    if v_heading = 'NaN'::double precision or v_heading = 'Infinity'::double precision or v_heading = '-Infinity'::double precision then
      raise exception 'invalid heading' using errcode = '22023';
    end if;
    -- Normalize 360.0 -> 0.0 safely
    v_heading := mod(mod(v_heading::numeric, 360) + 360, 360)::double precision;
  end if;

  if p_speed_mps is not null and not (p_speed_mps between 0 and 120) then
    raise exception 'invalid speed reading' using errcode = '22023';
  end if;

  v_fix_ts := coalesce(p_fix_recorded_at, now());
  if now() - v_fix_ts > interval '30 seconds' or v_fix_ts - now() > interval '10 seconds' then
    raise exception 'stale or future GPS fix rejected' using errcode = '22023';
  end if;

  -- Server-side rate throttle to keep Realtime fan-out scalable (min 800 ms between writes per user)
  select updated_at into v_prev_updated
    from public.session_live_locations
   where session_id = p_session_id and user_id = v_uid;

  if v_prev_updated is not null and pg_catalog.clock_timestamp() - v_prev_updated < interval '800 milliseconds' then
    return pg_catalog.jsonb_build_object(
      'accepted', false,
      'throttled', true,
      'updated_at', v_prev_updated
    );
  end if;

  -- Compute authoritative PostGIS route progress and off-route distance if session has a linked route
  select r.geometry, r.distance_m
    into v_route_geom, v_route_dist_m
    from public.routes r
   where r.session_id = p_session_id
   limit 1;

  if v_route_geom is not null and v_route_dist_m is not null and v_route_dist_m > 0 then
    v_pt_geom := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326);
    v_pt_geog := v_pt_geom::extensions.geography;
    v_off_route_m := round(extensions.st_distance(v_route_geom, v_pt_geog)::numeric, 1)::double precision;
    v_progress_m := round((extensions.st_linelocatepoint(v_route_geom::extensions.geometry, v_pt_geom) * v_route_dist_m)::numeric, 1)::double precision;
  end if;

  insert into public.session_live_locations (
    session_id,
    user_id,
    is_sharing,
    lat,
    lng,
    accuracy_m,
    heading_deg,
    speed_mps,
    route_progress_m,
    off_route_distance_m,
    is_off_route,
    is_behind,
    is_stationary,
    fix_recorded_at,
    updated_at
  ) values (
    p_session_id,
    v_uid,
    true,
    p_lat,
    p_lng,
    round(p_accuracy_m::numeric, 1)::double precision,
    v_heading,
    case when p_speed_mps is not null then round(p_speed_mps::numeric, 2)::double precision else null end,
    v_progress_m,
    v_off_route_m,
    coalesce(p_is_off_route, false),
    coalesce(p_is_behind, false),
    coalesce(p_is_stationary, false),
    v_fix_ts,
    pg_catalog.clock_timestamp()
  )
  on conflict (session_id, user_id) do update set
    is_sharing = true,
    lat = excluded.lat,
    lng = excluded.lng,
    accuracy_m = excluded.accuracy_m,
    heading_deg = excluded.heading_deg,
    speed_mps = excluded.speed_mps,
    route_progress_m = excluded.route_progress_m,
    off_route_distance_m = excluded.off_route_distance_m,
    is_off_route = excluded.is_off_route,
    is_behind = excluded.is_behind,
    is_stationary = excluded.is_stationary,
    fix_recorded_at = excluded.fix_recorded_at,
    updated_at = excluded.updated_at;

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'throttled', false,
    'route_progress_m', v_progress_m,
    'off_route_distance_m', v_off_route_m,
    'updated_at', pg_catalog.clock_timestamp()
  );
end $$;

create function public.stop_live_location(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  delete from public.session_live_locations
   where session_id = p_session_id
     and user_id = auth.uid();
end $$;

-- Authorized active-session roster with Garage vehicle snapshot + live location state.
-- Returns NULL for outsiders, pending requesters, removed/left users, and expired/ended sessions.
create function public.get_session_roster(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  s record;
  v_organizer jsonb;
  v_participants jsonb;
begin
  if not public.is_authorized_live_session_member(p_session_id) then
    return null;
  end if;

  select id, organizer_id, status, ends_at, session_kind into s
    from public.sessions
   where id = p_session_id;

  select pg_catalog.jsonb_build_object(
    'user_id', u.id,
    'role', 'organizer',
    'username', u.username,
    'alias', u.alias,
    'verification_level', u.verification_level,
    'is_me', (u.id = v_uid),
    'vehicle_snapshot', null,
    'is_sharing', (ll.user_id is not null and ll.is_sharing),
    'live_location', case when ll.user_id is not null and ll.is_sharing then
      pg_catalog.jsonb_build_object(
        'lat', ll.lat,
        'lng', ll.lng,
        'accuracy_m', ll.accuracy_m,
        'heading_deg', ll.heading_deg,
        'speed_mps', ll.speed_mps,
        'route_progress_m', ll.route_progress_m,
        'off_route_distance_m', ll.off_route_distance_m,
        'is_off_route', ll.is_off_route,
        'is_behind', ll.is_behind,
        'is_stationary', ll.is_stationary,
        'fix_recorded_at', ll.fix_recorded_at,
        'updated_at', ll.updated_at
      )
    else null end
  ) into v_organizer
  from public.profiles_public u
  left join public.session_live_locations ll
    on ll.session_id = s.id and ll.user_id = u.id
  where u.id = s.organizer_id;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'participant_id', sp.id,
        'user_id', sp.user_id,
        'role', 'participant',
        'username', u.username,
        'alias', u.alias,
        'verification_level', u.verification_level,
        'joined_at', sp.joined_at,
        'is_me', (sp.user_id = v_uid),
        'arrival_verified', (a.participant_id is not null),
        'vehicle_id', sp.vehicle_id,
        'vehicle_snapshot', sp.vehicle_snapshot,
        'is_sharing', (ll.user_id is not null and ll.is_sharing),
        'live_location', case when ll.user_id is not null and ll.is_sharing then
          pg_catalog.jsonb_build_object(
            'lat', ll.lat,
            'lng', ll.lng,
            'accuracy_m', ll.accuracy_m,
            'heading_deg', ll.heading_deg,
            'speed_mps', ll.speed_mps,
            'route_progress_m', ll.route_progress_m,
            'off_route_distance_m', ll.off_route_distance_m,
            'is_off_route', ll.is_off_route,
            'is_behind', ll.is_behind,
            'is_stationary', ll.is_stationary,
            'fix_recorded_at', ll.fix_recorded_at,
            'updated_at', ll.updated_at
          )
        else null end
      )
      order by (ll.user_id is not null and ll.is_sharing) desc, sp.joined_at asc, sp.id asc
    ),
    '[]'::pg_catalog.jsonb
  ) into v_participants
  from public.session_participants sp
  join public.profiles_public u on u.id = sp.user_id
  left join public.session_arrivals a on a.participant_id = sp.id
  left join public.session_live_locations ll on ll.session_id = sp.session_id and ll.user_id = sp.user_id
  where sp.session_id = s.id and sp.status = 'active';

  return pg_catalog.jsonb_build_object(
    'session_id', s.id,
    'status', s.status,
    'session_kind', s.session_kind,
    'ends_at', s.ends_at,
    'server_now', pg_catalog.now(),
    'is_organizer', (s.organizer_id = v_uid),
    'organizer', v_organizer,
    'participants', v_participants
  );
end $$;

-- ============================================================================
-- 5. ROUTE MONITORING ALERTS & ORGANIZER NOTIFICATION DEDUPLICATION
-- ============================================================================
alter type public.session_notification_kind add value if not exists 'participant_off_route';
alter type public.session_notification_kind add value if not exists 'participant_behind';

alter table public.session_notifications
  add column subject_user_id uuid,
  add column metadata jsonb;

create table public.session_route_alerts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  participant_user_id uuid not null,
  alert_kind text not null check (alert_kind in ('off_route', 'behind')),
  distance_m integer not null check (distance_m between 1 and 500000),
  created_at timestamptz not null default now()
);

create index session_route_alerts_dedup_idx
  on public.session_route_alerts (session_id, participant_user_id, alert_kind, created_at desc);

alter table public.session_route_alerts enable row level security;
revoke all on public.session_route_alerts from public, anon, authenticated;

-- Reports a verified off-route or behind alert to the session organizer with server-side cooldown deduplication.
-- Never stores raw coordinates in notifications or alert records.
create function public.report_session_route_alert(
  p_session_id uuid,
  p_participant_user_id uuid,
  p_alert_kind text,
  p_distance_m integer,
  p_cooldown_seconds integer default 180
) returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  s record;
  v_username text;
  v_cooldown integer;
  v_last_at timestamptz;
  v_notif_kind public.session_notification_kind;
  v_alert_id uuid;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not public.is_authorized_live_session_member(p_session_id) then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if p_alert_kind not in ('off_route', 'behind') then
    raise exception 'invalid route alert kind' using errcode = '22023';
  end if;
  if p_distance_m is null or not (p_distance_m between 1 and 500000) then
    raise exception 'invalid route alert distance' using errcode = '22023';
  end if;

  select id, organizer_id, status, ends_at into s
    from public.sessions
   where id = p_session_id;

  if s.status <> 'in_progress' or s.ends_at <= now() then
    raise exception 'route alerts are only recorded while session is in progress' using errcode = '23514';
  end if;

  -- Target must be an active sharing participant with a fresh fix (never alert on disconnected/stale users)
  perform 1
    from public.session_participants sp
    join public.session_live_locations ll
      on ll.session_id = sp.session_id and ll.user_id = sp.user_id
   where sp.session_id = p_session_id
     and sp.user_id = p_participant_user_id
     and sp.status = 'active'
     and ll.is_sharing = true
     and ll.is_stationary = false
     and now() - ll.fix_recorded_at <= interval '30 seconds';
  if not found then
    return pg_catalog.jsonb_build_object('sent', false, 'reason', 'participant_not_actively_moving');
  end if;

  v_cooldown := greatest(60, least(900, coalesce(p_cooldown_seconds, 180)));

  -- Serialize cooldown deduplication per (session, participant, alert_kind)
  perform pg_advisory_xact_lock(
    hashtextextended('route_alert:' || p_session_id::text || ':' || p_participant_user_id::text || ':' || p_alert_kind, 0)
  );

  select created_at into v_last_at
    from public.session_route_alerts
   where session_id = p_session_id
     and participant_user_id = p_participant_user_id
     and alert_kind = p_alert_kind
   order by created_at desc
   limit 1;

  if v_last_at is not null and now() - v_last_at < make_interval(secs => v_cooldown) then
    return pg_catalog.jsonb_build_object(
      'sent', false,
      'reason', 'cooldown_active',
      'next_allowed_at', v_last_at + make_interval(secs => v_cooldown)
    );
  end if;

  select coalesce(alias, username) into v_username
    from public.profiles_public
   where id = p_participant_user_id;

  insert into public.session_route_alerts (session_id, participant_user_id, alert_kind, distance_m)
  values (p_session_id, p_participant_user_id, p_alert_kind, p_distance_m)
  returning id into v_alert_id;

  v_notif_kind := case p_alert_kind
    when 'off_route' then 'participant_off_route'::public.session_notification_kind
    else 'participant_behind'::public.session_notification_kind
  end;

  insert into public.session_notifications (recipient_id, session_id, kind, subject_user_id, metadata)
  values (
    s.organizer_id,
    p_session_id,
    v_notif_kind,
    p_participant_user_id,
    pg_catalog.jsonb_build_object(
      'participant_name', coalesce(v_username, 'Peserta'),
      'distance_m', p_distance_m,
      'alert_id', v_alert_id
    )
  );

  return pg_catalog.jsonb_build_object(
    'sent', true,
    'alert_id', v_alert_id,
    'kind', v_notif_kind
  );
end $$;

-- Extended notifications reader preserving legacy list_my_notifications() return signature untouched
create function public.list_my_notifications_v2()
returns table (
  notification_id uuid,
  session_id uuid,
  kind public.session_notification_kind,
  new_deadline timestamptz,
  created_at timestamptz,
  read_at timestamptz,
  session_category public.session_category,
  starts_at timestamptz,
  metadata jsonb
)
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select n.id, n.session_id, n.kind, n.new_deadline, n.created_at, n.read_at, s.category, s.starts_at, n.metadata
    from public.session_notifications n
    join public.sessions s on s.id = n.session_id
   where n.recipient_id = auth.uid()
   order by n.created_at desc, n.id
   limit 100
$$;

revoke all on function
  public.upsert_live_location(uuid, double precision, double precision, double precision, double precision, double precision, timestamptz, boolean, boolean, boolean),
  public.stop_live_location(uuid),
  public.get_session_roster(uuid),
  public.report_session_route_alert(uuid, uuid, text, integer, integer),
  public.list_my_notifications_v2()
from public, anon;

grant execute on function
  public.upsert_live_location(uuid, double precision, double precision, double precision, double precision, double precision, timestamptz, boolean, boolean, boolean),
  public.stop_live_location(uuid),
  public.get_session_roster(uuid),
  public.report_session_route_alert(uuid, uuid, text, integer, integer),
  public.list_my_notifications_v2()
to authenticated;
