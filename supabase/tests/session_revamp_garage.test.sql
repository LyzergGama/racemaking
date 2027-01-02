begin;
select plan(43);

-- Fixtures: organizer, rider1 (with 2 garage vehicles), rider2 (empty garage), admin
insert into auth.users (id, raw_user_meta_data) values
  ('f1000000-0000-0000-0000-000000000001', '{"username":"revamp_org"}'),
  ('f1000000-0000-0000-0000-000000000002', '{"username":"revamp_r1"}'),
  ('f1000000-0000-0000-0000-000000000003', '{"username":"revamp_r2"}'),
  ('f1000000-0000-0000-0000-000000000009', '{"username":"revamp_adm"}');

update public.profiles set role = 'admin' where id = 'f1000000-0000-0000-0000-000000000009';

-- Storage objects for rider1's two vehicles
insert into storage.objects (bucket_id, name) values
  ('vehicle-photos', 'f1000000-0000-0000-0000-000000000002/11111111-1111-4111-8111-111111111111.webp'),
  ('vehicle-photos', 'f1000000-0000-0000-0000-000000000002/22222222-2222-4222-8222-222222222222.webp');

-- Rider 1 garage vehicles: 1 motorcycle (default) and 1 car
insert into public.vehicles (id, owner_id, kind, make, model, year, cover_photo_path) values
  ('f1100000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000002', 'motorcycle', 'Kawasaki', 'ZX-25R', 2024, 'f1000000-0000-0000-0000-000000000002/11111111-1111-4111-8111-111111111111.webp'),
  ('f1100000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000002', 'car', 'Honda', 'Civic Type R', 2023, 'f1000000-0000-0000-0000-000000000002/22222222-2222-4222-8222-222222222222.webp');

-- Approved closed-course venue + catalogue venue + boundary + tracks (built through real admin RPCs)
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
  ('f1300000-0000-0000-0000-000000000001', 'Revamp International Circuit', 'Revamp Ops', 'SRID=4326;POINT(106.857 -6.533)', 'Jawa Barat', array['track_day','drag_event','track_session']::public.session_category[], true, 'evidence/revamp.pdf', 'verified', now(), 'f1000000-0000-0000-0000-000000000009');

create temp table pg_temp.revamp_ids (k text primary key, id uuid not null) on commit drop;
grant select, insert on pg_temp.revamp_ids to authenticated;
grant select on pg_temp.revamp_ids to anon;

do $$
declare
  v uuid;
  b uuid;
  t_circuit uuid;
  t_drag uuid;
begin
  perform set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000009', true);
  v := public.admin_create_venue(jsonb_build_object('name', 'Revamp International Circuit', 'venue_type', 'circuit', 'province', 'Jawa Barat'));
  perform public.admin_add_venue_link(v, 'verification_source', 'https://example.org/revamp/venue', 'fixture');
  perform public.admin_set_venue_verification(v, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v, 'under_review');
  perform public.admin_set_venue_lifecycle(v, 'approved');

  b := public.admin_create_venue_boundary(v, '{"type":"Polygon","coordinates":[[[106.850,-6.540],[106.865,-6.540],[106.865,-6.525],[106.850,-6.525],[106.850,-6.540]]]}'::jsonb);
  perform public.admin_add_boundary_link(b, 'verification_source', 'https://example.org/revamp/boundary', 'fixture');
  perform public.admin_set_boundary_verification(b, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(b, 'under_review');
  perform public.admin_set_boundary_lifecycle(b, 'approved');

  perform public.admin_link_approved_venue('f1300000-0000-0000-0000-000000000001', v, 'fixture');

  t_circuit := public.admin_create_track_configuration(v, '{
    "name": "Full Circuit",
    "discipline": "road_racing",
    "layout_kind": "closed_circuit",
    "direction": "counterclockwise",
    "layout": {"type":"LineString","coordinates":[[106.854,-6.535],[106.860,-6.535],[106.860,-6.530],[106.854,-6.530],[106.854,-6.535]]},
    "start_finish_line": {"type":"LineString","coordinates":[[106.857,-6.5352],[106.857,-6.5348]]}
  }'::jsonb);
  perform public.admin_add_track_link(t_circuit, 'verification_source', 'https://example.org/revamp/circuit', 'fixture');
  perform public.admin_set_track_verification(t_circuit, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(t_circuit, 'under_review');
  perform public.admin_set_track_lifecycle(t_circuit, 'approved');

  t_drag := public.admin_create_track_configuration(v, '{
    "name": "Drag Strip 402m",
    "discipline": "drag_racing",
    "layout_kind": "point_to_point",
    "direction": "forward",
    "layout": {"type":"LineString","coordinates":[[106.853,-6.534],[106.856,-6.534],[106.856,-6.5335],[106.859,-6.5335]]},
    "start_finish_line": {"type":"LineString","coordinates":[[106.8535,-6.5342],[106.8535,-6.5338]]},
    "finish_line": {"type":"LineString","coordinates":[[106.8585,-6.5337],[106.8585,-6.5333]]}
  }'::jsonb);
  perform public.admin_add_track_link(t_drag, 'verification_source', 'https://example.org/revamp/drag', 'fixture');
  perform public.admin_set_track_verification(t_drag, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(t_drag, 'under_review');
  perform public.admin_set_track_lifecycle(t_drag, 'approved');

  insert into pg_temp.revamp_ids values ('t:circuit', t_circuit), ('t:drag', t_drag);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- Saved routes owned by organizer: one inside venue boundary, one outside venue boundary (for touring/group ride)
insert into public.routes (id, owner_id, title, geometry, waypoints) values
  ('f1400000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001', 'Venue Inner Loop',
   'SRID=4326;LINESTRING(106.854 -6.535, 106.859 -6.535, 106.859 -6.531)',
   '[{"lat":-6.535,"lng":106.854},{"lat":-6.535,"lng":106.859},{"lat":-6.531,"lng":106.859}]'::jsonb),
  ('f1400000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000001', 'Outside Road Route',
   'SRID=4326;LINESTRING(106.800 -6.200, 106.820 -6.210, 106.840 -6.220)',
   '[{"lat":-6.200,"lng":106.800},{"lat":-6.210,"lng":106.820},{"lat":-6.220,"lng":106.840}]'::jsonb);

-- 1. Security hygiene on new functions
select ok(
  has_function_privilege('authenticated', 'public.set_default_vehicle(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.set_default_vehicle(uuid)', 'execute'),
  'set_default_vehicle is authenticated-only'
);
select ok(
  has_function_privilege('authenticated', 'public.request_to_join_with_vehicle(uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.request_to_join_with_vehicle(uuid,uuid)', 'execute'),
  'request_to_join_with_vehicle is authenticated-only'
);
select ok(
  has_function_privilege('authenticated', 'public.update_my_participant_vehicle(uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.update_my_participant_vehicle(uuid,uuid)', 'execute'),
  'update_my_participant_vehicle is authenticated-only'
);
select ok(
  has_function_privilege('anon', 'public.sessions_global_premium(double precision,double precision,public.vehicle_kind,text,text)', 'execute')
  and has_function_privilege('authenticated', 'public.sessions_global_premium(double precision,double precision,public.vehicle_kind,text,text)', 'execute'),
  'sessions_global_premium is callable by anon and authenticated'
);
select ok(
  not has_column_privilege('authenticated', 'public.sessions', 'touring_checkpoints', 'SELECT'),
  'touring_checkpoints precise coords are not directly selectable on public.sessions'
);

-- 2. Default vehicle RPC
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000002', true);
select lives_ok($$select public.set_default_vehicle('f1100000-0000-0000-0000-000000000001')$$, 'rider1 sets motorcycle as default vehicle');
select is((select is_default from public.vehicles where id = 'f1100000-0000-0000-0000-000000000001'), true, 'default flag persisted');
select lives_ok($$select public.set_default_vehicle('f1100000-0000-0000-0000-000000000002')$$, 'rider1 switches default to car');
select is((select count(*)::int from public.vehicles where owner_id = 'f1000000-0000-0000-0000-000000000002' and is_default = true), 1, 'only one default vehicle per owner');
select lives_ok($$select public.set_default_vehicle('f1100000-0000-0000-0000-000000000001')$$, 'switch default back to motorcycle');

select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000003', true);
select throws_ok($$select public.set_default_vehicle('f1100000-0000-0000-0000-000000000001')$$, 'P0002', 'vehicle not found', 'cannot set another user''s vehicle as default');

-- 3. New Session Taxonomy rules as organizer
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000001', true);

-- Touring requires checkpoints and route before publish
select throws_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
    values ('Touring Bad', 'convoy', 'touring', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.82 -6.20)', true)$$,
  '23514', null, 'touring without checkpoints is rejected'
);

select throws_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, meeting_point, residential_confirmed, touring_checkpoints)
    values ('Touring Out', 'convoy', 'touring', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.82 -6.20)', true, '[{"name":"Tokyo","lat":35.68,"lng":139.76}]'::jsonb)$$,
  '23514', null, 'touring checkpoint outside Indonesia is rejected'
);

select lives_ok(
  $$with ins as (
      insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, meeting_point, residential_confirmed, touring_checkpoints)
      values ('Touring Jawa Barat', 'convoy', 'touring', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.82 -6.20)', true, '[{"name":"Rest Area KM 57","lat":-6.35,"lng":107.30,"note":"Refuel"},{"name":"Puncak Pass","lat":-6.70,"lng":106.99}]'::jsonb)
      returning id
    ) insert into pg_temp.revamp_ids select 's:touring', id from ins$$,
  'touring with valid checkpoints created'
);

select throws_ok(
  $$select public.transition_session((select id from pg_temp.revamp_ids where k = 's:touring'), 'published')$$,
  '23514', 'a convoy needs a route before it can be published',
  'touring cannot publish without a linked route'
);

select lives_ok(
  $$select public.link_route_to_session('f1400000-0000-0000-0000-000000000002', (select id from pg_temp.revamp_ids where k = 's:touring'))$$,
  'route links to touring session'
);
select lives_ok(
  $$select public.transition_session((select id from pg_temp.revamp_ids where k = 's:touring'), 'published')$$,
  'touring publishes once route linked'
);
select lives_ok(
  $$select public.transition_session((select id from pg_temp.revamp_ids where k = 's:touring'), 'open')$$,
  'touring opens for registration'
);

-- Premium Event: route optional, payment_status forced to coming_soon, globally discoverable beyond 100 km (Bali vs Jakarta)
select lives_ok(
  $$with ins as (
      insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
      values ('Bali Supercar Festival', 'community_event', 'premium_event', now() + interval '3 days', now() + interval '3 days 6 hours', 100, 'SRID=4326;POINT(115.21 -8.65)', true)
      returning id
    ) insert into pg_temp.revamp_ids select 's:premium', id from ins$$,
  'premium event created without route'
);
select is(
  (select payment_status from public.sessions where id = (select id from pg_temp.revamp_ids where k = 's:premium')),
  'coming_soon',
  'premium event payment_status is enforced as coming_soon'
);
select lives_ok(
  $$select public.transition_session((select id from pg_temp.revamp_ids where k = 's:premium'), 'published')$$,
  'premium event publishes without route'
);
select lives_ok(
  $$select public.transition_session((select id from pg_temp.revamp_ids where k = 's:premium'), 'open')$$,
  'premium event opens'
);

-- Track Day SOLO: capacity 1 allowed + custom venue-bound route strictly validated inside venue boundary
select throws_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id, track_route_mode, custom_venue_route_id)
    values ('Track Bad Custom', 'track_day', 'track_day_solo', now() + interval '2 days', now() + interval '2 days 3 hours', 1, 'f1300000-0000-0000-0000-000000000001', (select id from pg_temp.revamp_ids where k = 't:circuit'), 'custom_venue_route', 'f1400000-0000-0000-0000-000000000002')$$,
  '23514', 'custom venue route must lie completely inside the approved venue boundary',
  'custom venue route outside approved venue boundary is rejected'
);

select lives_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id, track_route_mode, custom_venue_route_id)
    values ('Track Solo Custom', 'track_day', 'track_day_solo', now() + interval '2 days', now() + interval '2 days 3 hours', 1, 'f1300000-0000-0000-0000-000000000001', (select id from pg_temp.revamp_ids where k = 't:circuit'), 'custom_venue_route', 'f1400000-0000-0000-0000-000000000001')$$,
  'track day SOLO (capacity 1) with custom route strictly inside approved venue boundary succeeds'
);

-- Drag Race SOLO: capacity 1 + drag_config validation
select throws_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id, drag_config)
    values ('Drag Bad Dist', 'drag_event', 'drag_race_solo', now() + interval '2 days', now() + interval '2 days 3 hours', 1, 'f1300000-0000-0000-0000-000000000001', (select id from pg_temp.revamp_ids where k = 't:drag'), '{"distance_m":999,"timing_mode":"standing_start"}'::jsonb)$$,
  '23514', null, 'unsupported drag distance rejected'
);

select lives_ok(
  $$insert into public.sessions (title, category, session_kind, starts_at, ends_at, capacity, venue_id, track_configuration_id, drag_config)
    values ('Drag 201m Solo', 'drag_event', 'drag_race_solo', now() + interval '2 days', now() + interval '2 days 3 hours', 1, 'f1300000-0000-0000-0000-000000000001', (select id from pg_temp.revamp_ids where k = 't:drag'), '{"distance_m":201,"timing_mode":"standing_start","tree_mode":"pro"}'::jsonb)$$,
  'drag race SOLO with 201m standing_start config created'
);

-- Group Ride (legacy convoy auto-mapping)
select lives_ok(
  $$with ins as (
      insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
      values ('Legacy Convoy Auto', 'convoy', now() + interval '2 days', now() + interval '2 days 3 hours', 10, 'SRID=4326;POINT(106.82 -6.20)', true)
      returning id
    ) insert into pg_temp.revamp_ids select 's:convoy', id from ins$$,
  'legacy convoy insert still works seamlessly'
);
select is(
  (select session_kind::text from public.sessions where id = (select id from pg_temp.revamp_ids where k = 's:convoy')),
  'group_ride',
  'legacy convoy auto-maps to session_kind = group_ride'
);

-- 4. Global Premium Discovery from Jakarta (-6.2, 106.82) finds Bali Premium Event (>950 km away!) with zero private leakage
reset role; set local role anon;
select ok(
  exists (
    select 1 from jsonb_array_elements(public.sessions_global_premium(-6.20, 106.82)->'features') f
    where f->'properties'->>'id' = (select id::text from pg_temp.revamp_ids where k = 's:premium')
      and f->'properties'->>'session_kind' = 'premium_event'
      and f->'properties'->>'payment_status' = 'coming_soon'
      and (f->'properties'->>'distance_m')::integer > 900000
  ),
  'premium event in Bali is globally discoverable from Jakarta beyond 100 km radius'
);
select ok(
  public.sessions_global_premium(-6.20, 106.82)::text !~ 'Bali Supercar Festival|115\.21|-8\.65|meeting_point',
  'global premium discovery exposes no private title or exact meeting point'
);

-- 5. Garage vehicle enforcement on request_to_join_with_vehicle + snapshot preservation
reset role; set local role authenticated;
-- Rider 2 has empty garage -> blocked
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000003', true);
select throws_ok(
  $$select public.request_to_join_with_vehicle((select id from pg_temp.revamp_ids where k = 's:touring'))$$,
  '23514', 'vehicle registration required in garage before joining',
  'empty garage rider cannot join without registering a vehicle'
);
-- Rider 2 cannot spoof Rider 1's vehicle
select throws_ok(
  $$select public.request_to_join_with_vehicle((select id from pg_temp.revamp_ids where k = 's:touring'), 'f1100000-0000-0000-0000-000000000001')$$,
  '23514', 'selected vehicle not found in your garage',
  'cannot request join with another user''s vehicle'
);

-- Rider 1 joins with default vehicle auto-selected (motorcycle ZX-25R)
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000002', true);
create temp table pg_temp.req_ids (id uuid);
grant select, insert on pg_temp.req_ids to authenticated;
insert into pg_temp.req_ids values (public.request_to_join_with_vehicle((select id from pg_temp.revamp_ids where k = 's:touring')));
select is(
  (select vehicle_snapshot->>'model' from public.session_join_requests where id = (select id from pg_temp.req_ids)),
  'ZX-25R',
  'default vehicle automatically snapshotted on join request'
);

-- Organizer approves request -> vehicle_id & snapshot copied onto session_participants
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000001', true);
select lives_ok(
  $$select public.approve_join_request((select id from pg_temp.req_ids))$$,
  'organizer approves request'
);
select is(
  (select vehicle_snapshot->>'make' from public.session_participants where session_id = (select id from pg_temp.revamp_ids where k = 's:touring') and user_id = 'f1000000-0000-0000-0000-000000000002'),
  'Kawasaki',
  'approved participant inherits vehicle snapshot'
);

-- Unauthorized organizer cannot change participant's selected vehicle
select throws_ok(
  $$select public.update_my_participant_vehicle((select id from pg_temp.revamp_ids where k = 's:touring'), 'f1100000-0000-0000-0000-000000000002')$$,
  'P0002', 'membership not found',
  'organizer cannot modify participant''s selected vehicle'
);

-- Rider 1 can switch their own selected vehicle to their second garage vehicle (Civic Type R)
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000002', true);
select is(
  public.update_my_participant_vehicle((select id from pg_temp.revamp_ids where k = 's:touring'), 'f1100000-0000-0000-0000-000000000002')->>'model',
  'Civic Type R',
  'participant switches their own active session vehicle'
);

-- Rider 1 deletes Civic Type R from garage -> historical snapshot remains preserved on participation record!
select lives_ok(
  $$delete from public.vehicles where id = 'f1100000-0000-0000-0000-000000000002'$$,
  'deleting vehicle from garage succeeds even when referenced by participation'
);
select is(
  (select vehicle_id from public.session_participants where session_id = (select id from pg_temp.revamp_ids where k = 's:touring') and user_id = 'f1000000-0000-0000-0000-000000000002'),
  null::uuid,
  'vehicle_id safely becomes NULL via ON DELETE SET NULL'
);
select is(
  (select vehicle_snapshot->>'model' from public.session_participants where session_id = (select id from pg_temp.revamp_ids where k = 's:touring') and user_id = 'f1000000-0000-0000-0000-000000000002'),
  'Civic Type R',
  'historical vehicle_snapshot identity is preserved after garage deletion'
);
select ok(
  (select vehicle_snapshot->>'cover_photo_path' from public.session_participants where session_id = (select id from pg_temp.revamp_ids where k = 's:touring') and user_id = 'f1000000-0000-0000-0000-000000000002') is not null,
  'historical vehicle_snapshot cover_photo_path is preserved'
);

-- Participant can read touring_checkpoints via get_session_revamp_meta while active; outsider cannot
select is(
  jsonb_array_length(public.get_session_revamp_meta((select id from pg_temp.revamp_ids where k = 's:touring'))->'touring_checkpoints'),
  2,
  'active participant reads touring checkpoints via revamp meta RPC'
);
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-000000000003', true);
select is(
  public.get_session_revamp_meta((select id from pg_temp.revamp_ids where k = 's:touring')),
  null::jsonb,
  'outsider receives NULL from get_session_revamp_meta'
);

select * from finish();
rollback;
