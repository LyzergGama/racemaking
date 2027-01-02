begin;
select plan(24);

-- Fixtures: driver1, driver2
insert into auth.users (id, raw_user_meta_data) values
  ('f3000000-0000-0000-0000-000000000001', '{"username":"tel_d1"}'),
  ('f3000000-0000-0000-0000-000000000002', '{"username":"tel_d2"}');

insert into storage.objects (bucket_id, name) values
  ('vehicle-photos', 'f3000000-0000-0000-0000-000000000001/11111111-1111-4111-8111-111111111111.webp');

insert into public.vehicles (id, owner_id, kind, make, model, year, cover_photo_path) values
  ('f3100000-0000-0000-0000-000000000001', 'f3000000-0000-0000-0000-000000000001', 'motorcycle', 'Honda', 'CBR250RR', 2024, 'f3000000-0000-0000-0000-000000000001/11111111-1111-4111-8111-111111111111.webp');

-- 1. Security & isolation checks (completely separate from Phase 8 race_runs/race_laps)
select ok((select relrowsecurity from pg_class where oid = 'public.drive_recordings'::regclass), 'RLS enabled on drive_recordings');
select ok(
  not has_table_privilege('anon', 'public.drive_recordings', 'SELECT')
  and not has_table_privilege('authenticated', 'public.drive_recordings', 'INSERT')
  and not has_table_privilege('authenticated', 'public.drive_recordings', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.drive_recordings', 'DELETE'),
  'no direct client write privileges on drive_recordings and zero anon read'
);
select ok(
  not has_function_privilege('anon', 'public.save_drive_recording(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.list_my_drives(integer)', 'execute')
  and not has_function_privilege('anon', 'public.get_my_drive(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.delete_my_drive(uuid)', 'execute'),
  'anon cannot execute any drive telemetry RPC'
);
select ok(
  (select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p
    where p.oid in (
      'public.save_drive_recording(jsonb)'::regprocedure,
      'public.list_my_drives(integer)'::regprocedure,
      'public.get_my_drive(uuid)'::regprocedure,
      'public.delete_my_drive(uuid)'::regprocedure
    )),
  'all drive telemetry RPCs are SECURITY DEFINER with empty search_path'
);

-- 2. Save valid finished drive with route geometry & vehicle snapshot
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f3000000-0000-0000-0000-000000000001', true);

create temp table pg_temp.drive_ids (id uuid);
grant select, insert on pg_temp.drive_ids to authenticated;

insert into pg_temp.drive_ids values (
  public.save_drive_recording(jsonb_build_object(
    'title', 'Sentul Practice Run',
    'status', 'finished',
    'vehicle_id', 'f3100000-0000-0000-0000-000000000001',
    'started_at', now() - interval '15 minutes',
    'ended_at', now(),
    'duration_ms', 900000,
    'paused_ms', 0,
    'distance_m', 12450,
    'avg_speed_kmh', 49.8,
    'top_speed_kmh', 142.5,
    'zero_to_hundred_ms', 6420,
    'best_100m_ms', 4150,
    'best_200m_ms', 7820,
    'best_400m_ms', 14120,
    'best_1000m_ms', 29800,
    'max_lean_left_deg', 38.4,
    'max_lean_right_deg', 41.2,
    'lean_estimation_method', 'gps_imu_fused',
    'gps_sample_count', 850,
    'valid_sample_count', 832,
    'rejected_sample_count', 18,
    'imu_supported', true,
    'imu_permission_granted', true,
    'quality_notes', jsonb_build_array('imu_fused_lean_estimate'),
    'route_geometry', jsonb_build_object(
      'type', 'LineString',
      'coordinates', jsonb_build_array(
        jsonb_build_array(106.820, -6.200),
        jsonb_build_array(106.830, -6.210),
        jsonb_build_array(106.840, -6.220)
      )
    )
  ))
);

select is((select count(*)::int from pg_temp.drive_ids where id is not null), 1, 'valid finished drive saved');
select is(jsonb_array_length(public.list_my_drives(20)), 1, 'driver1 lists their saved drive');
select is(public.get_my_drive((select id from pg_temp.drive_ids))->>'title', 'Sentul Practice Run', 'driver1 reads drive title');
select is((public.get_my_drive((select id from pg_temp.drive_ids))->>'zero_to_hundred_ms')::integer, 6420, '0-100 km/h persisted');
select is((public.get_my_drive((select id from pg_temp.drive_ids))->>'best_400m_ms')::integer, 14120, '400m split persisted');
select is(public.get_my_drive((select id from pg_temp.drive_ids))->>'lean_estimation_method', 'gps_imu_fused', 'lean estimation method labeled');
select is(public.get_my_drive((select id from pg_temp.drive_ids))->'vehicle_snapshot'->>'model', 'CBR250RR', 'vehicle snapshot captured');
select is(public.get_my_drive((select id from pg_temp.drive_ids))->'route_geometry'->>'type', 'LineString', 'route LineString returned for history visualization');

-- Verify zero writes leaked into Phase 8 RACE timing tables
reset role;
select is((select count(*)::int from public.race_runs), 0, 'drive telemetry does not touch race_runs');
select is((select count(*)::int from public.race_laps), 0, 'drive telemetry does not touch race_laps');

-- 3. Physical validation rejects fabricated/absurd values
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f3000000-0000-0000-0000-000000000001', true);
select throws_ok(
  $$select public.save_drive_recording(jsonb_build_object(
    'title', 'Bad Speed', 'status', 'finished',
    'started_at', now() - interval '5 minutes', 'ended_at', now(),
    'duration_ms', 300000, 'distance_m', 5000, 'top_speed_kmh', 950
  ))$$,
  '23514', null, 'absurd top speed > 400 km/h rejected'
);
select throws_ok(
  $$select public.save_drive_recording(jsonb_build_object(
    'title', 'Bad Lean', 'status', 'finished',
    'started_at', now() - interval '5 minutes', 'ended_at', now(),
    'duration_ms', 300000, 'distance_m', 5000, 'max_lean_left_deg', 85
  ))$$,
  '23514', null, 'absurd lean angle > 65 deg rejected'
);
select throws_ok(
  $$select public.save_drive_recording(jsonb_build_object(
    'title', 'Bad 0-100', 'status', 'finished',
    'started_at', now() - interval '5 minutes', 'ended_at', now(),
    'duration_ms', 300000, 'distance_m', 5000, 'zero_to_hundred_ms', 200
  ))$$,
  '23514', null, 'absurd 0-100 time < 1500ms rejected'
);
select throws_ok(
  $$select public.save_drive_recording(jsonb_build_object(
    'title', 'Bad Status', 'status', 'auto_completed',
    'started_at', now() - interval '5 minutes', 'ended_at', now(),
    'duration_ms', 300000, 'distance_m', 5000
  ))$$,
  '22023', null, 'unknown drive status rejected'
);

-- Interrupted recording with null performance splits succeeds cleanly (no fabricated values)
select lives_ok(
  $$select public.save_drive_recording(jsonb_build_object(
    'title', 'Interrupted Commute',
    'status', 'interrupted',
    'started_at', now() - interval '2 minutes',
    'ended_at', now(),
    'duration_ms', 120000,
    'paused_ms', 30000,
    'distance_m', 420,
    'lean_estimation_method', 'unavailable',
    'interruption_reason', 'gps_lost'
  ))$$,
  'interrupted drive with null splits saves honestly without fabricated readings'
);

-- 4. Strict owner-only isolation: driver2 sees nothing and cannot delete driver1's drive
select set_config('request.jwt.claim.sub', 'f3000000-0000-0000-0000-000000000002', true);
select is(jsonb_array_length(public.list_my_drives(20)), 0, 'driver2 lists 0 drives');
select is(public.get_my_drive((select id from pg_temp.drive_ids)), null::jsonb, 'driver2 gets NULL for driver1 drive');
select throws_ok(
  $$select public.delete_my_drive((select id from pg_temp.drive_ids))$$,
  'P0002', 'drive not found', 'driver2 cannot delete driver1 drive (no existence oracle)'
);

-- 5. Owner can delete their own drive
select set_config('request.jwt.claim.sub', 'f3000000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.delete_my_drive((select id from pg_temp.drive_ids))$$, 'driver1 deletes own drive');
select is(public.get_my_drive((select id from pg_temp.drive_ids)), null::jsonb, 'deleted drive no longer readable');

select * from finish();
rollback;
