-- Phase 8 / M8-2: RACE timing persistence, RLS, PostGIS crossing/validation engine, and authoritative RPCs (ADR 0019).
-- Forward-only. No committed migration is edited; existing RLS, arrival, discovery and strict ends_at expiry stay untouched.
-- Zero raw GPS coordinates are ever stored in any table.

-- ------------------------------------------------------------------ 1. enums & tables
create type public.race_run_status as enum ('armed', 'running', 'finished', 'aborted');
create type public.race_lap_validation_status as enum ('valid', 'rejected');
create type public.race_verification_tier as enum ('web_unverified');
create type public.race_moderation_status as enum ('none', 'disputed', 'revoked');
create type public.race_lap_audit_action as enum (
  'run_started',
  'run_finished',
  'lap_submitted',
  'lap_idempotent_replay',
  'run_frozen_membership_ended',
  'moderation_updated'
);

create table public.race_runs (
  id uuid primary key default gen_random_uuid(),
  config_id uuid not null references public.race_session_configs (id) on delete restrict,
  session_id uuid references public.sessions (id) on delete set null,
  participant_id uuid references public.session_participants (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  vehicle_kind public.vehicle_kind,
  vehicle_label text,
  capture_source text not null default 'web_browser',
  verification_tier public.race_verification_tier not null default 'web_unverified',
  status public.race_run_status not null default 'armed',
  armed_at timestamptz not null default now(),
  first_crossing_at timestamptz,
  ended_at timestamptz,
  frozen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint race_runs_capture_source_valid check (capture_source in ('web_browser')),
  constraint race_runs_vehicle_label_len check (vehicle_label is null or char_length(vehicle_label) between 1 and 120),
  constraint race_runs_ended_consistent check ((status in ('finished', 'aborted')) = (ended_at is not null))
);

create index race_runs_user_armed_idx on public.race_runs (user_id, armed_at desc);
create index race_runs_config_user_idx on public.race_runs (config_id, user_id);
create index race_runs_session_user_idx on public.race_runs (session_id, user_id) where session_id is not null;
create trigger race_runs_set_updated_at before update on public.race_runs for each row execute function public.set_updated_at();

create table public.race_laps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.race_runs (id) on delete cascade,
  config_id uuid not null references public.race_session_configs (id) on delete restrict,
  session_id uuid references public.sessions (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  idempotency_key uuid not null,
  lap_number integer not null,
  server_lap_ms integer not null,
  lap_started_at timestamptz not null,
  lap_ended_at timestamptz not null,
  validation_status public.race_lap_validation_status not null,
  verification_tier public.race_verification_tier not null default 'web_unverified',
  moderation_status public.race_moderation_status not null default 'none',
  rejection_reasons text[] not null default '{}',
  -- Scalar telemetry summary ONLY. Raw GPS coordinates are validated in-memory and discarded immediately.
  fix_count integer not null,
  median_accuracy_m double precision not null,
  gate_accuracy_m double precision,
  max_gap_ms integer not null,
  corridor_pct double precision not null,
  measured_distance_m double precision not null,
  quarters_reached smallint not null,
  max_implied_speed_mps double precision not null,
  max_implied_accel_mps2 double precision not null,
  motion_summary jsonb,
  trace_sha256 text not null,
  received_at timestamptz not null default now(),
  constraint race_laps_idempotent unique (run_id, idempotency_key),
  constraint race_laps_order_unique unique (run_id, lap_number),
  constraint race_laps_lap_num_range check (lap_number between 1 and 120),
  constraint race_laps_ms_range check (server_lap_ms > 0 and server_lap_ms <= 86400000),
  constraint race_laps_time_order check (lap_ended_at > lap_started_at),
  constraint race_laps_fix_count_cap check (fix_count between 2 and 600),
  constraint race_laps_accuracy_nonneg check (median_accuracy_m >= 0 and (gate_accuracy_m is null or gate_accuracy_m >= 0)),
  constraint race_laps_gap_nonneg check (max_gap_ms >= 0),
  constraint race_laps_corridor_range check (corridor_pct between 0 and 100),
  constraint race_laps_distance_nonneg check (measured_distance_m >= 0),
  constraint race_laps_quarters_range check (quarters_reached between 0 and 3),
  constraint race_laps_valid_reasons_consistent check ((validation_status = 'valid') = (cardinality(rejection_reasons) = 0)),
  constraint race_laps_motion_object check (motion_summary is null or jsonb_typeof(motion_summary) = 'object')
);

create index race_laps_user_received_idx on public.race_laps (user_id, received_at desc);
create index race_laps_config_ranking_idx on public.race_laps (config_id, validation_status, moderation_status, server_lap_ms asc);
create index race_laps_config_trace_idx on public.race_laps (config_id, trace_sha256);
create index race_laps_session_user_idx on public.race_laps (session_id, user_id) where session_id is not null;

-- Append-only operational audit. Zero PII and no FK to profiles or sessions so account deletion never fails.
create table public.race_lap_audit (
  id bigint generated always as identity primary key,
  config_id uuid,
  run_id uuid,
  lap_id uuid,
  action public.race_lap_audit_action not null,
  validation_status public.race_lap_validation_status,
  verification_tier public.race_verification_tier,
  rejection_reasons text[],
  server_lap_ms integer,
  trace_sha256 text,
  created_at timestamptz not null default now()
);

create index race_lap_audit_config_idx on public.race_lap_audit (config_id, created_at desc);
create index race_lap_audit_run_idx on public.race_lap_audit (run_id, created_at desc);

-- Default-deny RLS and zero direct client table grants on all timing tables.
alter table public.race_runs enable row level security;
alter table public.race_laps enable row level security;
alter table public.race_lap_audit enable row level security;
revoke all on public.race_runs, public.race_laps, public.race_lap_audit from public, anon, authenticated;

-- ------------------------------------------------------------------ 2. integrity triggers
create function public.race_lap_audit_append_only_guard() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'race_lap_audit is append-only' using errcode = '23514';
end $$;
revoke all on function public.race_lap_audit_append_only_guard() from public, anon, authenticated;

create trigger race_lap_audit_append_only
  before update or delete on public.race_lap_audit
  for each row execute function public.race_lap_audit_append_only_guard();

-- Freeze any open run immediately when a participant leaves or is removed mid-session (ADR 0019 §7).
create function public.race_runs_freeze_on_membership_end() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    update public.race_runs
       set frozen_at = coalesce(frozen_at, now()),
           ended_at = coalesce(ended_at, now()),
           status = case
             when first_crossing_at is null
                  and not exists (select 1 from public.race_laps l where l.run_id = public.race_runs.id)
               then 'aborted'::public.race_run_status
             else 'finished'::public.race_run_status
           end
     where session_id = new.session_id
       and user_id = new.user_id
       and status in ('armed', 'running')
    returning id, config_id
  loop
    insert into public.race_lap_audit (config_id, run_id, action)
      values (r.config_id, r.id, 'run_frozen_membership_ended');
  end loop;
  return null;
end $$;
revoke all on function public.race_runs_freeze_on_membership_end() from public, anon, authenticated;

create trigger session_participants_zz_freeze_race_runs
  after update of status on public.session_participants
  for each row
  when (old.status = 'active' and new.status in ('left', 'removed'))
  execute function public.race_runs_freeze_on_membership_end();

-- Also close open runs when a COMPETE session transitions out of in_progress (completed / cancelled / expired).
create function public.race_runs_close_on_session_end() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'in_progress' and new.status in ('completed', 'cancelled', 'expired') then
    update public.race_runs
       set ended_at = coalesce(ended_at, now()),
           status = case
             when first_crossing_at is null
                  and not exists (select 1 from public.race_laps l where l.run_id = public.race_runs.id)
               then 'aborted'::public.race_run_status
             else 'finished'::public.race_run_status
           end
     where session_id = new.id
       and status in ('armed', 'running');
  end if;
  return null;
end $$;
revoke all on function public.race_runs_close_on_session_end() from public, anon, authenticated;

create trigger sessions_zz_close_race_runs
  after update of status on public.sessions
  for each row execute function public.race_runs_close_on_session_end();

-- ------------------------------------------------------------------ 3. deterministic local tangent-plane geometry helpers
-- Matches the TypeScript engine in src/features/timing/engine.ts (R = 6371008.8 m).
create function public.race_segment_intersect_2d(
  p1x double precision, p1y double precision,
  p2x double precision, p2y double precision,
  g1x double precision, g1y double precision,
  g2x double precision, g2y double precision
) returns table (hit boolean, alpha double precision, beta double precision)
language plpgsql
immutable
set search_path = ''
as $$
declare
  rx double precision := p2x - p1x;
  ry double precision := p2y - p1y;
  sx double precision := g2x - g1x;
  sy double precision := g2y - g1y;
  qx double precision := g1x - p1x;
  qy double precision := g1y - p1y;
  denom double precision := rx * sy - ry * sx;
  a double precision;
  b double precision;
  eps constant double precision := 1e-9;
begin
  if abs(denom) < eps then
    return query select false, null::double precision, null::double precision;
    return;
  end if;
  a := (qx * sy - qy * sx) / denom;
  b := (qx * ry - qy * rx) / denom;
  if a >= -eps and a <= 1.0 + eps and b >= -eps and b <= 1.0 + eps then
    return query select true, least(1.0, greatest(0.0, a)), least(1.0, greatest(0.0, b));
  else
    return query select false, null::double precision, null::double precision;
  end if;
end $$;
revoke all on function public.race_segment_intersect_2d(
  double precision, double precision, double precision, double precision,
  double precision, double precision, double precision, double precision
) from public, anon, authenticated;

-- Computes the forward unit tangent vector (dx, dy) of layout at start_finish_line in the gate's local tangent plane,
-- plus the normalized Start/Finish fractional position f_sf along layout (in [0, 1]).
create function public.race_gate_frame(
  p_layout extensions.geometry,
  p_gate extensions.geometry
) returns table (
  origin_lng double precision,
  origin_lat double precision,
  cos_lat double precision,
  g1x double precision, g1y double precision,
  g2x double precision, g2y double precision,
  dir_x double precision, dir_y double precision,
  f_sf double precision
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_r constant double precision := 6371008.8;
  c_rad constant double precision := pi() / 180.0;
  v_g0 extensions.geometry := extensions.st_pointn(p_gate, 1);
  v_g1 extensions.geometry := extensions.st_pointn(p_gate, 2);
  v_o_lng double precision := (extensions.st_x(v_g0) + extensions.st_x(v_g1)) / 2.0;
  v_o_lat double precision := (extensions.st_y(v_g0) + extensions.st_y(v_g1)) / 2.0;
  v_cos double precision := cos(v_o_lat * c_rad);
  v_g1x double precision := (extensions.st_x(v_g0) - v_o_lng) * c_rad * c_r * v_cos;
  v_g1y double precision := (extensions.st_y(v_g0) - v_o_lat) * c_rad * c_r;
  v_g2x double precision := (extensions.st_x(v_g1) - v_o_lng) * c_rad * c_r * v_cos;
  v_g2y double precision := (extensions.st_y(v_g1) - v_o_lat) * c_rad * c_r;
  v_n integer := extensions.st_npoints(p_layout);
  i integer;
  v_a extensions.geometry;
  v_b extensions.geometry;
  v_ax double precision; v_ay double precision;
  v_bx double precision; v_by double precision;
  v_ix record;
  v_vx double precision; v_vy double precision; v_len double precision;
  v_dx double precision := null; v_dy double precision := null;
  v_ix_pt extensions.geometry;
  v_f double precision := 0.0;
begin
  for i in 1..(v_n - 1) loop
    v_a := extensions.st_pointn(p_layout, i);
    v_b := extensions.st_pointn(p_layout, i + 1);
    v_ax := (extensions.st_x(v_a) - v_o_lng) * c_rad * c_r * v_cos;
    v_ay := (extensions.st_y(v_a) - v_o_lat) * c_rad * c_r;
    v_bx := (extensions.st_x(v_b) - v_o_lng) * c_rad * c_r * v_cos;
    v_by := (extensions.st_y(v_b) - v_o_lat) * c_rad * c_r;
    select * into v_ix from public.race_segment_intersect_2d(v_ax, v_ay, v_bx, v_by, v_g1x, v_g1y, v_g2x, v_g2y);
    if v_ix.hit then
      v_vx := v_bx - v_ax;
      v_vy := v_by - v_ay;
      v_len := sqrt(v_vx * v_vx + v_vy * v_vy);
      if v_len > 0 then
        v_dx := v_vx / v_len;
        v_dy := v_vy / v_len;
        v_ix_pt := extensions.st_setsrid(extensions.st_makepoint(
          extensions.st_x(v_a) + v_ix.alpha * (extensions.st_x(v_b) - extensions.st_x(v_a)),
          extensions.st_y(v_a) + v_ix.alpha * (extensions.st_y(v_b) - extensions.st_y(v_a))
        ), 4326);
        v_f := extensions.st_linelocatepoint(p_layout, v_ix_pt);
        exit;
      end if;
    end if;
  end loop;

  if v_dx is null then
    raise exception 'track start_finish_line does not intersect layout' using errcode = '23514';
  end if;

  return query select v_o_lng, v_o_lat, v_cos, v_g1x, v_g1y, v_g2x, v_g2y, v_dx, v_dy, v_f;
end $$;
revoke all on function public.race_gate_frame(extensions.geometry, extensions.geometry) from public, anon, authenticated;

-- ------------------------------------------------------------------ 4. timing RPCs

-- 4.1 High-precision server clock for RTT-midpoint calibration (authenticated only).
create function public.get_timing_clock() returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  return pg_catalog.clock_timestamp();
end $$;
revoke all on function public.get_timing_clock() from public, anon;
grant execute on function public.get_timing_clock() to authenticated;

-- 4.2 Online pre-grid run arming (Decision 1, 2, 3, 6, 7, 9, 10).
create function public.start_race_run(
  p_session_id uuid,
  p_vehicle_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.sessions;
  p public.session_participants;
  cfg public.race_session_configs;
  v public.vehicles;
  v_vkind public.vehicle_kind := null;
  v_vlabel text := null;
  v_run_id uuid;
  v_armed_at timestamptz;
  v_run_count integer;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_session_id is null then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(pg_catalog.hashtextextended('race_run:' || p_session_id::text || ':' || v_uid::text, 0));

  select * into s from public.sessions where id = p_session_id for key share;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  -- Organizers cannot record competitive laps through their organizer identity (Decision 3).
  if s.organizer_id = v_uid then
    raise exception 'organizers cannot time laps in their own session' using errcode = '23514';
  end if;

  -- Must be an active session participant with verified arrival (Decision 3 & 7).
  select * into p
  from public.session_participants
  where session_id = s.id and user_id = v_uid and status = 'active';
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.session_arrivals a where a.participant_id = p.id) then
    raise exception 'arrival verification is required before timing' using errcode = '23514';
  end if;

  -- COMPETE closed-circuit sessions only, strictly in_progress and before ends_at (Decision 2, 9, 10).
  if public.session_group(s.category) <> 'compete' then
    raise exception 'timing is only available for competitive sessions' using errcode = '23514';
  end if;
  if s.status <> 'in_progress' or now() >= s.ends_at then
    raise exception 'session is not accepting timing runs' using errcode = '23514';
  end if;

  select * into cfg from public.race_session_configs where session_id = s.id;
  if not found then
    raise exception 'race track configuration snapshot missing' using errcode = '23514';
  end if;
  if cfg.layout_kind <> 'closed_circuit' then
    raise exception 'only closed-circuit layouts are supported for lap timing' using errcode = '23514';
  end if;

  -- Optional garage vehicle validation (Decision 6).
  if p_vehicle_id is not null then
    select * into v from public.vehicles where id = p_vehicle_id and owner_id = v_uid;
    if not found then
      raise exception 'vehicle not found' using errcode = 'P0002';
    end if;
    if s.vehicle_kind is not null and v.kind <> s.vehicle_kind then
      raise exception 'vehicle kind does not match this session' using errcode = '23514';
    end if;
    v_vkind := v.kind;
    v_vlabel := left(btrim(v.make || ' ' || v.model || ' (' || v.year::text || ')'), 120);
  end if;

  -- Per-session run cap (ADR 0019 §12: max 10 runs per participant per session).
  select count(*)::integer into v_run_count
  from public.race_runs
  where config_id = cfg.id and user_id = v_uid;
  if v_run_count >= 10 then
    raise exception 'maximum timing runs per session reached' using errcode = '23514';
  end if;

  -- Close any prior still-open run for this participant in the same session so only one run is armed/running.
  update public.race_runs
     set ended_at = coalesce(ended_at, now()),
         status = case
           when first_crossing_at is null
                and not exists (select 1 from public.race_laps l where l.run_id = public.race_runs.id)
             then 'aborted'::public.race_run_status
           else 'finished'::public.race_run_status
         end
   where config_id = cfg.id
     and user_id = v_uid
     and status in ('armed', 'running');

  insert into public.race_runs (
    config_id, session_id, participant_id, user_id,
    vehicle_id, vehicle_kind, vehicle_label,
    capture_source, verification_tier, status, armed_at
  ) values (
    cfg.id, s.id, p.id, v_uid,
    p_vehicle_id, v_vkind, v_vlabel,
    'web_browser', 'web_unverified', 'armed', now()
  )
  returning id, armed_at into v_run_id, v_armed_at;

  insert into public.race_lap_audit (config_id, run_id, action, verification_tier)
    values (cfg.id, v_run_id, 'run_started', 'web_unverified');

  return jsonb_build_object(
    'run_id', v_run_id,
    'config_id', cfg.id,
    'session_id', s.id,
    'armed_at', v_armed_at,
    'vehicle_kind', v_vkind,
    'vehicle_label', v_vlabel,
    'verification_tier', 'web_unverified'
  );
end $$;
revoke all on function public.start_race_run(uuid, uuid) from public, anon;
grant execute on function public.start_race_run(uuid, uuid) to authenticated;

-- 4.3 Finish an owned run explicitly.
create function public.finish_race_run(p_run_id uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.race_runs;
  v_new_status public.race_run_status;
  v_ended timestamptz;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_run_id is null then
    raise exception 'run not found' using errcode = 'P0002';
  end if;

  declare v_sid uuid; begin
    select session_id into v_sid from public.race_runs where id = p_run_id and user_id = v_uid;
    if not found then
      raise exception 'run not found' using errcode = 'P0002';
    end if;
    if v_sid is not null then
      perform 1 from public.sessions where id = v_sid for key share;
    end if;
  end;

  select * into v_run from public.race_runs where id = p_run_id and user_id = v_uid for update;
  if not found then
    raise exception 'run not found' using errcode = 'P0002';
  end if;

  if v_run.status in ('finished', 'aborted') then
    return jsonb_build_object(
      'run_id', v_run.id,
      'status', v_run.status,
      'ended_at', v_run.ended_at
    );
  end if;

  v_ended := now();
  v_new_status := case
    when v_run.first_crossing_at is null
         and not exists (select 1 from public.race_laps l where l.run_id = v_run.id)
      then 'aborted'::public.race_run_status
    else 'finished'::public.race_run_status
  end;

  update public.race_runs
     set status = v_new_status,
         ended_at = v_ended
   where id = v_run.id;

  insert into public.race_lap_audit (config_id, run_id, action, verification_tier)
    values (v_run.config_id, v_run.id, 'run_finished', v_run.verification_tier);

  return jsonb_build_object(
    'run_id', v_run.id,
    'status', v_new_status,
    'ended_at', v_ended
  );
end $$;
revoke all on function public.finish_race_run(uuid) from public, anon;
grant execute on function public.finish_race_run(uuid) to authenticated;

-- 4.4 Authoritative PostGIS lap submission & validation (ADR 0019 §4, §5, §9, §12).
-- Immediately discards all raw GPS coordinates before committing.
create function public.submit_lap_attempt(
  p_run_id uuid,
  p_idempotency_key uuid,
  p_fixes jsonb,
  p_motion_summary jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_r constant double precision := 6371008.8;
  c_rad constant double precision := pi() / 180.0;
  c_max_speed_mps constant double precision := 105.56; -- 380 km/h ceiling
  c_max_accel_mps2 constant double precision := 25.0;  -- sustained longitudinal acceleration ceiling

  v_uid uuid := auth.uid();
  v_run public.race_runs;
  v_cfg public.race_session_configs;
  v_existing public.race_laps;

  v_cutoff_at timestamptz;
  v_effective_cutoff timestamptz;
  v_burst_count integer;
  v_run_lap_count integer;
  v_session_lap_count integer;

  v_fix_count integer;
  v_frame record;

  -- Arrays extracted once from JSONB, strictly ephemeral inside this transaction.
  v_t_mono double precision[];
  v_t_gps double precision[];
  v_lat double precision[];
  v_lng double precision[];
  v_acc double precision[];
  v_x double precision[];
  v_y double precision[];
  v_pts extensions.geometry[];

  i integer;
  v_el jsonb;
  v_tm double precision;
  v_tg double precision;
  v_la double precision;
  v_ln double precision;
  v_ac double precision;

  v_reasons text[] := '{}';
  v_has_non_mono boolean := false;
  v_has_stale boolean := false;
  v_has_reverse boolean := false;
  v_has_poor_gate_acc boolean := false;
  v_has_gap_over_gate boolean := false;
  v_has_outside_boundary boolean := false;
  v_has_implausible_physics boolean := false;

  v_fwd_count integer := 0;
  v_t_cross_start double precision := null;
  v_t_cross_end double precision := null;
  v_last_cross_seg integer := -99;
  v_last_cross_alpha double precision := -1.0;
  v_gate_acc_worst double precision := null;

  v_ix record;
  v_dx double precision;
  v_dy double precision;
  v_seg_len double precision;
  v_dot double precision;
  v_dt_ms double precision;
  v_t_cross double precision;

  v_max_gap_ms integer := 0;
  v_measured_dist double precision := 0.0;
  v_corridor_hits integer := 0;
  v_acc_le_25 integer := 0;
  v_median_acc double precision := 0.0;
  v_corridor_pct double precision := 0.0;

  v_f_pt double precision;
  v_u double precision;
  v_quarter smallint := 0;

  v_prev_speed double precision := null;
  v_prev_dt_s double precision := null;
  v_speed double precision;
  v_accel double precision;
  v_max_speed double precision := 0.0;
  v_max_accel double precision := 0.0;

  v_server_lap_ms integer;
  v_min_lap_ms integer;
  v_lap_started_at timestamptz;
  v_lap_ended_at timestamptz;
  v_trace_raw text := '';
  v_trace_sha256 text;

  v_lap_number integer;
  v_lap_id uuid;
  v_status public.race_lap_validation_status;
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if p_run_id is null or p_idempotency_key is null or p_fixes is null then
    raise exception 'run_id, idempotency_key and fixes are required' using errcode = '22023';
  end if;

  -- O(1) payload-size & fix-count caps BEFORE any PostGIS work (ADR 0019 §12).
  if pg_catalog.jsonb_typeof(p_fixes) <> 'array' then
    raise exception 'fixes must be a JSON array' using errcode = '22023';
  end if;
  if pg_catalog.octet_length(p_fixes::text) > 131072 then
    raise exception 'fixes payload exceeds 128 KB limit' using errcode = '22023';
  end if;
  v_fix_count := pg_catalog.jsonb_array_length(p_fixes);
  if v_fix_count < 2 or v_fix_count > 600 then
    raise exception 'fixes array must contain between 2 and 600 points' using errcode = '22023';
  end if;
  if p_motion_summary is not null then
    if pg_catalog.jsonb_typeof(p_motion_summary) <> 'object' or pg_catalog.octet_length(p_motion_summary::text) > 2048 then
      raise exception 'motion_summary must be a JSON object of at most 2 KB' using errcode = '22023';
    end if;
  end if;

  -- Serialize submissions per user for atomic burst guard, idempotency and lap numbering.
  perform pg_advisory_xact_lock(pg_catalog.hashtextextended('race_submit:' || v_uid::text, 0));

  -- Preserve strict global lock order: sessions (FOR KEY SHARE) -> race_runs (FOR UPDATE) -> race_laps (INSERT).
  -- Prevents deadlocks against transition_session, remove_participant, and leave_session (which lock sessions FOR UPDATE before updating race_runs).
  declare v_run_sid uuid; begin
    select session_id into v_run_sid from public.race_runs where id = p_run_id and user_id = v_uid;
    if not found then
      raise exception 'run not found' using errcode = 'P0002';
    end if;
    if v_run_sid is not null then
      perform 1 from public.sessions where id = v_run_sid for key share;
    end if;
  end;

  select * into v_run from public.race_runs where id = p_run_id and user_id = v_uid for update;
  if not found then
    raise exception 'run not found' using errcode = 'P0002';
  end if;

  -- Idempotent replay returns stored verdict immediately without re-consuming quota.
  select * into v_existing
  from public.race_laps
  where run_id = p_run_id and idempotency_key = p_idempotency_key;
  if found then
    insert into public.race_lap_audit (
      config_id, run_id, lap_id, action, validation_status, verification_tier, rejection_reasons, server_lap_ms, trace_sha256
    ) values (
      v_existing.config_id, v_existing.run_id, v_existing.id, 'lap_idempotent_replay',
      v_existing.validation_status, v_existing.verification_tier, v_existing.rejection_reasons, v_existing.server_lap_ms, v_existing.trace_sha256
    );
    return jsonb_build_object(
      'lap_id', v_existing.id,
      'lap_number', v_existing.lap_number,
      'server_lap_ms', v_existing.server_lap_ms,
      'lap_started_at', v_existing.lap_started_at,
      'lap_ended_at', v_existing.lap_ended_at,
      'validation_status', v_existing.validation_status,
      'verification_tier', v_existing.verification_tier,
      'rejection_reasons', to_jsonb(v_existing.rejection_reasons),
      'idempotent_replay', true
    );
  end if;

  select * into v_cfg from public.race_session_configs where id = v_run.config_id;
  if not found or v_cfg.session_id is null then
    raise exception 'session no longer exists' using errcode = 'P0002';
  end if;
  if v_cfg.layout_kind <> 'closed_circuit' then
    raise exception 'only closed-circuit layouts are supported for lap timing' using errcode = '23514';
  end if;

  -- Cutoff & 30-minute delayed upload window (Decision 10).
  v_cutoff_at := least(coalesce(v_cfg.closed_at, v_cfg.session_ends_at), v_cfg.session_ends_at);
  v_effective_cutoff := case
    when v_run.frozen_at is not null then least(v_cutoff_at, v_run.frozen_at)
    else v_cutoff_at
  end;

  if now() > v_cutoff_at + interval '30 minutes' then
    raise exception 'sync_window_closed' using errcode = '23514';
  end if;

  -- Non-bypassable DB rate & volume caps (ADR 0019 §12).
  select count(*)::integer into v_burst_count
  from public.race_laps
  where user_id = v_uid and received_at >= now() - interval '60 seconds';
  if v_burst_count >= 20 then
    raise exception 'submission rate limit exceeded' using errcode = '23514';
  end if;

  select count(*)::integer into v_run_lap_count from public.race_laps where run_id = p_run_id;
  if v_run_lap_count >= 120 then
    raise exception 'maximum laps per run reached' using errcode = '23514';
  end if;

  select count(*)::integer into v_session_lap_count
  from public.race_laps
  where config_id = v_cfg.id and user_id = v_uid;
  if v_session_lap_count >= 200 then
    raise exception 'maximum laps per session reached' using errcode = '23514';
  end if;

  -- Derive gate tangent plane & forward unit vector from immutable snapshot.
  select * into v_frame from public.race_gate_frame(v_cfg.layout, v_cfg.start_finish_line);

  -- Parse & validate every fix strictly.
  for i in 1..v_fix_count loop
    v_el := p_fixes -> (i - 1);
    if pg_catalog.jsonb_typeof(v_el) <> 'object'
       or pg_catalog.jsonb_typeof(v_el -> 't_mono_ms') <> 'number'
       or pg_catalog.jsonb_typeof(v_el -> 't_gps_ms') <> 'number'
       or pg_catalog.jsonb_typeof(v_el -> 'lat') <> 'number'
       or pg_catalog.jsonb_typeof(v_el -> 'lng') <> 'number'
       or pg_catalog.jsonb_typeof(v_el -> 'acc_m') <> 'number' then
      raise exception 'malformed GPS fix at index %', i - 1 using errcode = '22023';
    end if;

    v_tm := (v_el ->> 't_mono_ms')::double precision;
    v_tg := (v_el ->> 't_gps_ms')::double precision;
    v_la := (v_el ->> 'lat')::double precision;
    v_ln := (v_el ->> 'lng')::double precision;
    v_ac := (v_el ->> 'acc_m')::double precision;

    if not (v_tm >= 0 and v_tm <= 864000000)
       or not (v_tg >= 0)
       or not (v_la between -90 and 90)
       or not (v_ln between -180 and 180)
       or not (v_ac >= 0 and v_ac <= 100000) then
      raise exception 'out-of-range GPS fix at index %', i - 1 using errcode = '22023';
    end if;

    v_t_mono[i] := v_tm;
    v_t_gps[i] := v_tg;
    v_lat[i] := v_la;
    v_lng[i] := v_ln;
    v_acc[i] := v_ac;
    v_x[i] := (v_ln - v_frame.origin_lng) * c_rad * c_r * v_frame.cos_lat;
    v_y[i] := (v_la - v_frame.origin_lat) * c_rad * c_r;
    v_pts[i] := extensions.st_setsrid(extensions.st_makepoint(v_ln, v_la), 4326);

    if v_ac <= 25.0 then
      v_acc_le_25 := v_acc_le_25 + 1;
    end if;

    -- Boundary containment (100% of fixes must lie inside immutable approved venue boundary).
    if not extensions.st_covers(v_cfg.boundary, v_pts[i]) then
      v_has_outside_boundary := true;
    end if;

    -- Corridor adherence (40 m geography buffer around immutable track layout).
    if extensions.st_dwithin(v_pts[i]::extensions.geography, v_cfg.layout::extensions.geography, 40.0) then
      v_corridor_hits := v_corridor_hits + 1;
    end if;

    -- Monotonic quarter progression along closed circuit relative to Start/Finish gate.
    v_f_pt := extensions.st_linelocatepoint(v_cfg.layout, v_pts[i]);
    v_u := case when v_f_pt >= v_frame.f_sf then v_f_pt - v_frame.f_sf else v_f_pt - v_frame.f_sf + 1.0 end;
    if v_quarter = 0 and v_u >= 0.15 and v_u < 0.40 then
      v_quarter := 1;
    elsif v_quarter = 1 and v_u >= 0.40 and v_u < 0.65 then
      v_quarter := 2;
    elsif v_quarter = 2 and v_u >= 0.65 and v_u < 0.90 then
      v_quarter := 3;
    end if;

    v_trace_raw := v_trace_raw || round(v_tm::numeric, 1)::text || ',' || round(v_la::numeric, 6)::text || ',' || round(v_ln::numeric, 6)::text || ';';

    -- Pairwise checks with previous fix.
    if i > 1 then
      v_dt_ms := v_t_mono[i] - v_t_mono[i - 1];
      if v_dt_ms <= 0 then
        v_has_non_mono := true;
      else
        if round(v_dt_ms)::integer > v_max_gap_ms then
          v_max_gap_ms := round(v_dt_ms)::integer;
        end if;
      end if;

      -- Stale/cached fix detection (duplicate coord+gps timestamp, backward gps clock, or > 2000 ms gps vs monotonic divergence).
      if (v_lat[i] = v_lat[i - 1] and v_lng[i] = v_lng[i - 1] and v_t_gps[i] = v_t_gps[i - 1])
         or v_t_gps[i] < v_t_gps[i - 1]
         or abs((v_t_gps[i] - v_t_gps[i - 1]) - v_dt_ms) > 2000.0 then
        v_has_stale := true;
      end if;

      v_dx := v_x[i] - v_x[i - 1];
      v_dy := v_y[i] - v_y[i - 1];
      v_seg_len := sqrt(v_dx * v_dx + v_dy * v_dy);
      v_measured_dist := v_measured_dist + v_seg_len;

      -- Physics ceilings.
      if v_dt_ms > 0 then
        v_speed := v_seg_len / (v_dt_ms / 1000.0);
        if v_speed > v_max_speed then
          v_max_speed := v_speed;
        end if;
        if v_speed > c_max_speed_mps then
          v_has_implausible_physics := true;
        end if;
        if v_prev_speed is not null and (v_prev_dt_s + (v_dt_ms / 1000.0)) >= 1.0 then
          v_accel := abs(v_speed - v_prev_speed) / ((v_prev_dt_s + (v_dt_ms / 1000.0)) / 2.0);
          if v_accel > v_max_accel then
            v_max_accel := v_accel;
          end if;
          if v_accel > c_max_accel_mps2 then
            v_has_implausible_physics := true;
          end if;
        end if;
        v_prev_speed := v_speed;
        v_prev_dt_s := v_dt_ms / 1000.0;
      end if;

      -- Start/Finish gate crossing detection & linear interpolation.
      select * into v_ix
      from public.race_segment_intersect_2d(
        v_x[i - 1], v_y[i - 1], v_x[i], v_y[i],
        v_frame.g1x, v_frame.g1y, v_frame.g2x, v_frame.g2y
      );
      if v_ix.hit and v_seg_len >= 1.0 then
        -- Collapse vertex-touch duplicate across adjacent segments.
        if not (i = v_last_cross_seg + 1 and v_last_cross_alpha > 0.999999 and v_ix.alpha < 0.000001) then
          v_dot := v_dx * v_frame.dir_x + v_dy * v_frame.dir_y;
          if v_dot > 0 then
            v_t_cross := v_t_mono[i - 1] + v_ix.alpha * v_dt_ms;
            v_fwd_count := v_fwd_count + 1;
            if v_t_cross_start is null then
              v_t_cross_start := v_t_cross;
            end if;
            v_t_cross_end := v_t_cross;
            v_last_cross_seg := i;
            v_last_cross_alpha := v_ix.alpha;

            v_gate_acc_worst := greatest(coalesce(v_gate_acc_worst, 0.0), v_acc[i - 1], v_acc[i]);
            if v_acc[i - 1] > 15.0 or v_acc[i] > 15.0 then
              v_has_poor_gate_acc := true;
            end if;
            if v_dt_ms > 3000.0 then
              v_has_gap_over_gate := true;
            end if;
          else
            v_has_reverse := true;
          end if;
        end if;
      end if;
    end if;
  end loop;

  -- Session-scoped trace digest (non-reversible; zero coordinates stored).
  v_trace_sha256 := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_cfg.id::text || ':' || v_trace_raw, 'UTF8')),
    'hex'
  );

  -- Compute median accuracy & corridor coverage.
  select pg_catalog.percentile_cont(0.5) within group (order by a)
    into v_median_acc
  from unnest(v_acc) as a;
  v_corridor_pct := round((100.0 * v_corridor_hits / v_fix_count)::numeric, 2)::double precision;

  -- Determine server-authoritative lap duration and wall timestamps anchored strictly to server armed_at.
  if v_fwd_count >= 2 and v_t_cross_end > v_t_cross_start then
    v_server_lap_ms := greatest(1, round(v_t_cross_end - v_t_cross_start)::integer);
    v_lap_started_at := v_run.armed_at + ((v_t_cross_start / 1000.0) * interval '1 second');
    v_lap_ended_at := v_run.armed_at + ((v_t_cross_end / 1000.0) * interval '1 second');
  else
    v_reasons := array_append(v_reasons, 'missing_start_finish_crossing');
    v_server_lap_ms := greatest(1, round(abs(v_t_mono[v_fix_count] - v_t_mono[1]))::integer);
    v_lap_started_at := v_run.armed_at + ((least(v_t_mono[1], v_t_mono[v_fix_count]) / 1000.0) * interval '1 second');
    v_lap_ended_at := v_lap_started_at + ((v_server_lap_ms / 1000.0) * interval '1 second');
  end if;

  if v_fwd_count > 2 then
    v_reasons := array_append(v_reasons, 'missed_crossing_or_gap');
  end if;
  if v_has_non_mono then
    v_reasons := array_append(v_reasons, 'non_monotonic_timestamps');
  end if;
  if v_has_stale then
    v_reasons := array_append(v_reasons, 'stale_gps_fix');
  end if;
  if v_has_reverse then
    v_reasons := array_append(v_reasons, 'reverse_crossing');
  end if;
  if v_has_outside_boundary then
    v_reasons := array_append(v_reasons, 'outside_venue_boundary');
  end if;
  if v_has_poor_gate_acc then
    v_reasons := array_append(v_reasons, 'poor_gate_accuracy');
  end if;
  if v_median_acc > 25.0 or (v_acc_le_25::double precision / v_fix_count) < 0.90 then
    v_reasons := array_append(v_reasons, 'poor_gps_accuracy');
  end if;
  if v_has_gap_over_gate then
    v_reasons := array_append(v_reasons, 'gap_over_gate');
  end if;
  if v_max_gap_ms > 5000 then
    v_reasons := array_append(v_reasons, 'gps_dropout');
  end if;
  if v_corridor_pct < 95.0 then
    v_reasons := array_append(v_reasons, 'off_track_corridor');
  end if;
  if v_quarter < 3 then
    v_reasons := array_append(v_reasons, 'incomplete_lap_progression');
  end if;
  if v_measured_dist < 0.80 * v_cfg.layout_length_m then
    v_reasons := array_append(v_reasons, 'insufficient_distance');
  end if;

  v_min_lap_ms := greatest(5000, round((0.60 * v_cfg.layout_length_m / c_max_speed_mps) * 1000.0)::integer);
  if v_server_lap_ms < v_min_lap_ms then
    v_reasons := array_append(v_reasons, 'implausible_lap_time');
  end if;
  if v_has_implausible_physics then
    v_reasons := array_append(v_reasons, 'implausible_physics');
  end if;

  -- Session timing window checks (Decision 10).
  if v_lap_started_at < v_cfg.started_at - interval '5 seconds' then
    v_reasons := array_append(v_reasons, 'before_session_start');
  end if;
  if v_lap_ended_at > v_effective_cutoff then
    v_reasons := array_append(v_reasons, 'after_session_cutoff');
  end if;
  if v_lap_ended_at > now() + interval '10 seconds' then
    v_reasons := array_append(v_reasons, 'future_timestamp');
  end if;

  -- Duplicate trace replay protection within same session snapshot.
  if exists (select 1 from public.race_laps l where l.config_id = v_cfg.id and l.trace_sha256 = v_trace_sha256) then
    v_reasons := array_append(v_reasons, 'duplicate_trace');
  end if;

  -- Deduplicate and sort rejection reasons deterministically.
  select coalesce(array_agg(distinct r order by r), '{}') into v_reasons from unnest(v_reasons) as r;
  v_status := case when cardinality(v_reasons) = 0 then 'valid'::public.race_lap_validation_status else 'rejected'::public.race_lap_validation_status end;

  v_lap_number := v_run_lap_count + 1;

  insert into public.race_laps (
    run_id, config_id, session_id, user_id, idempotency_key,
    lap_number, server_lap_ms, lap_started_at, lap_ended_at,
    validation_status, verification_tier, moderation_status, rejection_reasons,
    fix_count, median_accuracy_m, gate_accuracy_m, max_gap_ms,
    corridor_pct, measured_distance_m, quarters_reached,
    max_implied_speed_mps, max_implied_accel_mps2, motion_summary, trace_sha256
  ) values (
    v_run.id, v_cfg.id, v_cfg.session_id, v_uid, p_idempotency_key,
    v_lap_number, v_server_lap_ms, v_lap_started_at, v_lap_ended_at,
    v_status, 'web_unverified', 'none', v_reasons,
    v_fix_count, round(v_median_acc::numeric, 2)::double precision,
    case when v_gate_acc_worst is null then null else round(v_gate_acc_worst::numeric, 2)::double precision end,
    v_max_gap_ms, v_corridor_pct, round(v_measured_dist::numeric, 2)::double precision, v_quarter,
    round(v_max_speed::numeric, 2)::double precision, round(v_max_accel::numeric, 2)::double precision,
    p_motion_summary, v_trace_sha256
  )
  returning id into v_lap_id;

  -- Transition armed -> running on live lap, or aborted -> finished when a delayed offline lap arrives after session close.
  if v_run.status = 'armed' then
    update public.race_runs
       set status = 'running',
           first_crossing_at = coalesce(first_crossing_at, v_lap_started_at)
     where id = v_run.id;
  elsif v_run.status = 'aborted' then
    update public.race_runs
       set status = 'finished',
           first_crossing_at = coalesce(first_crossing_at, v_lap_started_at)
     where id = v_run.id;
  elsif v_run.first_crossing_at is null then
    update public.race_runs
       set first_crossing_at = v_lap_started_at
     where id = v_run.id;
  end if;

  insert into public.race_lap_audit (
    config_id, run_id, lap_id, action, validation_status, verification_tier, rejection_reasons, server_lap_ms, trace_sha256
  ) values (
    v_cfg.id, v_run.id, v_lap_id, 'lap_submitted', v_status, 'web_unverified', v_reasons, v_server_lap_ms, v_trace_sha256
  );

  -- Write-only verdict response (zero private session details, zero raw coordinates).
  return jsonb_build_object(
    'lap_id', v_lap_id,
    'lap_number', v_lap_number,
    'server_lap_ms', v_server_lap_ms,
    'lap_started_at', v_lap_started_at,
    'lap_ended_at', v_lap_ended_at,
    'validation_status', v_status,
    'verification_tier', 'web_unverified',
    'rejection_reasons', to_jsonb(v_reasons),
    'idempotent_replay', false
  );
end $$;
revoke all on function public.submit_lap_attempt(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.submit_lap_attempt(uuid, uuid, jsonb, jsonb) to authenticated;

-- 4.5 Personal lap history (owner-only; survives session end and organizer account deletion via race_session_configs).
create function public.list_my_laps(
  p_session_id uuid default null,
  p_limit integer default 100
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_lim integer := least(200, greatest(1, coalesce(p_limit, 100)));
begin
  if v_uid is null then
    raise exception 'sign in required' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(row_obj order by received_at desc, lap_number desc)
    from (
      select
        l.received_at,
        l.lap_number,
        jsonb_build_object(
          'lap_id', l.id,
          'run_id', l.run_id,
          'config_id', l.config_id,
          'session_id', l.session_id,
          'lap_number', l.lap_number,
          'server_lap_ms', l.server_lap_ms,
          'lap_started_at', l.lap_started_at,
          'lap_ended_at', l.lap_ended_at,
          'validation_status', l.validation_status,
          'verification_tier', l.verification_tier,
          'moderation_status', l.moderation_status,
          'rejection_reasons', to_jsonb(l.rejection_reasons),
          'fix_count', l.fix_count,
          'median_accuracy_m', l.median_accuracy_m,
          'max_gap_ms', l.max_gap_ms,
          'corridor_pct', l.corridor_pct,
          'measured_distance_m', l.measured_distance_m,
          'vehicle_kind', r.vehicle_kind,
          'vehicle_label', r.vehicle_label,
          'venue_name', c.venue_name,
          'track_name', c.track_name,
          'session_category', c.session_category,
          'geometry_sha256', c.geometry_sha256,
          'received_at', l.received_at
        ) as row_obj
      from public.race_laps l
      join public.race_runs r on r.id = l.run_id
      join public.race_session_configs c on c.id = l.config_id
      where l.user_id = v_uid
        and (p_session_id is null or l.session_id = p_session_id)
      order by l.received_at desc, l.lap_number desc
      limit v_lim
    ) sub
  ), '[]'::jsonb);
end $$;
revoke all on function public.list_my_laps(uuid, integer) from public, anon;
grant execute on function public.list_my_laps(uuid, integer) to authenticated;

-- 4.6 Owner-only single run detail.
create function public.get_my_run(p_run_id uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.race_runs;
  c public.race_session_configs;
begin
  if v_uid is null or p_run_id is null then
    return null;
  end if;

  select * into r from public.race_runs where id = p_run_id and user_id = v_uid;
  if not found then
    return null;
  end if;
  select * into c from public.race_session_configs where id = r.config_id;

  return jsonb_build_object(
    'run_id', r.id,
    'config_id', r.config_id,
    'session_id', r.session_id,
    'status', r.status,
    'verification_tier', r.verification_tier,
    'vehicle_kind', r.vehicle_kind,
    'vehicle_label', r.vehicle_label,
    'armed_at', r.armed_at,
    'first_crossing_at', r.first_crossing_at,
    'ended_at', r.ended_at,
    'frozen_at', r.frozen_at,
    'venue_name', c.venue_name,
    'track_name', c.track_name,
    'geometry_sha256', c.geometry_sha256,
    'laps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lap_id', l.id,
        'lap_number', l.lap_number,
        'server_lap_ms', l.server_lap_ms,
        'lap_started_at', l.lap_started_at,
        'lap_ended_at', l.lap_ended_at,
        'validation_status', l.validation_status,
        'verification_tier', l.verification_tier,
        'moderation_status', l.moderation_status,
        'rejection_reasons', to_jsonb(l.rejection_reasons),
        'fix_count', l.fix_count,
        'median_accuracy_m', l.median_accuracy_m,
        'corridor_pct', l.corridor_pct,
        'measured_distance_m', l.measured_distance_m,
        'received_at', l.received_at
      ) order by l.lap_number asc)
      from public.race_laps l
      where l.run_id = r.id
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.get_my_run(uuid) from public, anon;
grant execute on function public.get_my_run(uuid) to authenticated;

-- 4.7 Anonymous shared GROUP session results (ADR 0019 §7 — ADR 0014 A7 strictly preserved).
-- Rules:
--   1. Ranked anonymous competitors with ONLY is_me identifying the caller's own row.
--   2. Zero usernames, aliases, names, UUIDs, avatars, verification_levels, or vehicle_labels.
--   3. Opt-in: only riders who armed timing and recorded >= 1 valid lap appear.
--   4. Access: organizer OR participant with status in ('active','left') AND NOT EXISTS status = 'removed'.
--   5. Remains readable after session completion / ends_at via this results-only endpoint with zero private session/location fields.
create function public.get_session_race_results(p_session_id uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.sessions;
  c public.race_session_configs;
  v_authorized boolean := false;
begin
  if v_uid is null or p_session_id is null then
    return null;
  end if;

  select * into s from public.sessions where id = p_session_id;
  if not found or public.session_group(s.category) <> 'compete' then
    return null;
  end if;

  select * into c from public.race_session_configs where session_id = s.id;
  if not found then
    return null;
  end if;

  if s.organizer_id = v_uid then
    v_authorized := true;
  elsif exists (
    select 1 from public.session_participants p
    where p.session_id = s.id and p.user_id = v_uid and p.status in ('active', 'left')
  ) and not exists (
    select 1 from public.session_participants p
    where p.session_id = s.id and p.user_id = v_uid and p.status = 'removed'
  ) then
    v_authorized := true;
  end if;

  if not v_authorized then
    return null;
  end if;

  return jsonb_build_object(
    'session_id', s.id,
    'category', c.session_category,
    'starts_at', c.session_starts_at,
    'session_status', s.status,
    'venue_name', c.venue_name,
    'track_name', c.track_name,
    'layout_kind', c.layout_kind,
    'geometry_sha256', c.geometry_sha256,
    'started_at', c.started_at,
    'closed_at', c.closed_at,
    'results', coalesce((
      with eligible_laps as (
        select
          l.user_id,
          l.server_lap_ms,
          l.lap_ended_at,
          l.verification_tier,
          r.vehicle_kind
        from public.race_laps l
        join public.race_runs r on r.id = l.run_id
        where l.config_id = c.id
          and l.validation_status = 'valid'
          and l.moderation_status <> 'revoked'
          and not exists (
            select 1 from public.session_participants p
            where p.session_id = s.id and p.user_id = l.user_id and p.status = 'removed'
          )
      ),
      per_rider as (
        select distinct on (e.user_id)
          e.user_id,
          e.server_lap_ms as best_lap_ms,
          e.lap_ended_at as best_lap_recorded_at,
          e.vehicle_kind,
          e.verification_tier,
          (select count(*)::integer from eligible_laps e2 where e2.user_id = e.user_id) as valid_lap_count
        from eligible_laps e
        order by e.user_id, e.server_lap_ms asc, e.lap_ended_at asc
      ),
      ranked as (
        select
          row_number() over (order by best_lap_ms asc, best_lap_recorded_at asc, user_id asc)::integer as rank,
          (user_id = v_uid) as is_me,
          vehicle_kind,
          best_lap_ms,
          valid_lap_count,
          best_lap_recorded_at,
          verification_tier
        from per_rider
      )
      select jsonb_agg(jsonb_build_object(
        'rank', rank,
        'is_me', is_me,
        'vehicle_kind', vehicle_kind,
        'best_lap_ms', best_lap_ms,
        'valid_lap_count', valid_lap_count,
        'best_lap_recorded_at', best_lap_recorded_at,
        'verification_tier', verification_tier
      ) order by rank asc)
      from ranked
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.get_session_race_results(uuid) from public, anon;
grant execute on function public.get_session_race_results(uuid) to authenticated;
