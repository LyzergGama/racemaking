-- Phase 8 / M8-2: authoritative PostGIS lap validation, interpolation accuracy, idempotency,
-- anti-cheat rejection taxonomy, 30-minute delayed upload window, payload caps, and DB burst limits.
begin;
select plan(41);

insert into auth.users (id, raw_user_meta_data) values
 ('e8000003-0000-0000-0000-000000000001', '{"username":"m82v_admin"}'),
 ('e8000003-0000-0000-0000-000000000002', '{"username":"m82v_org"}'),
 ('e8000003-0000-0000-0000-000000000003', '{"username":"m82v_r1"}'),
 ('e8000003-0000-0000-0000-000000000004', '{"username":"m82v_r2"}');
update public.profiles set role = 'admin' where id = 'e8000003-0000-0000-0000-000000000001';

create temp table m82v_ids (k text primary key, id uuid not null);
grant select on m82v_ids to authenticated, anon;

-- Helper: generate a parameterized closed-circuit loop trace on M82V circuit (f_sf = 0.125).
create or replace function pg_temp.build_loop(
  p_layout extensions.geometry,
  p_base_mono_ms double precision default 10000.0,
  p_step_ms double precision default 1000.0,
  p_count integer default 120,
  p_acc_m double precision default 5.0,
  p_reverse boolean default false,
  p_lat_shift double precision default 0.0,
  p_span_laps double precision default 1.008
) returns jsonb
language plpgsql
as $$
declare
  v_f_sf constant double precision := 0.125;
  v_arr jsonb := '[]'::jsonb;
  k integer;
  v_u double precision;
  v_frac double precision;
  v_pt extensions.geometry;
  v_tm double precision;
begin
  for k in 0..p_count loop
    if not p_reverse then
      v_u := -0.004 + (k::double precision / p_count::double precision) * p_span_laps;
    else
      v_u := 0.004 - (k::double precision / p_count::double precision) * p_span_laps;
    end if;
    v_frac := v_f_sf + v_u;
    while v_frac < 0 loop v_frac := v_frac + 1.0; end loop;
    while v_frac >= 1.0 loop v_frac := v_frac - 1.0; end loop;
    v_pt := extensions.st_lineinterpolatepoint(p_layout, v_frac);
    v_tm := p_base_mono_ms + k * p_step_ms;
    v_arr := v_arr || jsonb_build_array(jsonb_build_object(
      't_mono_ms', v_tm,
      't_gps_ms', 1735000000000.0 + v_tm,
      'lat', extensions.st_y(v_pt) + p_lat_shift,
      'lng', extensions.st_x(v_pt),
      'acc_m', p_acc_m
    ));
  end loop;
  return v_arr;
end $$;
grant execute on function pg_temp.build_loop(extensions.geometry, double precision, double precision, integer, double precision, boolean, double precision, double precision) to authenticated, anon;

-- Set up approved venue, boundary, closed-circuit track, and in_progress session.
do $$
declare
  v_admin uuid := 'e8000003-0000-0000-0000-000000000001';
  v_vid uuid; v_bid uuid; v_tc uuid; v_av uuid; v_sid uuid;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_vid := public.admin_create_venue(jsonb_build_object('name', 'M82V Circuit', 'province', 'Jawa Barat'));
  perform public.admin_add_venue_link(v_vid, 'verification_source', 'https://example.org/m82v/v', 'src');
  perform public.admin_set_venue_verification(v_vid, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v_vid, 'under_review');
  perform public.admin_set_venue_lifecycle(v_vid, 'approved');

  v_bid := public.admin_create_venue_boundary(v_vid, '{"type":"Polygon","coordinates":[[[106.84,-6.54],[106.86,-6.54],[106.86,-6.52],[106.84,-6.52],[106.84,-6.54]]]}'::jsonb);
  perform public.admin_add_boundary_link(v_bid, 'verification_source', 'https://example.org/m82v/b', 'src');
  perform public.admin_set_boundary_verification(v_bid, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(v_bid, 'under_review');
  perform public.admin_set_boundary_lifecycle(v_bid, 'approved');

  v_tc := public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'M82V Circuit Layout',
    'discipline', 'road_racing',
    'layout_kind', 'closed_circuit',
    'direction', 'counterclockwise',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.535],[106.855,-6.535],[106.855,-6.525],[106.845,-6.525],[106.845,-6.535]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.850,-6.5354],[106.850,-6.5346]]}'::jsonb
  ));
  perform public.admin_add_track_link(v_tc, 'verification_source', 'https://example.org/m82v/tc', 'src');
  perform public.admin_set_track_verification(v_tc, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(v_tc, 'under_review');
  perform public.admin_set_track_lifecycle(v_tc, 'approved');

  v_av := public.admin_create_session_venue(v_vid, 'M82V Operator', 'ev/m82v', array['track_session','track_day']::public.session_category[], 'Jawa Barat');

  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000002', true);
  insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
    values ('M82V Race', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, v_av, v_tc)
    returning id into v_sid;
  perform public.transition_session(v_sid, 'published');
  perform public.transition_session(v_sid, 'open');

  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000003', true);
  perform public.request_to_join(v_sid);
  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000004', true);
  perform public.request_to_join(v_sid);

  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000002', true);
  perform public.approve_join_request(id) from public.session_join_requests where session_id = v_sid;
  perform public.open_check_in(v_sid);
  perform public.verify_arrival_manual(id) from public.session_participants where session_id = v_sid;
  perform public.transition_session(v_sid, 'in_progress');
  perform set_config('request.jwt.claim.sub', '', true);

  insert into pg_temp.m82v_ids values ('s', v_sid), ('tc', v_tc);
end $$;

-- Backdate started_at by 20 minutes so synthetic laps finish before now().
alter table public.race_session_configs disable trigger race_session_configs_immutable;
update public.race_session_configs
   set started_at = now() - interval '20 minutes',
       session_starts_at = now() - interval '20 minutes',
       session_ends_at = now() + interval '2 hours'
 where session_id = (select id from m82v_ids where k='s');
alter table public.race_session_configs enable trigger race_session_configs_immutable;

-- Start runs for r1 and r2 and backdate armed_at by 15 minutes
do $$
declare
  v_sid uuid := (select id from m82v_ids where k='s');
  v_r1 uuid; v_r2 uuid;
begin
  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000003', true);
  v_r1 := (public.start_race_run(v_sid, null) ->> 'run_id')::uuid;
  perform set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000004', true);
  v_r2 := (public.start_race_run(v_sid, null) ->> 'run_id')::uuid;
  perform set_config('request.jwt.claim.sub', '', true);
  update public.race_runs set armed_at = now() - interval '15 minutes' where id in (v_r1, v_r2);
  insert into pg_temp.m82v_ids values ('r1', v_r1), ('r2', v_r2);
end $$;

-- Temp store for verdicts & layout
create temp table m82v_layout as select layout from public.race_session_configs where session_id = (select id from m82v_ids where k='s');
grant select on m82v_layout to authenticated;
create temp table m82v_res (k text primary key, v jsonb not null);
grant all on m82v_res to authenticated;

-- 1. Valid lap + exact sub-second linear interpolation + idempotent replay
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000003', true);

insert into m82v_res values (
  'valid',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000001',
    pg_temp.build_loop((select layout from m82v_layout), 10000, 1000, 120, 5.0, false, 0.0, 1.008),
    '{"sample_count":240,"rms_accel":1.8}'::jsonb
  )
);
select is((select v ->> 'validation_status' from m82v_res where k='valid'), 'valid', 'clean closed-circuit loop is validated as valid');
select is((select v -> 'rejection_reasons' from m82v_res where k='valid'), '[]'::jsonb, 'valid lap has empty rejection_reasons');
select is((select v ->> 'verification_tier' from m82v_res where k='valid'), 'web_unverified', 'valid lap is marked web_unverified');
select is((select (v ->> 'idempotent_replay')::boolean from m82v_res where k='valid'), false, 'first submission has idempotent_replay=false');
-- Exact analytical interpolated lap time: 1.0 / 1.008 * 120000 ms = 119047.619 ms -> 119048 ms (tolerance <= 2 ms for projection precision)
select ok(
  abs(((select (v ->> 'server_lap_ms')::int from m82v_res where k='valid')) - 119048) <= 2,
  'server linear crossing interpolation computes exact sub-second lap time (~119048 ms)'
);

-- Replay with identical idempotency_key returns identical verdict & does not add a lap row
insert into m82v_res values (
  'replay',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000001',
    pg_temp.build_loop((select layout from m82v_layout), 10000, 1000, 120, 5.0, false, 0.0, 1.008),
    null
  )
);
select is((select (v ->> 'idempotent_replay')::boolean from m82v_res where k='replay'), true, 'duplicate idempotency_key returns idempotent_replay=true');
select is((select v ->> 'lap_id' from m82v_res where k='replay'), (select v ->> 'lap_id' from m82v_res where k='valid'), 'idempotent replay returns identical lap_id');
select is((select v ->> 'server_lap_ms' from m82v_res where k='replay'), (select v ->> 'server_lap_ms' from m82v_res where k='valid'), 'idempotent replay returns identical server_lap_ms');
reset role;
select is((select status::text from public.race_runs where id = (select id from m82v_ids where k='r1')), 'running', 'first lap submission transitions run from armed to running');
select is((select count(*)::int from public.race_laps where run_id = (select id from m82v_ids where k='r1')), 1, 'idempotent replay does not insert duplicate lap row');

-- 2. Duplicate trace replay on a NEW idempotency_key
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000003', true);
insert into m82v_res values (
  'dup_trace',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000002',
    pg_temp.build_loop((select layout from m82v_layout), 10000, 1000, 120, 5.0, false, 0.0, 1.008)
  )
);
select is((select v ->> 'validation_status' from m82v_res where k='dup_trace'), 'rejected', 'exact trace replay under new idempotency_key is rejected');
select ok((select (v -> 'rejection_reasons') ? 'duplicate_trace' from m82v_res where k='dup_trace'), 'duplicate trace tagged with duplicate_trace');

-- 3. Reverse direction crossing
insert into m82v_res values (
  'reverse',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000003',
    pg_temp.build_loop((select layout from m82v_layout), 20000, 1000, 120, 5.0, true, 0.0, 1.008)
  )
);
select is((select v ->> 'validation_status' from m82v_res where k='reverse'), 'rejected', 'reverse-direction loop is rejected');
select ok(
  (select (v -> 'rejection_reasons') ? 'reverse_crossing' and (v -> 'rejection_reasons') ? 'missing_start_finish_crossing' from m82v_res where k='reverse'),
  'reverse-direction loop reports reverse_crossing and missing_start_finish_crossing'
);

-- 4. Outside venue boundary (shift north by 0.05 deg -> outside polygon)
insert into m82v_res values (
  'outside',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000004',
    pg_temp.build_loop((select layout from m82v_layout), 25000, 1000, 120, 5.0, false, 0.05, 1.008)
  )
);
select ok((select (v -> 'rejection_reasons') ? 'outside_venue_boundary' from m82v_res where k='outside'), 'points outside venue boundary tagged outside_venue_boundary');

-- 5. Shortcut across infield (crosses gate forward twice, stays inside boundary, skips track corridor & Q2)
insert into m82v_res values (
  'shortcut',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000005',
    jsonb_build_array(
      jsonb_build_object('t_mono_ms', 30000, 't_gps_ms', 1735000030000.0, 'lat', -6.535, 'lng', 106.8495, 'acc_m', 5),
      jsonb_build_object('t_mono_ms', 31000, 't_gps_ms', 1735000031000.0, 'lat', -6.535, 'lng', 106.8505, 'acc_m', 5),
      jsonb_build_object('t_mono_ms', 36000, 't_gps_ms', 1735000036000.0, 'lat', -6.531, 'lng', 106.8510, 'acc_m', 5),
      jsonb_build_object('t_mono_ms', 41000, 't_gps_ms', 1735000041000.0, 'lat', -6.531, 'lng', 106.8490, 'acc_m', 5),
      jsonb_build_object('t_mono_ms', 46000, 't_gps_ms', 1735000046000.0, 'lat', -6.535, 'lng', 106.8495, 'acc_m', 5),
      jsonb_build_object('t_mono_ms', 47000, 't_gps_ms', 1735000047000.0, 'lat', -6.535, 'lng', 106.8505, 'acc_m', 5)
    )
  )
);
select ok(
  (select (v -> 'rejection_reasons') ? 'off_track_corridor'
      and (v -> 'rejection_reasons') ? 'incomplete_lap_progression'
      and (v -> 'rejection_reasons') ? 'insufficient_distance'
   from m82v_res where k='shortcut'),
  'infield shortcut triggers off_track_corridor, incomplete_lap_progression, and insufficient_distance'
);

-- 6. Poor gate accuracy (> 15 m) & poor lap accuracy (> 25 m)
insert into m82v_res values (
  'poor_acc',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000006',
    pg_temp.build_loop((select layout from m82v_layout), 35000, 1000, 120, 30.0, false, 0.0, 1.008)
  )
);
select ok(
  (select (v -> 'rejection_reasons') ? 'poor_gate_accuracy' and (v -> 'rejection_reasons') ? 'poor_gps_accuracy' from m82v_res where k='poor_acc'),
  '30m accuracy triggers both poor_gate_accuracy and poor_gps_accuracy'
);

-- Gate-only accuracy 18m (passes lap-wide 25m rule, fails 15m gate rule)
insert into m82v_res values (
  'gate_acc',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000007',
    pg_temp.build_loop((select layout from m82v_layout), 40000, 1000, 120, 18.0, false, 0.0, 1.008)
  )
);
select ok(
  (select (v -> 'rejection_reasons') ? 'poor_gate_accuracy' and not ((v -> 'rejection_reasons') ? 'poor_gps_accuracy') from m82v_res where k='gate_acc'),
  '18m accuracy triggers poor_gate_accuracy without poor_gps_accuracy'
);

-- 7. Gap over gate (> 3s) and mid-lap GPS dropout (> 5s)
insert into m82v_res values (
  'gap_gate',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000008',
    (
      select jsonb_agg(
        case when ord >= 2 then jsonb_set(jsonb_set(el, '{t_mono_ms}', to_jsonb((el->>'t_mono_ms')::double precision + 3500)), '{t_gps_ms}', to_jsonb((el->>'t_gps_ms')::double precision + 3500))
        else el end
        order by ord
      )
      from jsonb_array_elements(pg_temp.build_loop((select layout from m82v_layout), 45000, 1000, 120, 5.0, false, 0.0, 1.008)) with ordinality as t(el, ord)
    )
  )
);
select ok((select (v -> 'rejection_reasons') ? 'gap_over_gate' from m82v_res where k='gap_gate'), '4.5s gap across gate triggers gap_over_gate');

insert into m82v_res values (
  'dropout',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000009',
    (
      select jsonb_agg(
        case when ord >= 60 then jsonb_set(jsonb_set(el, '{t_mono_ms}', to_jsonb((el->>'t_mono_ms')::double precision + 5500)), '{t_gps_ms}', to_jsonb((el->>'t_gps_ms')::double precision + 5500))
        else el end
        order by ord
      )
      from jsonb_array_elements(pg_temp.build_loop((select layout from m82v_layout), 50000, 1000, 120, 5.0, false, 0.0, 1.008)) with ordinality as t(el, ord)
    )
  )
);
select ok((select (v -> 'rejection_reasons') ? 'gps_dropout' from m82v_res where k='dropout'), '6.5s mid-lap gap triggers gps_dropout');

-- 8. Non-monotonic timestamps & stale cached GPS fix
insert into m82v_res values (
  'non_mono',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000010',
    (
      select jsonb_agg(
        case when ord = 20 then jsonb_set(el, '{t_mono_ms}', to_jsonb((el->>'t_mono_ms')::double precision - 2000))
        else el end
        order by ord
      )
      from jsonb_array_elements(pg_temp.build_loop((select layout from m82v_layout), 55000, 1000, 120, 5.0, false, 0.0, 1.008)) with ordinality as t(el, ord)
    )
  )
);
select ok((select (v -> 'rejection_reasons') ? 'non_monotonic_timestamps' from m82v_res where k='non_mono'), 'backward t_mono_ms triggers non_monotonic_timestamps');

insert into m82v_res values (
  'stale',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000011',
    (
      select jsonb_agg(
        case when ord = 30 then jsonb_set(el, '{t_gps_ms}', to_jsonb((el->>'t_gps_ms')::double precision - 4000))
        else el end
        order by ord
      )
      from jsonb_array_elements(pg_temp.build_loop((select layout from m82v_layout), 60000, 1000, 120, 5.0, false, 0.0, 1.008)) with ordinality as t(el, ord)
    )
  )
);
select ok((select (v -> 'rejection_reasons') ? 'stale_gps_fix' from m82v_res where k='stale'), 'divergent/backward t_gps_ms triggers stale_gps_fix');

-- 9. Multi-crossing merged 2-lap packet (3 forward crossings) -> missed_crossing_or_gap
insert into m82v_res values (
  'multi_cross',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000012',
    pg_temp.build_loop((select layout from m82v_layout), 65000, 1000, 240, 5.0, false, 0.0, 2.008)
  )
);
select ok((select (v -> 'rejection_reasons') ? 'missed_crossing_or_gap' from m82v_res where k='multi_cross'), 'merged 2-lap packet (3 forward crossings) triggers missed_crossing_or_gap');

-- 10. Implausible physics (> 380 km/h) and implausible lap time (< min_lap_ms)
insert into m82v_res values (
  'supersonic',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000013',
    pg_temp.build_loop((select layout from m82v_layout), 70000, 150, 120, 5.0, false, 0.0, 1.008)
  )
);
select ok(
  (select (v -> 'rejection_reasons') ? 'implausible_physics' and (v -> 'rejection_reasons') ? 'implausible_lap_time' from m82v_res where k='supersonic'),
  '18-second 4.4km supersonic lap triggers implausible_physics and implausible_lap_time'
);

-- 11. Future timestamp (> now() + 10s; armed_at was 15 min ago, so t_mono_ms starting at 20 min is in the future!)
insert into m82v_res values (
  'future',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000014',
    pg_temp.build_loop((select layout from m82v_layout), 1200000, 1000, 120, 5.0, false, 0.0, 1.008)
  )
);
select ok((select (v -> 'rejection_reasons') ? 'future_timestamp' from m82v_res where k='future'), 'future lap_ended_at triggers future_timestamp');

-- 12. Payload caps & strict JSON schema rejections (22023)
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)', (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015', '{}'),
  '22023', 'fixes must be a JSON array',
  'non-array fixes rejected with 22023'
);
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)', (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015', '[{"t_mono_ms":1,"t_gps_ms":1,"lat":-6.5,"lng":106.8,"acc_m":5}]'),
  '22023', 'fixes array must contain between 2 and 600 points',
  '< 2 fixes rejected with 22023'
);
select throws_ok(
  format(
    'select public.submit_lap_attempt(%L, %L, (select jsonb_agg(jsonb_build_object(''t_mono_ms'',g*100,''t_gps_ms'',1735000000000+g*100,''lat'',-6.535,''lng'',106.85,''acc_m'',5)) from generate_series(1,601) g))',
    (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015'
  ),
  '22023', 'fixes array must contain between 2 and 600 points',
  '> 600 fixes rejected with 22023'
);
select throws_ok(
  format(
    'select public.submit_lap_attempt(%L, %L, (select jsonb_agg(jsonb_build_object(''t_mono_ms'',g*100,''t_gps_ms'',1735000000000+g*100,''lat'',-6.535,''lng'',106.85,''acc_m'',5,''pad'',repeat(''x'',500))) from generate_series(1,300) g))',
    (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015'
  ),
  '22023', 'fixes payload exceeds 128 KB limit',
  '> 128 KB fixes payload rejected with 22023'
);
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)', (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015', '[{"t_mono_ms":1,"t_gps_ms":1,"lat":99,"lng":106.8,"acc_m":5},{"t_mono_ms":2,"t_gps_ms":2,"lat":-6.5,"lng":106.8,"acc_m":5}]'),
  '22023', 'out-of-range GPS fix at index 0',
  'out-of-range latitude rejected with 22023'
);
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)', (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015', '[{"t_mono_ms":"bad","t_gps_ms":1,"lat":-6.5,"lng":106.8,"acc_m":5},{"t_mono_ms":2,"t_gps_ms":2,"lat":-6.5,"lng":106.8,"acc_m":5}]'),
  '22023', 'malformed GPS fix at index 0',
  'malformed fix field type rejected with 22023'
);
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb, %L::jsonb)', (select id from m82v_ids where k='r1'), 'b0000001-0000-0000-0000-000000000015', '[{"t_mono_ms":1,"t_gps_ms":1,"lat":-6.5,"lng":106.8,"acc_m":5},{"t_mono_ms":2,"t_gps_ms":2,"lat":-6.5,"lng":106.8,"acc_m":5}]', '[]'),
  '22023', 'motion_summary must be a JSON object of at most 2 KB',
  'non-object motion_summary rejected with 22023'
);

-- 13. Non-bypassable DB burst rate limit (20 submissions / 60s per user)
-- r1 already submitted 14 non-replay laps in the last second. Submit 6 more (15..20) then 21st MUST fail!
do $$
declare
  i integer;
  v_r1 uuid := (select id from m82v_ids where k='r1');
begin
  for i in 15..20 loop
    perform public.submit_lap_attempt(
      v_r1,
      ('b0000001-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
      jsonb_build_array(
        jsonb_build_object('t_mono_ms', i * 1000, 't_gps_ms', 1735000000000.0 + i * 1000, 'lat', -6.535, 'lng', 106.849, 'acc_m', 5),
        jsonb_build_object('t_mono_ms', i * 1000 + 1000, 't_gps_ms', 1735000001000.0 + i * 1000, 'lat', -6.535, 'lng', 106.851, 'acc_m', 5)
      )
    );
  end loop;
end $$;
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)',
    (select id from m82v_ids where k='r1'),
    'b0000001-0000-0000-0000-000000000021',
    '[{"t_mono_ms":21000,"t_gps_ms":1735000021000,"lat":-6.535,"lng":106.849,"acc_m":5},{"t_mono_ms":22000,"t_gps_ms":1735000022000,"lat":-6.535,"lng":106.851,"acc_m":5}]'
  ),
  '23514', 'submission rate limit exceeded',
  '21st lap submission within 60s is blocked by DB burst guard'
);
reset role;

-- 14. Session cutoff & 30-minute delayed upload window (using r2, fresh burst quota)
-- Complete session and backdate closed_at to 29 minutes ago (and started_at/armed_at to 40 minutes ago)
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000002', true);
select public.transition_session((select id from m82v_ids where k='s'), 'completed');
reset role;

-- Notice r2 had 0 laps when session completed, so sessions_zz_close_race_runs marked r2 as 'aborted'!
select is((select status::text from public.race_runs where id = (select id from m82v_ids where k='r2')), 'aborted', '0-lap run is marked aborted on session completion before offline sync arrives');

alter table public.race_session_configs disable trigger race_session_configs_immutable;
update public.race_session_configs
   set started_at = now() - interval '45 minutes',
       session_starts_at = now() - interval '45 minutes',
       closed_at = now() - interval '29 minutes',
       session_ends_at = now() + interval '1 hour'
 where session_id = (select id from m82v_ids where k='s');
alter table public.race_session_configs enable trigger race_session_configs_immutable;
update public.race_runs set armed_at = now() - interval '40 minutes' where id = (select id from m82v_ids where k='r2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000004', true);

-- 14a. Pre-cutoff lap (armed -40m + 10s..130s = ended at -37m50s < closed_at -29m) uploaded at closed_at + 29m -> VALID!
insert into m82v_res values (
  'delayed_ok',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r2'),
    'b0000002-0000-0000-0000-000000000001',
    pg_temp.build_loop((select layout from m82v_layout), 10000, 1000, 120, 5.0, false, 0.00002, 1.008)
  )
);
select is((select v ->> 'validation_status' from m82v_res where k='delayed_ok'), 'valid', 'pre-cutoff lap uploaded 29 min after session close is accepted as valid');

-- 14b. Post-cutoff lap (armed -40m + 12m..14m = ended at -26m > closed_at -29m) uploaded within 30m window -> REJECTED with after_session_cutoff!
insert into m82v_res values (
  'post_cutoff',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r2'),
    'b0000002-0000-0000-0000-000000000002',
    pg_temp.build_loop((select layout from m82v_layout), 720000, 1000, 120, 5.0, false, 0.00003, 1.008)
  )
);
select is((select v ->> 'validation_status' from m82v_res where k='post_cutoff'), 'rejected', 'crossing after closed_at is rejected');
select ok((select (v -> 'rejection_reasons') ? 'after_session_cutoff' from m82v_res where k='post_cutoff'), 'post-cutoff crossing tagged with after_session_cutoff');
reset role;

-- Delayed offline lap upgraded r2 run from aborted -> finished!
select is((select status::text from public.race_runs where id = (select id from m82v_ids where k='r2')), 'finished', 'delayed offline lap upgrades aborted run to finished');

-- 14c. Frozen run cutoff check (simulate frozen_at at -35m, lap ending at -32m -> after_session_cutoff)
update public.race_runs set frozen_at = now() - interval '35 minutes' where id = (select id from m82v_ids where k='r2');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000004', true);
insert into m82v_res values (
  'post_freeze',
  public.submit_lap_attempt(
    (select id from m82v_ids where k='r2'),
    'b0000002-0000-0000-0000-000000000003',
    pg_temp.build_loop((select layout from m82v_layout), 360000, 1000, 120, 5.0, false, -0.00002, 1.008)
  )
);
select ok((select (v -> 'rejection_reasons') ? 'after_session_cutoff' from m82v_res where k='post_freeze'), 'crossing after participant frozen_at triggers after_session_cutoff');
reset role;

-- 14d. Past 30-minute delayed upload window (closed_at = 31 minutes ago) -> sync_window_closed!
alter table public.race_session_configs disable trigger race_session_configs_immutable;
update public.race_session_configs
   set closed_at = now() - interval '31 minutes'
 where session_id = (select id from m82v_ids where k='s');
alter table public.race_session_configs enable trigger race_session_configs_immutable;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000003-0000-0000-0000-000000000004', true);
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)',
    (select id from m82v_ids where k='r2'),
    'b0000002-0000-0000-0000-000000000004',
    '[{"t_mono_ms":1000,"t_gps_ms":1735000001000,"lat":-6.535,"lng":106.849,"acc_m":5},{"t_mono_ms":2000,"t_gps_ms":1735000002000,"lat":-6.535,"lng":106.851,"acc_m":5}]'
  ),
  '23514', 'sync_window_closed',
  'upload at closed_at + 31 min is refused with sync_window_closed'
);
-- Idempotent replay of an ALREADY accepted lap still returns stored verdict even after sync window closes!
select is(
  (public.submit_lap_attempt(
    (select id from m82v_ids where k='r2'),
    'b0000002-0000-0000-0000-000000000001',
    '[{"t_mono_ms":1000,"t_gps_ms":1735000001000,"lat":-6.535,"lng":106.849,"acc_m":5},{"t_mono_ms":2000,"t_gps_ms":1735000002000,"lat":-6.535,"lng":106.851,"acc_m":5}]'::jsonb
  ) ->> 'idempotent_replay')::boolean,
  true,
  'idempotent replay of previously stored lap still returns stored verdict cleanly'
);
reset role;

select * from finish();
rollback;
