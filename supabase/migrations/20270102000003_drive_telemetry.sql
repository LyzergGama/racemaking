-- Milestone: Drive Telemetry & Owner-Private Drive History (ADR 0003 revision, ADR 0022).
-- Strictly separate from Phase 8 closed-circuit RACE timing (race_runs, race_laps, race_session_configs).
-- Forward-only migration:
--   * Strictly owner-private RLS (user_id = auth.uid()); zero public or cross-user access.
--   * Zero direct client writes; validated SECURITY DEFINER RPCs enforce physical bounds & caps.
--   * Stores only user-triggered finished/interrupted drive summaries and simplified owner-private route path.

create table public.drive_recordings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  session_id uuid references public.sessions (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  vehicle_snapshot jsonb,
  title text not null,
  status text not null check (status in ('finished', 'interrupted')),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  duration_ms integer not null,
  paused_ms integer not null default 0,
  distance_m integer not null,
  avg_speed_kmh double precision,
  top_speed_kmh double precision,
  zero_to_hundred_ms integer,
  best_100m_ms integer,
  best_200m_ms integer,
  best_400m_ms integer,
  best_1000m_ms integer,
  max_lean_left_deg double precision,
  max_lean_right_deg double precision,
  lean_estimation_method text not null default 'unavailable'
    check (lean_estimation_method in ('gps_imu_fused', 'gps_kinematic_estimate', 'unavailable')),
  gps_sample_count integer not null default 0,
  valid_sample_count integer not null default 0,
  rejected_sample_count integer not null default 0,
  imu_supported boolean not null default false,
  imu_permission_granted boolean not null default false,
  interruption_reason text,
  quality_notes text[] not null default '{}',
  route_geometry extensions.geometry(LineString, 4326),
  created_at timestamptz not null default now(),
  constraint drive_title_length check (char_length(title) between 1 and 120),
  constraint drive_time_order check (ended_at >= started_at),
  constraint drive_duration_range check (duration_ms between 0 and 86400000),
  constraint drive_paused_range check (paused_ms between 0 and 86400000),
  constraint drive_distance_range check (distance_m between 0 and 2000000),
  constraint drive_avg_speed_range check (avg_speed_kmh is null or (avg_speed_kmh >= 0 and avg_speed_kmh <= 380)),
  constraint drive_top_speed_range check (top_speed_kmh is null or (top_speed_kmh >= 0 and top_speed_kmh <= 400)),
  constraint drive_0_100_range check (zero_to_hundred_ms is null or zero_to_hundred_ms between 1500 and 120000),
  constraint drive_100m_range check (best_100m_ms is null or best_100m_ms between 2000 and 120000),
  constraint drive_200m_range check (best_200m_ms is null or best_200m_ms between 3500 and 240000),
  constraint drive_400m_range check (best_400m_ms is null or best_400m_ms between 6000 and 480000),
  constraint drive_1000m_range check (best_1000m_ms is null or best_1000m_ms between 12000 and 1200000),
  constraint drive_lean_left_range check (max_lean_left_deg is null or (max_lean_left_deg >= 0 and max_lean_left_deg <= 65)),
  constraint drive_lean_right_range check (max_lean_right_deg is null or (max_lean_right_deg >= 0 and max_lean_right_deg <= 65)),
  constraint drive_samples_nonneg check (gps_sample_count >= 0 and valid_sample_count >= 0 and rejected_sample_count >= 0),
  constraint drive_interruption_length check (interruption_reason is null or char_length(interruption_reason) <= 120)
);

create index drive_recordings_user_created_idx
  on public.drive_recordings (user_id, created_at desc);

alter table public.drive_recordings enable row level security;
revoke all on public.drive_recordings from public, anon, authenticated;

-- Strict owner-only RLS; all client access goes through SECURITY DEFINER RPCs below.
create policy drive_recordings_owner_only on public.drive_recordings
  for select to authenticated
  using (user_id = auth.uid());

-- Save a user-finished (or explicitly interrupted) drive recording summary
create function public.save_drive_recording(p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_title text;
  v_status text;
  v_started_at timestamptz;
  v_ended_at timestamptz;
  v_duration_ms integer;
  v_paused_ms integer;
  v_distance_m integer;
  v_vehicle_id uuid;
  v_session_id uuid;
  v_vehicle public.vehicles;
  v_vehicle_snap jsonb := null;
  v_route_geom extensions.geometry := null;
  v_route_json jsonb;
  v_notes text[] := '{}';
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid drive payload' using errcode = '22023';
  end if;

  v_title := pg_catalog.btrim(coalesce(p_payload ->> 'title', ''));
  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 120 then
    raise exception 'drive title must be 1 to 120 characters' using errcode = '22023';
  end if;

  v_status := coalesce(p_payload ->> 'status', 'finished');
  if v_status not in ('finished', 'interrupted') then
    raise exception 'invalid drive status' using errcode = '22023';
  end if;

  v_started_at := (p_payload ->> 'started_at')::timestamptz;
  v_ended_at := (p_payload ->> 'ended_at')::timestamptz;
  if v_started_at is null or v_ended_at is null or v_ended_at < v_started_at then
    raise exception 'invalid drive timestamps' using errcode = '22023';
  end if;

  v_duration_ms := coalesce((p_payload ->> 'duration_ms')::integer, 0);
  v_paused_ms := coalesce((p_payload ->> 'paused_ms')::integer, 0);
  v_distance_m := coalesce((p_payload ->> 'distance_m')::integer, 0);

  if p_payload ->> 'vehicle_id' is not null and p_payload ->> 'vehicle_id' <> '' then
    v_vehicle_id := (p_payload ->> 'vehicle_id')::uuid;
    select * into v_vehicle from public.vehicles where id = v_vehicle_id and owner_id = v_uid;
    if found then
      v_vehicle_snap := public.build_vehicle_snapshot(v_vehicle);
    else
      v_vehicle_id := null;
    end if;
  end if;

  if p_payload ->> 'session_id' is not null and p_payload ->> 'session_id' <> '' then
    v_session_id := (p_payload ->> 'session_id')::uuid;
    -- Only attach session_id if user is organizer or participant of that session (prevents probing)
    if not exists (
      select 1 from public.sessions s
      where s.id = v_session_id
        and (s.organizer_id = v_uid or exists (
          select 1 from public.session_participants sp where sp.session_id = s.id and sp.user_id = v_uid
        ))
    ) then
      v_session_id := null;
    end if;
  end if;

  v_route_json := p_payload -> 'route_geometry';
  if v_route_json is not null and pg_catalog.jsonb_typeof(v_route_json) = 'object' then
    if v_route_json ->> 'type' <> 'LineString' then
      raise exception 'route geometry must be a LineString' using errcode = '22023';
    end if;
    v_route_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(v_route_json::text), 4326);
    if not extensions.st_isvalid(v_route_geom) or extensions.st_npoints(v_route_geom) < 2 or extensions.st_npoints(v_route_geom) > 300 then
      raise exception 'route geometry must have 2 to 300 valid points' using errcode = '22023';
    end if;
  end if;

  if p_payload -> 'quality_notes' is not null and pg_catalog.jsonb_typeof(p_payload -> 'quality_notes') = 'array' then
    select coalesce(array_agg(left(elem, 120)), '{}')
      into v_notes
      from (
        select jsonb_array_elements_text(p_payload -> 'quality_notes') as elem
        limit 20
      ) q;
  end if;

  -- Serialize per-user storage cap (500 saved drives)
  perform pg_advisory_xact_lock(hashtextextended('drive_recordings:' || v_uid::text, 0));
  if (select count(*) from public.drive_recordings where user_id = v_uid) >= 500 then
    raise exception 'drive history limit reached' using errcode = '23514';
  end if;

  insert into public.drive_recordings (
    user_id,
    session_id,
    vehicle_id,
    vehicle_snapshot,
    title,
    status,
    started_at,
    ended_at,
    duration_ms,
    paused_ms,
    distance_m,
    avg_speed_kmh,
    top_speed_kmh,
    zero_to_hundred_ms,
    best_100m_ms,
    best_200m_ms,
    best_400m_ms,
    best_1000m_ms,
    max_lean_left_deg,
    max_lean_right_deg,
    lean_estimation_method,
    gps_sample_count,
    valid_sample_count,
    rejected_sample_count,
    imu_supported,
    imu_permission_granted,
    interruption_reason,
    quality_notes,
    route_geometry
  ) values (
    v_uid,
    v_session_id,
    v_vehicle_id,
    v_vehicle_snap,
    v_title,
    v_status,
    v_started_at,
    v_ended_at,
    v_duration_ms,
    v_paused_ms,
    v_distance_m,
    (p_payload ->> 'avg_speed_kmh')::double precision,
    (p_payload ->> 'top_speed_kmh')::double precision,
    (p_payload ->> 'zero_to_hundred_ms')::integer,
    (p_payload ->> 'best_100m_ms')::integer,
    (p_payload ->> 'best_200m_ms')::integer,
    (p_payload ->> 'best_400m_ms')::integer,
    (p_payload ->> 'best_1000m_ms')::integer,
    (p_payload ->> 'max_lean_left_deg')::double precision,
    (p_payload ->> 'max_lean_right_deg')::double precision,
    coalesce(p_payload ->> 'lean_estimation_method', 'unavailable'),
    coalesce((p_payload ->> 'gps_sample_count')::integer, 0),
    coalesce((p_payload ->> 'valid_sample_count')::integer, 0),
    coalesce((p_payload ->> 'rejected_sample_count')::integer, 0),
    coalesce((p_payload ->> 'imu_supported')::boolean, false),
    coalesce((p_payload ->> 'imu_permission_granted')::boolean, false),
    left(p_payload ->> 'interruption_reason', 120),
    v_notes,
    v_route_geom
  )
  returning id into v_id;

  return v_id;
end $$;

create function public.list_my_drives(p_limit integer default 50)
returns jsonb
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', d.id,
        'title', d.title,
        'status', d.status,
        'started_at', d.started_at,
        'ended_at', d.ended_at,
        'duration_ms', d.duration_ms,
        'paused_ms', d.paused_ms,
        'distance_m', d.distance_m,
        'avg_speed_kmh', d.avg_speed_kmh,
        'top_speed_kmh', d.top_speed_kmh,
        'zero_to_hundred_ms', d.zero_to_hundred_ms,
        'best_100m_ms', d.best_100m_ms,
        'best_200m_ms', d.best_200m_ms,
        'best_400m_ms', d.best_400m_ms,
        'best_1000m_ms', d.best_1000m_ms,
        'max_lean_left_deg', d.max_lean_left_deg,
        'max_lean_right_deg', d.max_lean_right_deg,
        'lean_estimation_method', d.lean_estimation_method,
        'vehicle_snapshot', d.vehicle_snapshot,
        'has_route_geometry', (d.route_geometry is not null),
        'created_at', d.created_at
      )
      order by d.started_at desc, d.id desc
    ),
    '[]'::pg_catalog.jsonb
  )
  from (
    select *
      from public.drive_recordings
     where user_id = auth.uid()
     order by started_at desc, id desc
     limit greatest(1, least(100, coalesce(p_limit, 50)))
  ) d
$$;

create function public.get_my_drive(p_drive_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select pg_catalog.jsonb_build_object(
    'id', d.id,
    'session_id', d.session_id,
    'vehicle_id', d.vehicle_id,
    'vehicle_snapshot', d.vehicle_snapshot,
    'title', d.title,
    'status', d.status,
    'started_at', d.started_at,
    'ended_at', d.ended_at,
    'duration_ms', d.duration_ms,
    'paused_ms', d.paused_ms,
    'distance_m', d.distance_m,
    'avg_speed_kmh', d.avg_speed_kmh,
    'top_speed_kmh', d.top_speed_kmh,
    'zero_to_hundred_ms', d.zero_to_hundred_ms,
    'best_100m_ms', d.best_100m_ms,
    'best_200m_ms', d.best_200m_ms,
    'best_400m_ms', d.best_400m_ms,
    'best_1000m_ms', d.best_1000m_ms,
    'max_lean_left_deg', d.max_lean_left_deg,
    'max_lean_right_deg', d.max_lean_right_deg,
    'lean_estimation_method', d.lean_estimation_method,
    'gps_sample_count', d.gps_sample_count,
    'valid_sample_count', d.valid_sample_count,
    'rejected_sample_count', d.rejected_sample_count,
    'imu_supported', d.imu_supported,
    'imu_permission_granted', d.imu_permission_granted,
    'interruption_reason', d.interruption_reason,
    'quality_notes', d.quality_notes,
    'route_geometry', case when d.route_geometry is not null then extensions.st_asgeojson(d.route_geometry)::pg_catalog.jsonb else null end,
    'created_at', d.created_at
  )
  from public.drive_recordings d
  where d.id = p_drive_id
    and d.user_id = auth.uid()
    and auth.uid() is not null
$$;

create function public.delete_my_drive(p_drive_id uuid)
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
  delete from public.drive_recordings
   where id = p_drive_id
     and user_id = auth.uid();
  if not found then
    raise exception 'drive not found' using errcode = 'P0002';
  end if;
end $$;

revoke all on function
  public.save_drive_recording(jsonb),
  public.list_my_drives(integer),
  public.get_my_drive(uuid),
  public.delete_my_drive(uuid)
from public, anon;

grant execute on function
  public.save_drive_recording(jsonb),
  public.list_my_drives(integer),
  public.get_my_drive(uuid),
  public.delete_my_drive(uuid)
to authenticated;
