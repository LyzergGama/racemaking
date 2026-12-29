-- Phase 8 / Audit Hardening (PR #15 adversarial review fixes):
-- Forward-only migration on top of 20261230000001 and 20261230000002.
-- Resolves:
--   CRITICAL-2: Bracket validation metrics (quarters, distance, corridor, accuracy, gaps, physics) strictly
--               within [v_start_seg - 1 .. v_end_seg] so leading/trailing padding points cannot forge valid laps.
--   HIGH-1:     Reject overlapping valid lap intervals ([lap_started_at, lap_ended_at]) and hash spatial+relative-dt
--               trace geometry so +1 ms timestamp shifts cannot bypass duplicate_trace.
--   HIGH-2:     Restrict 'left' participant access in get_session_race_results to riders who were still active at/after
--               race_session_configs.started_at (pre-start drop-outs cannot read private race results).
--   HIGH-4:     Cap idempotent-replay audit inserts (max 5 per lap_id, and 0 after sync window closes) to prevent
--               unbounded append-only race_lap_audit write amplification.
--   MEDIUM-7:   Precompute a single 40 m geodesic corridor buffer per call, inline 2D crossing intersection math,
--               and use array_to_string instead of O(N^2) concatenation for ~5-10x lower SQL CPU latency.
--   LOW-2:      Return NULL from get_session_race_results for non-closed_circuit layouts (drag / point_to_point deferred).
--   LOW-3:      Record run_finished audit row when start_race_run auto-closes a prior open run.

-- ------------------------------------------------------------------ 1. start_race_run (LOW-3 audit parity)
create or replace function public.start_race_run(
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
  v_closed record;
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

  -- Close any prior still-open run for this participant in the same session and audit each closure.
  for v_closed in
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
       and status in ('armed', 'running')
    returning id, config_id, verification_tier
  loop
    insert into public.race_lap_audit (config_id, run_id, action, verification_tier)
      values (v_closed.config_id, v_closed.id, 'run_finished', v_closed.verification_tier);
  end loop;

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

-- ------------------------------------------------------------------ 2. submit_lap_attempt (CRITICAL-2, HIGH-1, HIGH-4, MEDIUM-7)
create or replace function public.submit_lap_attempt(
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
  c_eps constant double precision := 1e-9;
  c_max_speed_mps constant double precision := 105.56; -- 380 km/h ceiling
  c_max_accel_mps2 constant double precision := 25.0;  -- sustained longitudinal acceleration ceiling

  v_uid uuid := auth.uid();
  v_run public.race_runs;
  v_cfg public.race_session_configs;
  v_existing public.race_laps;
  v_replay_audit_count integer;

  v_cutoff_at timestamptz;
  v_effective_cutoff timestamptz;
  v_burst_count integer;
  v_run_lap_count integer;
  v_session_lap_count integer;

  v_fix_count integer;
  v_frame record;
  v_corridor extensions.geometry;

  -- Strictly ephemeral in-memory arrays; zero raw coordinates are ever persisted.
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

  -- Inline 2D segment intersection variables
  v_sx double precision;
  v_sy double precision;
  v_rx double precision;
  v_ry double precision;
  v_qx double precision;
  v_qy double precision;
  v_denom double precision;
  v_a double precision;
  v_b double precision;

  v_fwd_count integer := 0;
  v_start_seg integer := null;
  v_end_seg integer := null;
  v_start_alpha double precision := null;
  v_end_alpha double precision := null;
  v_t_cross_start double precision := null;
  v_t_cross_end double precision := null;
  v_last_cross_seg integer := -99;
  v_last_cross_alpha double precision := -1.0;
  v_gate_acc_worst double precision := null;

  v_seg_len double precision;
  v_dot double precision;
  v_dt_ms double precision;
  v_t_cross double precision;

  -- Bracketed lap range [v_lap_lo .. v_lap_hi] for Pass 2 validation
  v_lap_lo integer;
  v_lap_hi integer;
  v_bracket_count integer;
  v_bracket_acc double precision[];
  v_trace_parts text[];
  v_t_anchor double precision;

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

  select * into v_cfg from public.race_session_configs where id = v_run.config_id;

  -- Idempotent replay returns stored verdict without re-running PostGIS or re-consuming quota.
  -- Bounded replay audit (HIGH-4): record at most 5 replay audit rows per lap_id and 0 after sync window closes.
  select * into v_existing
  from public.race_laps
  where run_id = p_run_id and idempotency_key = p_idempotency_key;
  if found then
    if v_cfg.id is not null then
      v_cutoff_at := least(coalesce(v_cfg.closed_at, v_cfg.session_ends_at), v_cfg.session_ends_at);
      if now() <= v_cutoff_at + interval '30 minutes' then
        select count(*)::integer into v_replay_audit_count
        from public.race_lap_audit a
        where a.lap_id = v_existing.id and a.action = 'lap_idempotent_replay';
        if v_replay_audit_count < 5 then
          insert into public.race_lap_audit (
            config_id, run_id, lap_id, action, validation_status, verification_tier, rejection_reasons, server_lap_ms, trace_sha256
          ) values (
            v_existing.config_id, v_existing.run_id, v_existing.id, 'lap_idempotent_replay',
            v_existing.validation_status, v_existing.verification_tier, v_existing.rejection_reasons, v_existing.server_lap_ms, v_existing.trace_sha256
          );
        end if;
      end if;
    end if;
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

  if v_cfg.id is null or v_cfg.session_id is null then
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

  -- Derive gate tangent plane & precompute ONE geodesic 40 m corridor buffer (MEDIUM-7 optimization).
  select * into v_frame from public.race_gate_frame(v_cfg.layout, v_cfg.start_finish_line);
  v_corridor := extensions.st_buffer(v_cfg.layout::extensions.geography, 40.0, 'quad_segs=4')::extensions.geometry;
  v_sx := v_frame.g2x - v_frame.g1x;
  v_sy := v_frame.g2y - v_frame.g1y;

  -- PASS 1: Strict JSON parse, projection, full-payload venue boundary check, monotonic/stale check, and inline gate crossings.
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

    -- 100% of submitted fixes must lie inside immutable approved venue boundary.
    if not extensions.st_covers(v_cfg.boundary, v_pts[i]) then
      v_has_outside_boundary := true;
    end if;

    if i > 1 then
      v_dt_ms := v_t_mono[i] - v_t_mono[i - 1];
      if v_dt_ms <= 0 then
        v_has_non_mono := true;
      end if;

      -- Stale/cached fix detection across full packet.
      if (v_lat[i] = v_lat[i - 1] and v_lng[i] = v_lng[i - 1] and v_t_gps[i] = v_t_gps[i - 1])
         or v_t_gps[i] < v_t_gps[i - 1]
         or abs((v_t_gps[i] - v_t_gps[i - 1]) - v_dt_ms) > 2000.0 then
        v_has_stale := true;
      end if;

      -- Inline 2D Start/Finish gate intersection & direction check (zero sub-function overhead).
      v_rx := v_x[i] - v_x[i - 1];
      v_ry := v_y[i] - v_y[i - 1];
      v_seg_len := sqrt(v_rx * v_rx + v_ry * v_ry);
      if v_seg_len >= 1.0 then
        v_denom := v_rx * v_sy - v_ry * v_sx;
        if abs(v_denom) >= c_eps then
          v_qx := v_frame.g1x - v_x[i - 1];
          v_qy := v_frame.g1y - v_y[i - 1];
          v_a := (v_qx * v_sy - v_qy * v_sx) / v_denom;
          v_b := (v_qx * v_ry - v_qy * v_rx) / v_denom;
          if v_a >= -c_eps and v_a <= 1.0 + c_eps and v_b >= -c_eps and v_b <= 1.0 + c_eps then
            v_a := least(1.0, greatest(0.0, v_a));
            -- Collapse vertex-touch duplicate across adjacent segments.
            if not (i = v_last_cross_seg + 1 and v_last_cross_alpha > 0.999999 and v_a < 0.000001) then
              v_dot := v_rx * v_frame.dir_x + v_ry * v_frame.dir_y;
              if v_dot > 0 then
                v_t_cross := v_t_mono[i - 1] + v_a * v_dt_ms;
                v_fwd_count := v_fwd_count + 1;
                if v_t_cross_start is null then
                  v_t_cross_start := v_t_cross;
                  v_start_seg := i;
                  v_start_alpha := v_a;
                end if;
                v_t_cross_end := v_t_cross;
                v_end_seg := i;
                v_end_alpha := v_a;
                v_last_cross_seg := i;
                v_last_cross_alpha := v_a;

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
      end if;
    end if;
  end loop;

  -- CRITICAL-2 FIX: Scope progression, distance, corridor, accuracy, gap, and physics STRICTLY
  -- to the bracketed lap between Crossing #1 and Crossing #2 ([v_start_seg - 1 .. v_end_seg]).
  -- Leading or trailing padding fixes outside the crossings can NEVER forge a valid lap!
  if v_fwd_count >= 2 and v_start_seg is not null and v_end_seg is not null and v_end_seg > v_start_seg then
    v_lap_lo := v_start_seg - 1;
    v_lap_hi := v_end_seg;
    v_t_anchor := v_t_cross_start;
  else
    v_lap_lo := 1;
    v_lap_hi := v_fix_count;
    v_t_anchor := v_t_mono[1];
  end if;
  v_bracket_count := v_lap_hi - v_lap_lo + 1;
  v_bracket_acc := array[]::double precision[];
  v_trace_parts := array[]::text[];

  -- PASS 2: Evaluate corridor, quarter progression, interpolated distance, gaps, accuracy, physics, and spatial trace digest ONLY on [v_lap_lo .. v_lap_hi].
  for i in v_lap_lo..v_lap_hi loop
    v_bracket_acc := array_append(v_bracket_acc, v_acc[i]);
    if v_acc[i] <= 25.0 then
      v_acc_le_25 := v_acc_le_25 + 1;
    end if;

    -- Planar ST_Covers against single precomputed 40 m geodesic corridor buffer.
    if extensions.st_covers(v_corridor, v_pts[i]) then
      v_corridor_hits := v_corridor_hits + 1;
    end if;

    -- Monotonic quarter progression strictly inside the bracketed lap.
    v_f_pt := extensions.st_linelocatepoint(v_cfg.layout, v_pts[i]);
    v_u := case when v_f_pt >= v_frame.f_sf then v_f_pt - v_frame.f_sf else v_f_pt - v_frame.f_sf + 1.0 end;
    if v_quarter = 0 and v_u >= 0.15 and v_u < 0.40 then
      v_quarter := 1;
    elsif v_quarter = 1 and v_u >= 0.40 and v_u < 0.65 then
      v_quarter := 2;
    elsif v_quarter = 2 and v_u >= 0.65 and v_u < 0.90 then
      v_quarter := 3;
    end if;

    -- Spatial + relative-dt trace digest (shift-invariant: +1 ms timestamp shift produces identical digest!).
    v_trace_parts := array_append(
      v_trace_parts,
      round(((v_t_mono[i] - v_t_anchor) / 100.0)::numeric, 0)::text || ',' ||
      round(v_lat[i]::numeric, 5)::text || ',' ||
      round(v_lng[i]::numeric, 5)::text
    );

    if i > v_lap_lo then
      v_dt_ms := v_t_mono[i] - v_t_mono[i - 1];
      if v_dt_ms > 0 and round(v_dt_ms)::integer > v_max_gap_ms then
        v_max_gap_ms := round(v_dt_ms)::integer;
      end if;

      v_rx := v_x[i] - v_x[i - 1];
      v_ry := v_y[i] - v_y[i - 1];
      v_seg_len := sqrt(v_rx * v_rx + v_ry * v_ry);

      -- Interpolated lap distance strictly between Crossing #1 and Crossing #2 (zero lead-in/lead-out padding).
      if v_fwd_count >= 2 and i = v_start_seg then
        v_measured_dist := v_measured_dist + (1.0 - v_start_alpha) * v_seg_len;
      elsif v_fwd_count >= 2 and i = v_end_seg then
        v_measured_dist := v_measured_dist + v_end_alpha * v_seg_len;
      else
        v_measured_dist := v_measured_dist + v_seg_len;
      end if;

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
    end if;
  end loop;

  -- Session-scoped shift-invariant trace digest (non-reversible; zero coordinates stored).
  v_trace_sha256 := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_cfg.id::text || ':' || pg_catalog.array_to_string(v_trace_parts, ';'), 'UTF8')),
    'hex'
  );

  -- Compute median accuracy & corridor coverage strictly over the bracketed lap fixes.
  select pg_catalog.percentile_cont(0.5) within group (order by a)
    into v_median_acc
  from unnest(v_bracket_acc) as a;
  v_corridor_pct := round((100.0 * v_corridor_hits / v_bracket_count)::numeric, 2)::double precision;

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
  if v_median_acc > 25.0 or (v_acc_le_25::double precision / v_bracket_count) < 0.90 then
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

  -- HIGH-1 FIX: Reject overlapping valid lap intervals for the same rider in the same session.
  -- Uses 50 ms boundary tolerance so continuous back-to-back laps sharing Start/Finish crossing never false-trigger.
  if exists (
    select 1
    from public.race_laps l
    where l.config_id = v_cfg.id
      and l.user_id = v_uid
      and l.validation_status = 'valid'
      and l.lap_started_at + interval '50 milliseconds' < v_lap_ended_at
      and l.lap_ended_at - interval '50 milliseconds' > v_lap_started_at
  ) then
    v_reasons := array_append(v_reasons, 'overlapping_lap');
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

-- ------------------------------------------------------------------ 3. get_session_race_results (HIGH-2 + LOW-2)
create or replace function public.get_session_race_results(p_session_id uuid) returns jsonb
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
  -- LOW-2 FIX: Closed-circuit timing only (drag / point_to_point deferred -> fail closed).
  if not found or c.layout_kind <> 'closed_circuit' then
    return null;
  end if;

  if s.organizer_id = v_uid then
    v_authorized := true;
  elsif exists (
    select 1 from public.session_participants p
    where p.session_id = s.id
      and p.user_id = v_uid
      and (
        p.status = 'active'
        -- HIGH-2 FIX: Voluntarily 'left' participants retain results access ONLY if they had verified arrival
        -- and were still active when the session entered in_progress (ended_at >= started_at); pre-start drop-outs are denied.
        or (
          p.status = 'left'
          and p.ended_at is not null
          and p.ended_at >= c.started_at
          and exists (select 1 from public.session_arrivals a where a.participant_id = p.id)
        )
      )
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
