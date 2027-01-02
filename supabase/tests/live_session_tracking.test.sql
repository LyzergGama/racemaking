begin;
select plan(43);

-- Fixtures: organizer, rider1 (active), rider2 (active), outsider (never joined), pending_user (pending only)
insert into auth.users (id, raw_user_meta_data) values
  ('f2000000-0000-0000-0000-000000000001', '{"username":"live_org"}'),
  ('f2000000-0000-0000-0000-000000000002', '{"username":"live_r1"}'),
  ('f2000000-0000-0000-0000-000000000003', '{"username":"live_r2"}'),
  ('f2000000-0000-0000-0000-000000000004', '{"username":"live_out"}'),
  ('f2000000-0000-0000-0000-000000000005', '{"username":"live_pend"}');

insert into storage.objects (bucket_id, name) values
  ('vehicle-photos', 'f2000000-0000-0000-0000-000000000002/11111111-1111-4111-8111-111111111111.webp'),
  ('vehicle-photos', 'f2000000-0000-0000-0000-000000000003/22222222-2222-4222-8222-222222222222.webp');

insert into public.vehicles (id, owner_id, kind, make, model, year, cover_photo_path) values
  ('f2100000-0000-0000-0000-000000000002', 'f2000000-0000-0000-0000-000000000002', 'motorcycle', 'Yamaha', 'R1M', 2024, 'f2000000-0000-0000-0000-000000000002/11111111-1111-4111-8111-111111111111.webp'),
  ('f2100000-0000-0000-0000-000000000003', 'f2000000-0000-0000-0000-000000000003', 'motorcycle', 'Ducati', 'Panigale V4', 2024, 'f2000000-0000-0000-0000-000000000003/22222222-2222-4222-8222-222222222222.webp');

-- Active group ride session starting in 30 mins (within 2h start window) with linked route
insert into public.sessions (id, organizer_id, title, category, session_kind, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
  ('f2200000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-000000000001', 'Night Run Live', 'convoy', 'group_ride', 'open', now() + interval '30 minutes', now() + interval '4 hours', 20, 'SRID=4326;POINT(106.820 -6.200)', true);

insert into public.routes (id, owner_id, session_id, title, geometry, waypoints) values
  ('f2300000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-000000000001', 'f2200000-0000-0000-0000-000000000001', 'Sudirman Run',
   'SRID=4326;LINESTRING(106.820 -6.200, 106.820 -6.210, 106.820 -6.220)',
   '[{"lat":-6.200,"lng":106.820},{"lat":-6.210,"lng":106.820},{"lat":-6.220,"lng":106.820}]'::jsonb);

-- Approve rider1 & rider2 via proper vehicle-backed RPCs; pending_user stays pending
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000002', true);
create temp table pg_temp.live_reqs (k text, id uuid);
grant select, insert on pg_temp.live_reqs to authenticated;
insert into pg_temp.live_reqs values ('r1', public.request_to_join_with_vehicle('f2200000-0000-0000-0000-000000000001', 'f2100000-0000-0000-0000-000000000002'));
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000003', true);
insert into pg_temp.live_reqs values ('r2', public.request_to_join_with_vehicle('f2200000-0000-0000-0000-000000000001', 'f2100000-0000-0000-0000-000000000003'));
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000005', true);
insert into pg_temp.live_reqs values ('pend', public.request_to_join('f2200000-0000-0000-0000-000000000001'));

select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.approve_join_request((select id from pg_temp.live_reqs where k = 'r1'))$$, 'approve rider1');
select lives_ok($$select public.approve_join_request((select id from pg_temp.live_reqs where k = 'r2'))$$, 'approve rider2');
reset role;

-- 1. Security & Realtime hygiene checks
select ok((select relrowsecurity from pg_class where oid = 'public.session_live_locations'::regclass), 'RLS enabled on session_live_locations');
select ok((select relrowsecurity from pg_class where oid = 'public.session_route_alerts'::regclass), 'RLS enabled on session_route_alerts');
select ok(
  not has_table_privilege('anon', 'public.session_live_locations', 'SELECT')
  and not has_table_privilege('authenticated', 'public.session_live_locations', 'INSERT')
  and not has_table_privilege('authenticated', 'public.session_live_locations', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.session_live_locations', 'DELETE'),
  'no direct client write grants on session_live_locations and zero anon read'
);
select ok(
  not has_table_privilege('authenticated', 'public.session_route_alerts', 'SELECT')
  and not has_table_privilege('authenticated', 'public.session_route_alerts', 'INSERT'),
  'zero direct client privileges on session_route_alerts'
);
select ok(
  not has_function_privilege('anon', 'public.upsert_live_location(uuid,double precision,double precision,double precision,double precision,double precision,timestamptz,boolean,boolean,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.get_session_roster(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.report_session_route_alert(uuid,uuid,text,integer,integer)', 'execute'),
  'anon cannot execute live tracking RPCs'
);
select ok(
  (select relreplident from pg_class where oid = 'public.session_live_locations'::regclass) = 'f',
  'session_live_locations uses REPLICA IDENTITY FULL for clean Realtime DELETE broadcasts'
);

-- 2. Simultaneous multi-participant live updates + PostGIS route progress computation
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000002', true);
select is(
  (public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.205, 106.820, 8, 180, 15, now())->>'accepted')::boolean,
  true,
  'rider1 shares live location along route'
);
select ok(
  (select route_progress_m > 400 and off_route_distance_m < 20 from public.session_live_locations where user_id = 'f2000000-0000-0000-0000-000000000002'),
  'server computes PostGIS route progress and on-route distance for rider1'
);

-- Immediate rapid write within 800ms is throttled cleanly without failing
select is(
  (public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.2051, 106.820, 8, 180, 15, now())->>'throttled')::boolean,
  true,
  'rapid burst writes under 800ms are rate-throttled cleanly'
);

-- Rider 2 simultaneously shares off-route position
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000003', true);
select is(
  (public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.20543, 106.83123, 10, 90, 12, now(), true, false, false)->>'accepted')::boolean,
  true,
  'rider2 shares live location simultaneously'
);
select ok(
  (select off_route_distance_m > 400 from public.session_live_locations where user_id = 'f2000000-0000-0000-0000-000000000003'),
  'server detects rider2 off-route distance > 400m'
);
select is(
  (select count(*)::int from public.session_live_locations where session_id = 'f2200000-0000-0000-0000-000000000001'),
  2,
  'active participant sees both sharing participants via RLS'
);

-- Invalid / stale / poor-accuracy GPS fixes rejected
select throws_ok(
  $$select public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.205, 106.825, 650, 90, 12, now())$$,
  '22023', 'invalid live location reading', 'accuracy > 500m rejected'
);
select throws_ok(
  $$select public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.205, 106.825, 10, 90, 12, now() - interval '60 seconds')$$,
  '22023', 'stale or future GPS fix rejected', 'stale fix older than 30s rejected'
);

-- 3. Authorized roster shows vehicle snapshot + live location; outsider & pending get NULL / 0 rows
select is(
  jsonb_array_length(public.get_session_roster('f2200000-0000-0000-0000-000000000001')->'participants'),
  2,
  'authorized participant reads active session roster with 2 participants'
);
select ok(
  exists (
    select 1 from jsonb_array_elements(public.get_session_roster('f2200000-0000-0000-0000-000000000001')->'participants') p
    where p->>'username' = 'live_r1'
      and p->'vehicle_snapshot'->>'model' = 'R1M'
      and (p->>'is_sharing')::boolean = true
  ),
  'roster includes participant vehicle snapshot and live sharing status'
);

-- Outsider cannot read live locations or roster or write
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000004', true);
select is((select count(*)::int from public.session_live_locations), 0, 'outsider sees 0 live location rows');
select is(public.get_session_roster('f2200000-0000-0000-0000-000000000001'), null::jsonb, 'outsider gets NULL roster');
select throws_ok(
  $$select public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.205, 106.820, 8, 180, 15, now())$$,
  'P0002', 'session not found', 'outsider cannot share location into session (no existence oracle)'
);

-- Pending requester cannot read live locations or roster
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000005', true);
select is((select count(*)::int from public.session_live_locations), 0, 'pending requester sees 0 live location rows');
select is(public.get_session_roster('f2200000-0000-0000-0000-000000000001'), null::jsonb, 'pending requester gets NULL roster');

-- Public discovery NEVER leaks live participant locations
reset role; set local role anon;
select ok(
  public.sessions_nearby(-6.20, 106.82)::text !~ 'live_r1|live_r2|Panigale|R1M|106\.83123|-6\.20543',
  'public sessions_nearby exposes zero live participant coordinates or vehicle info'
);

-- 4. Route monitoring alert deduplication & organizer notification
reset role;
-- Verify arrivals & start session so it is in_progress
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.open_check_in('f2200000-0000-0000-0000-000000000001', 100)$$, 'organizer opens check-in');
select lives_ok($$select public.verify_arrival_manual((select id from public.session_participants where session_id = 'f2200000-0000-0000-0000-000000000001' and user_id = 'f2000000-0000-0000-0000-000000000002'))$$, 'verify rider1');
select lives_ok($$select public.verify_arrival_manual((select id from public.session_participants where session_id = 'f2200000-0000-0000-0000-000000000001' and user_id = 'f2000000-0000-0000-0000-000000000003'))$$, 'verify rider2');
select lives_ok($$select public.transition_session('f2200000-0000-0000-0000-000000000001', 'in_progress')$$, 'start session');

-- First off-route alert succeeds and notifies organizer
select is(
  (public.report_session_route_alert('f2200000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-000000000003', 'off_route', 450, 180)->>'sent')::boolean,
  true,
  'organizer receives off-route alert for actively moving participant'
);
-- Duplicate alert within cooldown is deduplicated (no spam)
select is(
  public.report_session_route_alert('f2200000-0000-0000-0000-000000000001', 'f2000000-0000-0000-0000-000000000003', 'off_route', 480, 180)->>'reason',
  'cooldown_active',
  'duplicate off-route alert suppressed during cooldown'
);
select is(
  (select count(*)::int from public.list_my_notifications_v2() where kind = 'participant_off_route'),
  1,
  'exactly one organizer notification stored'
);
select ok(
  (select metadata::text from public.list_my_notifications_v2() where kind = 'participant_off_route' limit 1) !~ '106\.83123|-6\.20543',
  'route alert notification stores zero raw coordinates'
);

-- 5. Stop sharing & leaving immediately clears live locations and revokes access
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000002', true);
select lives_ok($$select public.stop_live_location('f2200000-0000-0000-0000-000000000001')$$, 'rider1 explicitly disables sharing');
select is(
  (select count(*)::int from public.session_live_locations where user_id = 'f2000000-0000-0000-0000-000000000002'),
  0,
  'stop_live_location deletes row immediately'
);

-- Rider 2 leaves session -> trigger immediately clears rider2's live location and revokes access
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000003', true);
select lives_ok($$select public.leave_session('f2200000-0000-0000-0000-000000000001')$$, 'rider2 leaves active session');
select is((select count(*)::int from public.session_live_locations), 0, 'leaving participant loses live access immediately');
select is(public.get_session_roster('f2200000-0000-0000-0000-000000000001'), null::jsonb, 'leaving participant loses roster access immediately');

reset role;
select is(
  (select count(*)::int from public.session_live_locations where session_id = 'f2200000-0000-0000-0000-000000000001' and user_id = 'f2000000-0000-0000-0000-000000000003'),
  0,
  'leaving trigger purged rider2 live row from database'
);

-- 6. Session completion purges all remaining live locations; expired ends_at blocks access immediately
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000001', true);
select lives_ok(
  $$select public.upsert_live_location('f2200000-0000-0000-0000-000000000001', -6.205, 106.820, 8, 180, 10, now())$$,
  'organizer shares live location'
);
select lives_ok(
  $$select public.transition_session('f2200000-0000-0000-0000-000000000001', 'completed')$$,
  'organizer completes session'
);
reset role;
select is(
  (select count(*)::int from public.session_live_locations where session_id = 'f2200000-0000-0000-0000-000000000001'),
  0,
  'completing session deletes all live locations via trigger'
);

-- Verify strict ends_at expiry blocks read/write even while status is open
insert into public.sessions (id, organizer_id, title, category, session_kind, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
  ('f2200000-0000-0000-0000-000000000009', 'f2000000-0000-0000-0000-000000000001', 'Expired Live', 'meet_up', 'meet_up', 'open', now() + interval '1 hour', now() + interval '2 hours', 10, 'SRID=4326;POINT(106.82 -6.20)', true);
update public.sessions set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' where id = 'f2200000-0000-0000-0000-000000000009';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f2000000-0000-0000-0000-000000000001', true);
select throws_ok(
  $$select public.upsert_live_location('f2200000-0000-0000-0000-000000000009', -6.20, 106.82, 8, 90, 5, now())$$,
  'P0002', 'session not found', 'expired session past ends_at rejects live location writes'
);
select is(
  public.get_session_roster('f2200000-0000-0000-0000-000000000009'),
  null::jsonb,
  'expired session past ends_at returns NULL roster'
);

select * from finish();
rollback;
