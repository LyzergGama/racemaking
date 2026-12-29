-- Phase 8 / M8-2: race timing schema, RLS hygiene, run authorization, vehicle binding,
-- mid-session membership freeze, anonymous GROUP results (ADR 0014 A7), and account-deletion cascades.
begin;
select plan(74);

-- Test users
insert into auth.users (id, raw_user_meta_data) values
 ('e8000002-0000-0000-0000-000000000001', '{"username":"m82_admin"}'),
 ('e8000002-0000-0000-0000-000000000002', '{"username":"m82_org"}'),
 ('e8000002-0000-0000-0000-000000000003', '{"username":"m82_r1"}'),
 ('e8000002-0000-0000-0000-000000000004', '{"username":"m82_r2"}'),
 ('e8000002-0000-0000-0000-000000000005', '{"username":"m82_r3_left"}'),
 ('e8000002-0000-0000-0000-000000000006', '{"username":"m82_r4_removed"}'),
 ('e8000002-0000-0000-0000-000000000007', '{"username":"m82_r5_untimed"}'),
 ('e8000002-0000-0000-0000-000000000008', '{"username":"m82_outsider"}'),
 ('e8000002-0000-0000-0000-000000000009', '{"username":"m82_del_org"}'),
 ('e8000002-0000-0000-0000-000000000010', '{"username":"m82_r6_rejoin_rm"}'),
 ('e8000002-0000-0000-0000-000000000011', '{"username":"m82_r7_early_left"}');
update public.profiles set role = 'admin' where id = 'e8000002-0000-0000-0000-000000000001';

create temp table m82_ids (k text primary key, id uuid not null);
grant select on m82_ids to authenticated, anon;

-- Helper: build a clean 120-second counterclockwise closed-circuit loop trace on the test square circuit.
create or replace function pg_temp.make_valid_loop(
  p_layout extensions.geometry,
  p_base_mono_ms double precision default 10000.0,
  p_step_ms double precision default 1000.0,
  p_acc_m double precision default 5.0,
  p_lat_offset double precision default 0.0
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
  for k in 0..120 loop
    v_u := -0.004 + (k::double precision / 120.0) * 1.008;
    v_frac := v_f_sf + v_u;
    if v_frac < 0 then v_frac := v_frac + 1.0; end if;
    if v_frac >= 1.0 then v_frac := v_frac - 1.0; end if;
    v_pt := extensions.st_lineinterpolatepoint(p_layout, v_frac);
    v_tm := p_base_mono_ms + k * p_step_ms;
    v_arr := v_arr || jsonb_build_array(jsonb_build_object(
      't_mono_ms', v_tm,
      't_gps_ms', 1735000000000.0 + v_tm,
      'lat', extensions.st_y(v_pt) + p_lat_offset,
      'lng', extensions.st_x(v_pt),
      'acc_m', p_acc_m
    ));
  end loop;
  return v_arr;
end $$;
grant execute on function pg_temp.make_valid_loop(extensions.geometry, double precision, double precision, double precision, double precision) to authenticated, anon;

-- 1. RLS, privilege hygiene, zero raw coordinate columns, and SECURITY DEFINER contracts
select ok((select relrowsecurity from pg_class where oid = 'public.race_runs'::regclass), 'race_runs has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.race_laps'::regclass), 'race_laps has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.race_lap_audit'::regclass), 'race_lap_audit has RLS enabled');
select ok(
  not has_table_privilege('anon', 'public.race_runs', 'select')
  and not has_table_privilege('authenticated', 'public.race_runs', 'select')
  and not has_table_privilege('authenticated', 'public.race_runs', 'insert')
  and not has_table_privilege('anon', 'public.race_laps', 'select')
  and not has_table_privilege('authenticated', 'public.race_laps', 'select')
  and not has_table_privilege('authenticated', 'public.race_laps', 'insert')
  and not has_table_privilege('anon', 'public.race_lap_audit', 'select')
  and not has_table_privilege('authenticated', 'public.race_lap_audit', 'select'),
  'zero direct client table grants on race_runs, race_laps, race_lap_audit'
);
select is(
  (select count(*)::int from information_schema.columns
   where table_schema = 'public'
     and table_name in ('race_runs', 'race_laps', 'race_lap_audit')
     and (udt_name in ('geometry', 'geography') or column_name ~* '(^|_)(lat|lng|lon|latitude|longitude|coord|coords|fixes|trace_points|raw_gps)')),
  0,
  'no raw GPS coordinate or geometry columns exist on race_runs, race_laps, or race_lap_audit'
);
select ok(
  not has_function_privilege('anon', 'public.get_timing_clock()', 'execute')
  and has_function_privilege('authenticated', 'public.get_timing_clock()', 'execute')
  and not has_function_privilege('anon', 'public.start_race_run(uuid,uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.start_race_run(uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finish_race_run(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.finish_race_run(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.submit_lap_attempt(uuid,uuid,jsonb,jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.submit_lap_attempt(uuid,uuid,jsonb,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.list_my_laps(uuid,integer)', 'execute')
  and has_function_privilege('authenticated', 'public.list_my_laps(uuid,integer)', 'execute')
  and not has_function_privilege('anon', 'public.get_my_run(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.get_my_run(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.get_session_race_results(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.get_session_race_results(uuid)', 'execute'),
  'all 7 timing RPCs are authenticated-only'
);
select ok(
  (select bool_and(prosecdef and proconfig = array['search_path=""'])
   from pg_proc
   where oid in (
     'public.get_timing_clock()'::regprocedure,
     'public.start_race_run(uuid,uuid)'::regprocedure,
     'public.finish_race_run(uuid)'::regprocedure,
     'public.submit_lap_attempt(uuid,uuid,jsonb,jsonb)'::regprocedure,
     'public.list_my_laps(uuid,integer)'::regprocedure,
     'public.get_my_run(uuid)'::regprocedure,
     'public.get_session_race_results(uuid)'::regprocedure
   )),
  'all 7 timing RPCs are SECURITY DEFINER with empty search_path'
);

-- Build approved venue, boundary, closed_circuit track, and point_to_point track.
do $$
declare
  v_admin uuid := 'e8000002-0000-0000-0000-000000000001';
  v_vid uuid; v_bid uuid; v_tc uuid; v_tp uuid; v_av uuid;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_vid := public.admin_create_venue(jsonb_build_object('name', 'M82 Circuit', 'province', 'Jawa Barat'));
  perform public.admin_add_venue_link(v_vid, 'verification_source', 'https://example.org/m82/v', 'src');
  perform public.admin_set_venue_verification(v_vid, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v_vid, 'under_review');
  perform public.admin_set_venue_lifecycle(v_vid, 'approved');

  v_bid := public.admin_create_venue_boundary(v_vid, '{"type":"Polygon","coordinates":[[[106.84,-6.54],[106.86,-6.54],[106.86,-6.52],[106.84,-6.52],[106.84,-6.54]]]}'::jsonb);
  perform public.admin_add_boundary_link(v_bid, 'verification_source', 'https://example.org/m82/b', 'src');
  perform public.admin_set_boundary_verification(v_bid, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(v_bid, 'under_review');
  perform public.admin_set_boundary_lifecycle(v_bid, 'approved');

  v_tc := public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'M82 Full Loop',
    'discipline', 'road_racing',
    'layout_kind', 'closed_circuit',
    'direction', 'counterclockwise',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.535],[106.855,-6.535],[106.855,-6.525],[106.845,-6.525],[106.845,-6.535]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.850,-6.5354],[106.850,-6.5346]]}'::jsonb
  ));
  perform public.admin_add_track_link(v_tc, 'verification_source', 'https://example.org/m82/tc', 'src');
  perform public.admin_set_track_verification(v_tc, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(v_tc, 'under_review');
  perform public.admin_set_track_lifecycle(v_tc, 'approved');

  v_tp := public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'M82 Drag Strip',
    'discipline', 'drag_racing',
    'layout_kind', 'point_to_point',
    'direction', 'forward',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.530],[106.848,-6.530],[106.852,-6.530],[106.855,-6.530]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.846,-6.5304],[106.846,-6.5296]]}'::jsonb,
    'finish_line', '{"type":"LineString","coordinates":[[106.854,-6.5304],[106.854,-6.5296]]}'::jsonb
  ));
  perform public.admin_add_track_link(v_tp, 'verification_source', 'https://example.org/m82/tp', 'src');
  perform public.admin_set_track_verification(v_tp, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(v_tp, 'under_review');
  perform public.admin_set_track_lifecycle(v_tp, 'approved');

  -- Non-drag point_to_point track (hillclimb/stage style) to verify track_session + point_to_point is also rejected
  perform public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'M82 Hill Stage',
    'discipline', 'road_racing',
    'layout_kind', 'point_to_point',
    'direction', 'forward',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.528],[106.848,-6.528],[106.852,-6.528],[106.855,-6.528]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.846,-6.5284],[106.846,-6.5276]]}'::jsonb,
    'finish_line', '{"type":"LineString","coordinates":[[106.854,-6.5284],[106.854,-6.5276]]}'::jsonb
  ));
  perform public.admin_add_track_link((select id from public.track_configurations where name = 'M82 Hill Stage'), 'verification_source', 'https://example.org/m82/tp2', 'src');
  perform public.admin_set_track_verification((select id from public.track_configurations where name = 'M82 Hill Stage'), 'verified', 'fixture');
  perform public.admin_set_track_lifecycle((select id from public.track_configurations where name = 'M82 Hill Stage'), 'under_review');
  perform public.admin_set_track_lifecycle((select id from public.track_configurations where name = 'M82 Hill Stage'), 'approved');

  v_av := public.admin_create_session_venue(v_vid, 'M82 Operator', 'ev/m82', array['track_session','track_day','drag_event']::public.session_category[], 'Jawa Barat');
  insert into pg_temp.m82_ids values ('v', v_vid), ('b', v_bid), ('tc', v_tc), ('tp', v_tp), ('tp2', (select id from public.track_configurations where name = 'M82 Hill Stage')), ('av', v_av);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- Vehicles for r1 (car + moto) and r2 (car)
insert into public.vehicles (id, owner_id, kind, make, model, year, cover_photo_path) values
 ('e8000002-1000-0000-0000-000000000001', 'e8000002-0000-0000-0000-000000000003', 'car', 'Honda', 'Civic Type R', 2023, 'e8000002-0000-0000-0000-000000000003/11111111-1111-1111-1111-111111111111.webp'),
 ('e8000002-1000-0000-0000-000000000002', 'e8000002-0000-0000-0000-000000000003', 'motorcycle', 'Yamaha', 'R1M', 2024, 'e8000002-0000-0000-0000-000000000003/22222222-2222-2222-2222-222222222222.webp'),
 ('e8000002-1000-0000-0000-000000000003', 'e8000002-0000-0000-0000-000000000004', 'car', 'Toyota', 'GR Yaris', 2022, 'e8000002-0000-0000-0000-000000000004/33333333-3333-3333-3333-333333333333.webp');

-- Create 4 sessions:
--   s_race: closed_circuit track_session (vehicle_kind = 'car')
--   s_drag: point_to_point drag_event
--   s_p2p_track: point_to_point track_session (non-drag point_to_point check!)
--   s_ride: meet_up
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
insert into public.sessions (title, category, vehicle_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  values ('M82 Race Car', 'track_session', 'car', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m82_ids where k='av'), (select id from m82_ids where k='tc'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  values ('M82 Drag', 'drag_event', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m82_ids where k='av'), (select id from m82_ids where k='tp'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  values ('M82 P2P Track', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m82_ids where k='av'), (select id from m82_ids where k='tp2'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id)
  values ('M82 Ride', 'meet_up', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m82_ids where k='av'));

select public.transition_session(id, 'published') from public.sessions where title in ('M82 Race Car','M82 Drag','M82 P2P Track','M82 Ride');
select public.transition_session(id, 'open') from public.sessions where title in ('M82 Race Car','M82 Drag','M82 P2P Track','M82 Ride');
reset role;

insert into pg_temp.m82_ids
  select 's_race', id from public.sessions where title = 'M82 Race Car'
  union all select 's_drag', id from public.sessions where title = 'M82 Drag'
  union all select 's_p2p', id from public.sessions where title = 'M82 P2P Track'
  union all select 's_ride', id from public.sessions where title = 'M82 Ride';

-- Admit participants
set local role authenticated;
-- r1 joins all 4
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select public.request_to_join(id) from m82_ids where k in ('s_race','s_drag','s_p2p','s_ride');
-- r2, r3_left, r4_removed, r5_untimed, r6_rejoin_rm join s_race
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000004', true);
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000005', true);
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000006', true);
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000007', true);
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000010', true);
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000011', true);
select public.request_to_join((select id from m82_ids where k='s_race'));

-- Organizer approves all
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select public.approve_join_request(id) from public.session_join_requests where session_id in (select id from m82_ids where k in ('s_race','s_drag','s_p2p','s_ride'));

-- HIGH-2 setup: r7_early_left voluntarily leaves while open, BEFORE check-in and BEFORE session ever starts!
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000011', true);
select public.leave_session((select id from m82_ids where k='s_race'));

-- Edge case setup for r6: leaves voluntarily while open, then rejoins, then gets approved again so they have BOTH a 'left' row and later a 'removed' row!
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000010', true);
select public.leave_session((select id from m82_ids where k='s_race'));
select public.request_to_join((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select public.approve_join_request(id) from public.session_join_requests where session_id = (select id from m82_ids where k='s_race') and requester_id = 'e8000002-0000-0000-0000-000000000010' and status = 'pending';

-- Open check-in & verify all active participants on all 4 sessions
select public.open_check_in(id) from m82_ids where k in ('s_race','s_drag','s_p2p','s_ride');
select public.verify_arrival_manual(p.id) from public.session_participants p where p.session_id in (select id from m82_ids where k in ('s_race','s_drag','s_p2p','s_ride')) and p.status = 'active';
reset role;

-- 2. Pre-start denials
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  '23514', 'session is not accepting timing runs',
  'cannot start_race_run before session enters in_progress'
);
select ok(public.get_timing_clock() is not null, 'authenticated user can read get_timing_clock');
reset role;

-- Start all 4 sessions
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select public.transition_session(id, 'in_progress') from m82_ids where k in ('s_race','s_drag','s_p2p','s_ride');
reset role;

-- Backdate started_at on s_race snapshot by 15 minutes so 120s laps fall inside [started_at, now()] during this pgTAP txn.
alter table public.race_session_configs disable trigger race_session_configs_immutable;
update public.race_session_configs
   set started_at = now() - interval '15 minutes',
       session_starts_at = now() - interval '15 minutes',
       session_ends_at = now() + interval '2 hours'
 where session_id = (select id from m82_ids where k='s_race');
alter table public.race_session_configs enable trigger race_session_configs_immutable;

-- 3. Authorization & eligibility denials on start_race_run
set local role authenticated;
-- Organizer cannot time laps (Decision 3)
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  '23514', 'organizers cannot time laps in their own session',
  'organizer cannot start_race_run'
);
-- Outsider denied (P0002)
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000008', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  'P0002', 'session not found',
  'non-participant cannot start_race_run'
);
-- RIDE session denied (Decision 9)
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_ride')),
  '23514', 'timing is only available for competitive sessions',
  'RIDE session cannot start_race_run'
);
-- Drag point_to_point denied (Decision 2)
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_drag')),
  '23514', 'only closed-circuit layouts are supported for lap timing',
  'drag point_to_point session cannot start_race_run'
);
-- Non-drag point_to_point track_session denied (Decision 2)
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_p2p')),
  '23514', 'only closed-circuit layouts are supported for lap timing',
  'point_to_point track_session cannot start_race_run'
);
-- Vehicle ownership & kind compatibility (Decision 6)
select throws_ok(
  format('select public.start_race_run(%L, %L)', (select id from m82_ids where k='s_race'), 'e8000002-1000-0000-0000-000000000003'),
  'P0002', 'vehicle not found',
  'foreign vehicle_id rejected'
);
select throws_ok(
  format('select public.start_race_run(%L, %L)', (select id from m82_ids where k='s_race'), 'e8000002-1000-0000-0000-000000000002'),
  '23514', 'vehicle kind does not match this session',
  'motorcycle rejected on car-only session'
);
reset role;

-- Arrival verification guard check: simulate missing session_arrivals row for r5_untimed
delete from public.session_arrivals where participant_id = (
  select id from public.session_participants where session_id = (select id from m82_ids where k='s_race') and user_id = 'e8000002-0000-0000-0000-000000000007' and status = 'active'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000007', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  '23514', 'arrival verification is required before timing',
  'unverified arrival participant cannot start_race_run'
);
reset role;

-- Past ends_at denial check
update public.sessions set starts_at = now() - interval '4 hours', ends_at = now() - interval '1 second' where id = (select id from m82_ids where k='s_race');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  '23514', 'session is not accepting timing runs',
  'cannot start_race_run after ends_at'
);
reset role;
update public.sessions set starts_at = now() - interval '15 minutes', ends_at = now() + interval '2 hours' where id = (select id from m82_ids where k='s_race');

-- 4. Valid run creation with optional vehicle binding + lap submissions by r1, r2, r3_left, r4_removed, r6_rejoin_rm
do $$
declare
  v_sid uuid := (select id from m82_ids where k='s_race');
  v_layout extensions.geometry := (select layout from public.race_session_configs where session_id = v_sid);
  v_res jsonb;
  v_run1 uuid; v_run2 uuid; v_run3 uuid; v_run4 uuid; v_run6 uuid;
begin
  -- r1 arms with car vehicle
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
  v_res := public.start_race_run(v_sid, 'e8000002-1000-0000-0000-000000000001');
  v_run1 := (v_res ->> 'run_id')::uuid;
  insert into pg_temp.m82_ids values ('run1', v_run1);

  -- r2 arms with car vehicle
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000004', true);
  v_res := public.start_race_run(v_sid, 'e8000002-1000-0000-0000-000000000003');
  v_run2 := (v_res ->> 'run_id')::uuid;
  insert into pg_temp.m82_ids values ('run2', v_run2);

  -- r3_left arms without vehicle
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000005', true);
  v_res := public.start_race_run(v_sid, null);
  v_run3 := (v_res ->> 'run_id')::uuid;
  insert into pg_temp.m82_ids values ('run3', v_run3);

  -- r4_removed arms without vehicle
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000006', true);
  v_res := public.start_race_run(v_sid, null);
  v_run4 := (v_res ->> 'run_id')::uuid;
  insert into pg_temp.m82_ids values ('run4', v_run4);

  -- r6_rejoin_rm arms without vehicle
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000010', true);
  v_res := public.start_race_run(v_sid, null);
  v_run6 := (v_res ->> 'run_id')::uuid;
  insert into pg_temp.m82_ids values ('run6', v_run6);

  perform set_config('request.jwt.claim.sub', '', true);

  -- Backdate armed_at by 10 minutes on all 5 runs so 100s–130s laps end cleanly before now().
  update public.race_runs set armed_at = now() - interval '10 minutes' where id in (v_run1, v_run2, v_run3, v_run4, v_run6);

  -- Submit laps:
  -- r2 is fastest (step 900ms => ~107.1s), r1 second (step 1000ms => ~119.0s) + a 2nd slower lap (step 1050ms),
  -- r3_left third (step 1100ms => ~130.9s), r4_removed fastest overall (step 850ms => ~101.2s, will be excluded on removal!),
  -- r6_rejoin_rm (step 870ms, will be excluded on removal!).
  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
  perform public.submit_lap_attempt(v_run1, 'a0000001-0000-0000-0000-000000000001', pg_temp.make_valid_loop(v_layout, 10000, 1000, 5, 0.0));
  perform public.submit_lap_attempt(v_run1, 'a0000001-0000-0000-0000-000000000002', pg_temp.make_valid_loop(v_layout, 140000, 1050, 5, 0.00001));

  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000004', true);
  perform public.submit_lap_attempt(v_run2, 'a0000002-0000-0000-0000-000000000001', pg_temp.make_valid_loop(v_layout, 10000, 900, 5, 0.00002));

  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000005', true);
  perform public.submit_lap_attempt(v_run3, 'a0000003-0000-0000-0000-000000000001', pg_temp.make_valid_loop(v_layout, 10000, 1100, 5, -0.00001));

  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000006', true);
  perform public.submit_lap_attempt(v_run4, 'a0000004-0000-0000-0000-000000000001', pg_temp.make_valid_loop(v_layout, 10000, 850, 5, 0.00003));

  perform set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000010', true);
  perform public.submit_lap_attempt(v_run6, 'a0000006-0000-0000-0000-000000000001', pg_temp.make_valid_loop(v_layout, 10000, 870, 5, -0.00002));

  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- Verify vehicle_label snapshot survives vehicle deletion (ON DELETE SET NULL)
select is((select vehicle_label from public.race_runs where id = (select id from m82_ids where k='run1')), 'Honda Civic Type R (2023)', 'vehicle_label snapshotted on run creation');
delete from public.vehicles where id = 'e8000002-1000-0000-0000-000000000001';
select ok(
  (select vehicle_id is null and vehicle_label = 'Honda Civic Type R (2023)' and vehicle_kind = 'car'
   from public.race_runs where id = (select id from m82_ids where k='run1')),
  'deleting vehicle sets race_runs.vehicle_id = NULL while preserving vehicle_label and vehicle_kind'
);

-- 5. Mid-session leave_session and remove_participant freeze open runs immediately
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000005', true);
select public.leave_session((select id from m82_ids where k='s_race'));
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select public.remove_participant((select id from public.session_participants where session_id = (select id from m82_ids where k='s_race') and user_id = 'e8000002-0000-0000-0000-000000000006' and status = 'active'));
select public.remove_participant((select id from public.session_participants where session_id = (select id from m82_ids where k='s_race') and user_id = 'e8000002-0000-0000-0000-000000000010' and status = 'active'));
reset role;

select ok((select status = 'finished' and frozen_at is not null and ended_at is not null from public.race_runs where id = (select id from m82_ids where k='run3')), 'leave_session freezes and finishes active run with laps');
select ok((select status = 'finished' and frozen_at is not null and ended_at is not null from public.race_runs where id = (select id from m82_ids where k='run4')), 'remove_participant freezes and finishes active run');
select is((select count(*)::int from public.race_lap_audit where run_id in ((select id from m82_ids where k='run3'), (select id from m82_ids where k='run4'), (select id from m82_ids where k='run6')) and action = 'run_frozen_membership_ended'), 3, 'membership freeze writes audit rows');

-- 6. Anonymous GROUP results (ADR 0019 §7 / ADR 0014 A7 strictly preserved)
set local role authenticated;
-- r1 sees ranked anonymous board: 3 timed eligible riders (r2 #1, r1 #2 with is_me=true and valid_lap_count=2, r3_left #3); r4_removed, r6_rejoin_rm, and r5_untimed excluded!
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(jsonb_array_length(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results'), 3, 'results board includes only eligible timed riders (r2, r1, r3_left) and excludes removed & untimed riders');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 0) k),
  array['best_lap_ms','best_lap_recorded_at','is_me','rank','valid_lap_count','vehicle_kind','verification_tier'],
  'results row exposes exact anonymous 7-key allowlist (no usernames, UUIDs, avatars, verification_level, or vehicle_label)'
);
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 0 ->> 'rank')::int, 1, 'rank 1 is fastest eligible rider (r2)');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 0 ->> 'is_me')::boolean, false, 'rank 1 has is_me=false for r1');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 1 ->> 'rank')::int, 2, 'rank 2 is r1');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 1 ->> 'is_me')::boolean, true, 'rank 2 has is_me=true for r1');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 1 ->> 'valid_lap_count')::int, 2, 'r1 shows 2 valid laps');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 2 ->> 'is_me')::boolean, false, 'rank 3 (r3_left) has is_me=false for r1');
select is(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 0 ->> 'verification_tier', 'web_unverified', 'verification_tier is web_unverified');
select ok(
  public.get_session_race_results((select id from m82_ids where k='s_race'))::text !~ 'm82_r[0-9]|e8000002-0000|Civic|Yaris|meeting_point|route_geojson',
  'results payload leaks zero peer usernames, UUIDs, vehicle labels, or private session fields'
);

-- Organizer sees board with all is_me=false
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select is(jsonb_array_length(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results'), 3, 'organizer can view anonymous results board');
select is(
  (select count(*)::int from jsonb_array_elements(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results') el where (el ->> 'is_me')::boolean),
  0,
  'organizer sees is_me=false on every competitor row'
);

-- Voluntarily left participant (r3_left) retains results access with is_me=true on rank 3
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000005', true);
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 2 ->> 'is_me')::boolean, true, 'voluntarily left participant retains access to results board with is_me=true on own row');

-- Active untimed participant (r5_untimed) can view board (with all is_me=false) without appearing on it
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000007', true);
select is(jsonb_array_length(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results'), 3, 'active untimed participant can view results board');

-- Removed participant (r4_removed) is denied
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000006', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_race')), null, 'removed participant cannot read results board');

-- Left -> rejoined -> removed participant (r6_rejoin_rm) is ALSO denied!
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000010', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_race')), null, 'left-then-rejoined-then-removed participant cannot read results board');

-- Outsider is denied
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000008', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_race')), null, 'non-participant cannot read results board');

-- HIGH-2 regression: pre-start left participant (left while open, before check-in/start) is denied!
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000011', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_race')), null, 'HIGH-2: participant who left before check-in/start cannot read results board');

-- RIDE & non-closed-circuit (drag / point_to_point) sessions return null (Decision 2, Decision 9, LOW-2)
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_ride')), null, 'RIDE session returns null from get_session_race_results');
select is(public.get_session_race_results((select id from m82_ids where k='s_drag')), null, 'LOW-2: drag point_to_point session returns null from get_session_race_results for participant');
select is(public.get_session_race_results((select id from m82_ids where k='s_p2p')), null, 'LOW-2: point_to_point track_session returns null from get_session_race_results');
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select is(public.get_session_race_results((select id from m82_ids where k='s_drag')), null, 'LOW-2: drag point_to_point session returns null from get_session_race_results for organizer');

-- 7. Personal history & owner-only isolation (list_my_laps, get_my_run, finish_race_run)
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(jsonb_array_length(public.list_my_laps((select id from m82_ids where k='s_race'), 50)), 2, 'r1 sees both of their own laps in list_my_laps');
select is(public.get_my_run((select id from m82_ids where k='run1')) ->> 'vehicle_label', 'Honda Civic Type R (2023)', 'r1 can read own run via get_my_run');
select is(public.get_my_run((select id from m82_ids where k='run2')), null, 'r1 cannot read r2 run via get_my_run');
select throws_ok(
  format('select public.finish_race_run(%L)', (select id from m82_ids where k='run2')),
  'P0002', 'run not found',
  'r1 cannot finish r2 run'
);
select is(public.finish_race_run((select id from m82_ids where k='run1')) ->> 'status', 'finished', 'r1 finishes own running run');
select is(public.finish_race_run((select id from m82_ids where k='run1')) ->> 'status', 'finished', 'finish_race_run is idempotent');

-- Per-session 10-run cap check for r1 (already has 1 run; create 9 more -> 10th succeeds, 11th fails)
do $$
declare
  i integer;
  v_sid uuid := (select id from m82_ids where k='s_race');
begin
  for i in 2..10 loop
    perform public.start_race_run(v_sid, null);
  end loop;
end $$;
select throws_ok(
  format('select public.start_race_run(%L)', (select id from m82_ids where k='s_race')),
  '23514', 'maximum timing runs per session reached',
  '11th timing run in same session is rejected by DB cap'
);
reset role;

-- Only 1 run stays open ('armed'/'running') for r1 (previous runs auto-closed) AND auto-closes are audited (LOW-3)
select is(
  (select count(*)::int from public.race_runs where session_id = (select id from m82_ids where k='s_race') and user_id = 'e8000002-0000-0000-0000-000000000003' and status in ('armed','running')),
  1,
  'starting a new run closes prior open runs so at most 1 run is open per rider'
);
select is(
  (select count(*)::int from public.race_lap_audit where action = 'run_finished' and run_id in (select id from public.race_runs where session_id = (select id from m82_ids where k='s_race') and user_id = 'e8000002-0000-0000-0000-000000000003')),
  9,
  'LOW-3: manual finish (1) + auto-closing prior open runs on start_race_run (8) all write run_finished audit rows'
);

-- 8. Post-completion & post-ends_at behavior: results stay readable while private access expires strictly at ends_at
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000002', true);
select public.transition_session((select id from m82_ids where k='s_race'), 'completed');
reset role;

-- Open runs auto-closed on session completion
select is(
  (select count(*)::int from public.race_runs where session_id = (select id from m82_ids where k='s_race') and status in ('armed','running')),
  0,
  'completing session closes all remaining open race_runs'
);

-- Push session strictly past ends_at
update public.sessions set starts_at = now() - interval '4 hours', ends_at = now() - interval '1 minute' where id = (select id from m82_ids where k='s_race');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(public.get_joined_session((select id from m82_ids where k='s_race')), null, 'private get_joined_session still expires strictly at ends_at');
select is(public.get_race_session_config((select id from m82_ids where k='s_race')), null, 'participant get_race_session_config expires strictly after completion/ends_at');
select is(jsonb_array_length(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results'), 3, 'results-only get_session_race_results stays readable after completion and ends_at');
select is(public.get_session_race_results((select id from m82_ids where k='s_race')) ->> 'session_status', 'completed', 'results-only endpoint reflects completed session status');
reset role;

-- 9. race_lap_audit append-only guard
select throws_ok(
  'update public.race_lap_audit set server_lap_ms = 1 where id = (select min(id) from public.race_lap_audit)',
  '23514', 'race_lap_audit is append-only',
  'race_lap_audit blocks UPDATE'
);
select throws_ok(
  'delete from public.race_lap_audit where id = (select min(id) from public.race_lap_audit)',
  '23514', 'race_lap_audit is append-only',
  'race_lap_audit blocks DELETE'
);

-- 10. Account deletion cascades (ADR 0019 §7)
-- 10a. Participant (r2) deletes account: their runs/laps cascade-delete; remaining riders re-rank 1..2; audit survives with zero PII
delete from auth.users where id = 'e8000002-0000-0000-0000-000000000004';
select is((select count(*)::int from public.race_runs where id = (select id from m82_ids where k='run2')), 0, 'participant account deletion cascades to race_runs');
select is((select count(*)::int from public.race_laps where run_id = (select id from m82_ids where k='run2')), 0, 'participant account deletion cascades to race_laps');
select ok((select count(*)::int >= 1 from public.race_lap_audit where run_id = (select id from m82_ids where k='run2')), 'append-only PII-free race_lap_audit survives participant deletion');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(jsonb_array_length(public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results'), 2, 'deleted participant disappears from group results');
select is((public.get_session_race_results((select id from m82_ids where k='s_race')) -> 'results' -> 0 ->> 'is_me')::boolean, true, 'r1 cleanly re-ranks to #1 after r2 deletes account');
reset role;

-- 10b. Organizer deletes account: succeeds without FK error; session_id/participant_id SET NULL; r1 personal history survives; group results & submit fail closed!
select lives_ok(
  $$delete from auth.users where id = 'e8000002-0000-0000-0000-000000000002'$$,
  'organizer account deletion succeeds cleanly with live race_session_configs, race_runs and race_laps'
);
select ok(
  (select session_id is null and participant_id is null from public.race_runs where id = (select id from m82_ids where k='run1')),
  'organizer deletion sets race_runs.session_id and participant_id to NULL'
);
select ok(
  (select count(*)::int = 2 and bool_and(session_id is null) from public.race_laps where run_id = (select id from m82_ids where k='run1')),
  'organizer deletion preserves r1 race_laps with session_id = NULL'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000002-0000-0000-0000-000000000003', true);
select is(jsonb_array_length(public.list_my_laps(null, 50)), 2, 'r1 personal lap history survives organizer account deletion');
select is(public.list_my_laps(null, 50) -> 0 ->> 'track_name', 'M82 Full Loop', 'surviving personal history retains immutable track_name snapshot');
select is(public.list_my_laps(null, 50) -> 0 ->> 'session_id', null, 'surviving personal history has session_id = null after organizer deletion');
select is(public.get_session_race_results((select id from m82_ids where k='s_race')), null, 'group results fail closed after organizer/session deletion');
select throws_ok(
  format('select public.submit_lap_attempt(%L, %L, %L::jsonb)',
    (select id from m82_ids where k='run1'),
    'a0000001-0000-0000-0000-000000000099',
    '[{"t_mono_ms":1000,"t_gps_ms":1735000001000,"lat":-6.535,"lng":106.849,"acc_m":5},{"t_mono_ms":2000,"t_gps_ms":1735000002000,"lat":-6.535,"lng":106.851,"acc_m":5}]'
  ),
  'P0002', 'session no longer exists',
  'submit_lap_attempt fails closed when session has been deleted'
);
reset role;

select * from finish();
rollback;
