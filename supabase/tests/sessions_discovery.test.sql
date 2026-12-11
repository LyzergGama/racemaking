begin;
select plan(65);
-- Public discovery no longer returns title, so assertions identify sessions by id and read the title through this temp view (owner rights; granted so anon and authenticated can use it in the test only).
create temp view d_title_of as select id, title from public.sessions;
grant select on d_title_of to anon, authenticated;
-- Fixtures (run as the test superuser, like the M1 tests). The precise point P = (106.81234, -6.20987) is distinctive;
-- its stored public location is the grid-cell centre (106.825, -6.225). Venues sit at (106.9, -6.5) and (106.95, -6.55).
insert into auth.users (id, raw_user_meta_data) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"d_a"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"d_b"}'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"d_c"}'), ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"d_adm"}');
update public.profiles set role = 'admin' where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
 ('00000d01-0000-0000-0000-000000000000', 'D circuit', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/1', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000d02-0000-0000-0000-000000000000', 'D suspended circuit', 'Op', 'SRID=4326;POINT(106.95 -6.55)', 'Jawa Barat', '{track_session}', true, 'ev/2', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd');
-- M6-C fixtures (synthetic, near 0,0). Built ONLY through the supported admin RPCs, in the order an administrator would use them:
-- venue -> source link -> verified -> under review -> approved -> boundary (same steps) -> track configurations -> legacy bridge.
-- No trigger is bypassed here. The RPCs generate the ids, so tests look them up by key in m6c_ids ('v:<key>' venue, 't:<key>' track).
create temp table m6c_ids (k text primary key, id uuid not null);
grant select on m6c_ids to authenticated, anon;
create function pg_temp.m6c_venue(p_admin uuid, p_key text, p_av uuid default null, p_boundary boolean default true, p_archive boolean default false) returns uuid language plpgsql as $f$
declare v uuid; b uuid; u text := 'https://example.org/m6c/' || replace(p_key, ' ', '-');
begin
  perform set_config('request.jwt.claim.sub', p_admin::text, true);
  v := public.admin_create_venue(jsonb_build_object('name', 'M6C ' || p_key));
  if p_archive then
    perform public.admin_set_venue_lifecycle(v, 'archived', 'fixture: archived venue');
  else
    perform public.admin_add_venue_link(v, 'verification_source', u, 'fixture source');
    perform public.admin_set_venue_verification(v, 'verified', 'fixture');
    perform public.admin_set_venue_lifecycle(v, 'under_review');
    perform public.admin_set_venue_lifecycle(v, 'approved');
    if p_boundary then
      b := public.admin_create_venue_boundary(v, '{"type":"Polygon","coordinates":[[[-0.01,-0.01],[0.01,-0.01],[0.01,0.01],[-0.01,0.01],[-0.01,-0.01]]]}'::jsonb);
      perform public.admin_add_boundary_link(b, 'verification_source', u || '/boundary', 'fixture source');
      perform public.admin_set_boundary_verification(b, 'verified', 'fixture');
      perform public.admin_set_boundary_lifecycle(b, 'under_review');
      perform public.admin_set_boundary_lifecycle(b, 'approved');
    end if;
    if p_av is not null then perform public.admin_link_approved_venue(p_av, v, 'fixture'); end if;
  end if;
  insert into pg_temp.m6c_ids values ('v:' || p_key, v);
  perform set_config('request.jwt.claim.sub', '', true);
  return v;
end $f$;
-- p_final: 'approved' (default), 'draft', 'review' (under review, still unverified), 'suspended' (approved, then suspended), 'archived'.
create function pg_temp.m6c_track(p_admin uuid, p_key text, p_venue_key text, p_drag boolean default false, p_final text default 'approved') returns uuid language plpgsql as $f$
declare t uuid; v uuid := (select id from pg_temp.m6c_ids where k = 'v:' || p_venue_key); u text := 'https://example.org/m6c/track/' || replace(p_key, ' ', '-'); d jsonb;
begin
  perform set_config('request.jwt.claim.sub', p_admin::text, true);
  d := case when p_drag
    then '{"discipline":"drag_racing","layout_kind":"point_to_point","direction":"forward","layout":{"type":"LineString","coordinates":[[0,0.005],[0.004,0.005],[0.004,0.0053],[0.008,0.0053]]},"start_finish_line":{"type":"LineString","coordinates":[[0.001,0.0048],[0.001,0.0052]]},"finish_line":{"type":"LineString","coordinates":[[0.007,0.0051],[0.007,0.0055]]}}'::jsonb
    else '{"discipline":"road_racing","layout_kind":"closed_circuit","direction":"counterclockwise","layout":{"type":"LineString","coordinates":[[0,0],[0.005,0],[0.005,0.003],[0,0.003],[0,0]]},"start_finish_line":{"type":"LineString","coordinates":[[0.0025,-0.0002],[0.0025,0.0002]]}}'::jsonb end;
  t := public.admin_create_track_configuration(v, d || jsonb_build_object('name', 'M6C ' || p_key));
  if p_final = 'archived' then
    perform public.admin_set_track_lifecycle(t, 'archived', 'fixture: archived track');
  elsif p_final <> 'draft' then
    perform public.admin_add_track_link(t, 'verification_source', u, 'fixture source');
    if p_final <> 'review' then perform public.admin_set_track_verification(t, 'verified', 'fixture'); end if;
    perform public.admin_set_track_lifecycle(t, 'under_review');
    if p_final in ('approved', 'suspended') then perform public.admin_set_track_lifecycle(t, 'approved'); end if;
    if p_final = 'suspended' then perform public.admin_set_track_lifecycle(t, 'suspended', 'fixture: suspended after approval'); end if;
  end if;
  insert into pg_temp.m6c_ids values ('t:' || p_key, t);
  perform set_config('request.jwt.claim.sub', '', true);
  return t;
end $f$;
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'disc1', '00000d01-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'disc2', '00000d02-0000-0000-0000-000000000000');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'disc1c', 'disc1');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'disc2c', 'disc2');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D draft', 'meet_up', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D published', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D open', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000004-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D full', 'meet_up', 'full', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000005-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D in progress', 'meet_up', 'in_progress', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000006-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D completed', 'meet_up', 'completed', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000007-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D cancelled', 'meet_up', 'cancelled', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000008-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D expired', 'meet_up', 'expired', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d0000009-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D ended', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed, vehicle_kind, area_label, destination_label) values ('d000000a-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D convoy', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 12, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'car', 'Jakarta Selatan', 'Bandung');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, track_configuration_id, meeting_point, residential_confirmed) values ('d000000b-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D venue', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, '00000d01-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:disc1c'), 'SRID=4326;POINT(106.905 -6.505)', true);
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('d000000c-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D susp venue', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, '00000d02-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:disc2c'));
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed, vehicle_kind) values ('d000000d-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D moto', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'motorcycle');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('d000000e-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D far', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(112.75 -7.25)', true);
update public.approved_venues set verification_status = 'suspended' where id = '00000d02-0000-0000-0000-000000000000';
update public.sessions set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = 'd0000009-0000-0000-0000-000000000000';
insert into public.routes (owner_id, title, geometry, waypoints) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'D route', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]');
-- 510 published sessions in one Yogyakarta cell, spread over 51 organizers (10 active sessions each), to exercise the 500-row cap.
insert into auth.users (id, raw_user_meta_data) select ('c0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, jsonb_build_object('username', 'dcap' || g) from generate_series(1, 51) g;
insert into public.sessions (organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) select ('c0000000-0000-0000-0000-' || lpad((((g - 1) / 10) + 1)::text, 12, '0'))::uuid, 'D cap ' || g, 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 10, 'SRID=4326;POINT(110.37 -7.8)', true from generate_series(1, 510) g;

-- C1: isolate from unrelated data. Every fixture title starts with 'D '. Inside this transaction (rolled back at the end) any other
-- live session is cancelled, so whole-array and count assertions are about fixtures only, whatever the database already holds.
update public.sessions set status = 'cancelled' where title !~ '^D ' and status in ('draft', 'published', 'open', 'full', 'in_progress');
-- C2 fixtures (Medan, outside every other bbox below). Organizer B. V3 permits the category now and drifts later; V4 is closed now and drifts; V5 is a plain verified venue with a RIDE session.
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
 ('00000d03-0000-0000-0000-000000000000', 'D drift types venue', 'Op', 'SRID=4326;POINT(98.67 3.59)', 'Sumatera Utara', '{track_session}', true, 'ev/3', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000d04-0000-0000-0000-000000000000', 'D drift closed venue', 'Op', 'SRID=4326;POINT(98.7 3.6)', 'Sumatera Utara', '{track_session}', true, 'ev/4', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000d05-0000-0000-0000-000000000000', 'D plain venue', 'Op', 'SRID=4326;POINT(98.75 3.65)', 'Sumatera Utara', '{}', false, 'ev/5', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd');

-- M6-C catalogue and track fixtures linked to the legacy venues.
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'drift3', '00000d03-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'drift4', '00000d04-0000-0000-0000-000000000000');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'drift3c', 'drift3');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'drift4c', 'drift4');

insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, track_configuration_id) values
 ('d0000010-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D drift types', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, '00000d03-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:drift3c')),
 ('d0000011-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D drift closed', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, '00000d04-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:drift4c')),
 ('d0000012-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D keep ride', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, '00000d05-0000-0000-0000-000000000000', null);

-- p_within fixtures (Makassar, own bbox). Organizer B (7 active sessions in total, under the limit of 10). 'D started' began 2 hours ago and is still running; 'D soon' starts in 3 hours.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('d0000013-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D started', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(119.4 -5.15)', true),
 ('d0000014-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'D soon', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(119.4 -5.15)', true);
update public.sessions set starts_at = now() - interval '2 hours', ends_at = now() + interval '3 hours' where id = 'd0000013-0000-0000-0000-000000000000';
update public.sessions set starts_at = now() + interval '3 hours', ends_at = now() + interval '8 hours' where id = 'd0000014-0000-0000-0000-000000000000';

-- Superuser checks: configuration and the time guard
select ok((select prosecdef from pg_proc where oid = 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)'::regprocedure) and (select array_to_string(proconfig, ',') from pg_proc where oid = 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)'::regprocedure) ~ 'search_path=(""|'''')', 'sessions_in_bounds is SECURITY DEFINER with an empty search_path');
select ok(has_function_privilege('anon', 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)', 'execute') and has_function_privilege('authenticated', 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)', 'execute'), 'anon and authenticated can execute sessions_in_bounds');
select is((select count(*) from pg_policies where schemaname = 'public' and tablename in ('sessions', 'routes') and ('anon' = any (roles) or 'public' = any (roles))), 0::bigint, 'no policy gives anon or public any access to sessions or routes');
select is((select status::text from public.sessions where id = 'd0000009-0000-0000-0000-000000000000'), 'published', 'the ended session still has a public status (the time guard is what hides it)');
select is((select count(*) from public.sessions where title !~ '^D ' and status in ('published', 'open', 'full') and ends_at > now()), 0::bigint, 'isolation: no non-fixture session is publicly visible, so every list and count below is about fixtures only');
select ok(not has_function_privilege('anon', 'public.session_venue_listable(uuid,public.session_category)', 'execute') and not has_function_privilege('authenticated', 'public.session_venue_listable(uuid,public.session_category)', 'execute'), 'the shared venue helper is not callable by clients');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(98.0, 3.0, 99.5, 4.2, 12)->'features') f), array['D drift closed','D drift types','D keep ride']::text[], 'C2 control: before any venue drift, all three Medan sessions are listed');
update public.approved_venues set permitted_event_types = '{drag_event}' where id = '00000d03-0000-0000-0000-000000000000'; -- still verified and closed, no longer permits track_session
update public.approved_venues set permitted_event_types = '{meet_up}', is_closed_course = false where id = '00000d04-0000-0000-0000-000000000000'; -- no longer a closed course


-- anon
reset role; set local role anon;
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f), array['D convoy','D full','D moto','D open','D published','D venue']::text[], 'anon: only published, open and full sessions that have not ended are listed, at non-suspended venues');
select is((select count(*) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) in ('D draft','D in progress','D completed','D cancelled','D expired','D ended','D susp venue')), 0::bigint, 'anon: draft, in progress, completed, cancelled, expired, ended and suspended-venue sessions are never listed');
select throws_ok($$select * from public.sessions$$, '42501', null, 'anon cannot read sessions directly');
select throws_ok($$select * from public.routes$$, '42501', null, 'anon cannot read routes directly');
select is((select array_agg(k order by k collate "C") from (select distinct k from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f, jsonb_object_keys(f->'properties') k) q), array['capacity','category','ends_at','id','starts_at','status','vehicle_kind','venue_id','venue_name']::text[], 'projection allowlist: the property keys are exactly the documented list (no title, area_label or destination_label)');
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)) k), array['features','tier','truncated','type']::text[], 'the collection has exactly the documented top-level keys');
select is((select array_agg(k order by k collate "C") from (select distinct k from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f, jsonb_object_keys(f) k) q), array['geometry','properties','type']::text[], 'each feature has exactly type, geometry and properties');
select is((select (f->'properties') - 'id' - 'starts_at' - 'ends_at' from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) = 'D convoy'), jsonb_build_object('category', 'convoy', 'vehicle_kind', 'car', 'status', 'published', 'capacity', 12, 'venue_id', null, 'venue_name', null), 'a convoy session lists its documented fields (without the free-text fields)');
select ok((select (f->'geometry'->'coordinates'->>0)::numeric = 106.9 and (f->'geometry'->'coordinates'->>1)::numeric = -6.5 and f->'properties'->>'venue_name' = 'D circuit' and f->'properties'->>'venue_id' = '00000d01-0000-0000-0000-000000000000' from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) = 'D venue'), 'a venue session shows the venue location and name, not its meeting point');
select ok(not exists (select 1 from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where ((f->'geometry'->'coordinates'->>0)::numeric, (f->'geometry'->'coordinates'->>1)::numeric) not in ((106.825, -6.225), (106.9, -6.5))), 'points tier: every position is a grid-cell centre or a venue location');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)::text !~ '106\.812|-6\.209|106\.905|-6\.505|aaaaaaaa-aaaa|organizer|meeting|residential|description|requirements|location_visibility|D suspended circuit', 'points tier: no precise coordinate, organizer or private field appears anywhere in the output');
select is(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)->>'tier', 'cells', 'zoom 6 returns the cells tier');
select is((select array_agg((f->'properties'->>'count')::int order by (f->'properties'->>'count')::int desc) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)->'features') f), array[5, 1], 'cells tier: sessions are counted per cell (5 in one, 1 in the other)');
select is((select array_agg(k order by k collate "C") from (select distinct k from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)->'features') f, jsonb_object_keys(f->'properties') k) q), array['count']::text[], 'cells tier: properties are only the count');
select ok(not exists (select 1 from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)->'features') f where ((f->'geometry'->'coordinates'->>0)::numeric, (f->'geometry'->'coordinates'->>1)::numeric) not in ((106.171875, -6.328125), (107.578125, -6.328125))) and public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)::text !~ '106\.812|-6\.209|106\.825|-6\.225|106\.9|-6\.5|aaaaaaaa-aaaa|organizer|meeting', 'cells tier: only coarse cell centres are returned, never a session position or the precise point');
select is(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 8)->>'tier', 'cells', 'zoom 8 is still the cells tier');
select is(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 9)->>'tier', 'points', 'zoom 9 is the points tier');
select is(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 99)->>'tier', 'points', 'zoom above 20 is clamped, not rejected');
select is(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, -5)->>'tier', 'cells', 'negative zoom is clamped, not rejected');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_category => 'meet_up')->'features') f), array['D full','D moto','D open','D published']::text[], 'category filter: meet-up');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_category => 'convoy')->'features') f), array['D convoy']::text[], 'category filter: convoy');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_vehicle_kind => 'car')->'features') f), array['D convoy','D full','D open','D published','D venue']::text[], 'vehicle filter: car also matches sessions open to any vehicle, not motorcycle-only ones');
select is(jsonb_array_length(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_within => '24h')->'features'), 0, 'time window 24h: nothing starts that soon');
select is(jsonb_array_length(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_within => '7d')->'features'), 6, 'time window 7d: all six listed sessions start within 7 days');
select throws_ok($$select public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12, p_within => 'weekly')$$, '22023', 'unknown time window', 'an unknown time window is rejected');
select throws_ok($$select public.sessions_in_bounds(107.5, -7.0, 106.0, -5.5, 12)$$, '22023', 'bbox must have west < east and south < north', 'west must be less than east');
select throws_ok($$select public.sessions_in_bounds('NaN'::double precision, -7.0, 107.5, -5.5, 12)$$, '22023', 'bbox out of range', 'NaN is rejected');
select throws_ok($$select public.sessions_in_bounds(106.0, -7.0, 107.5, 91.0, 12)$$, '22023', 'bbox out of range', 'a latitude above 90 is rejected');
select throws_ok($$select public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, null)$$, '22023', 'bbox and zoom are required', 'a missing zoom is rejected');
select is(jsonb_array_length(public.sessions_in_bounds(-0.2, 51.4, 0.1, 51.7, 12)->'features'), 0, 'a bbox outside Indonesia returns an empty collection');
select is(jsonb_array_length(public.sessions_in_bounds(-180, -90, 107.5, 0, 12)->'features'), 6, 'a bbox wider than the Indonesia envelope is clamped, not rejected');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(112.0, -8.0, 113.5, -6.5, 12)->'features') f), array['D far']::text[], 'a bbox elsewhere returns only its own sessions');
select is(jsonb_array_length(public.sessions_in_bounds(110.0, -8.2, 110.8, -7.4, 12)->'features'), 500, 'the points tier is capped at 500 features');
select is((public.sessions_in_bounds(110.0, -8.2, 110.8, -7.4, 12)->>'truncated')::boolean, true, 'a capped response says it was truncated');
select is((public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->>'truncated')::boolean, false, 'a complete response says it was not truncated');
select is((public.sessions_in_bounds(110.0, -8.2, 110.8, -7.4, 6)->'features'->0->'properties'->>'count')::int, 510, 'the cells tier counts all 510 sessions in one cell, beyond the row cap');

select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(98.0, 3.0, 99.5, 4.2, 12)->'features') f), array['D keep ride']::text[], 'C2 parity: a competition session is hidden when its venue stops permitting the category or stops being a closed course (the M1 publish rule), while a RIDE session at a plain verified venue stays listed');

select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(119.0, -5.5, 119.8, -4.8, 12)->'features') f), array['D soon','D started']::text[], 'without a time window, a running session and an upcoming one are both listed');
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(119.0, -5.5, 119.8, -4.8, 12, p_within => '24h')->'features') f), array['D soon']::text[], 'time window 24h: a session that already started is not "starting within 24h"');
select is((select (f->'properties'->>'count')::int from jsonb_array_elements(public.sessions_in_bounds(119.0, -5.5, 119.8, -4.8, 6, p_within => '24h')->'features') f), 1, 'time window 24h, cells tier: only the upcoming session is counted');
select throws_ok($$select public.sessions_in_bounds('-Infinity'::double precision, -7.0, 107.5, -5.5, 12)$$, '22023', 'bbox out of range', 'negative infinity is rejected');
select throws_ok($$select public.sessions_in_bounds(106.0, -7.0, 'Infinity'::double precision, -5.5, 12)$$, '22023', 'bbox out of range', 'positive infinity is rejected');

-- authenticated, unrelated user
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f), array['D convoy','D full','D moto','D open','D published','D venue']::text[], 'authenticated non-organizer: same public list as anon');
select is((select count(*) from public.sessions), 0::bigint, 'authenticated non-organizer cannot read any session directly');
select is((select count(*) from public.sessions where id = 'd000000a-0000-0000-0000-000000000000'), 0::bigint, 'an unrelated authenticated user cannot read the private row whose free-text fields discovery withholds');
select is((select count(*) from public.routes), 0::bigint, 'authenticated non-organizer cannot read another user''s routes');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)::text !~ '106\.812|-6\.209|106\.905|-6\.505|aaaaaaaa-aaaa|organizer|meeting|residential|description|requirements|location_visibility|D suspended circuit', 'authenticated: no precise coordinate or private field appears in the output');

-- organizer
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is((select array_agg((select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from d_title_of t where t.id = (f->'properties'->>'id')::uuid)) from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f), array['D convoy','D full','D moto','D open','D published','D venue']::text[], 'the organizer gets the same public list: their own draft is not in it');
select is((select count(*) from public.sessions where title = 'D draft'), 1::bigint, 'the organizer still reads their own draft directly (M1 access is unchanged)');
select ok(exists (select 1 from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where f->'properties'->>'id' = 'd000000a-0000-0000-0000-000000000000'), 'guard: the points-tier response does contain the fixture session, so the absence checks below are not vacuous');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)::text !~ '"title"|D convoy|D published|D venue', 'points tier: neither the title key nor any title value appears');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)::text !~ 'area_label|Jakarta Selatan', 'points tier: neither the area_label key nor its value appears');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)::text !~ 'destination_label|Bandung', 'points tier: neither the destination_label key nor its value appears');
select ok(jsonb_array_length(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)->'features') >= 1, 'guard: the cells-tier response is not empty');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)::text !~ '"title"|D convoy|D published|D venue', 'cells tier: neither the title key nor any title value appears');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)::text !~ 'area_label|Jakarta Selatan', 'cells tier: neither the area_label key nor its value appears');
select ok(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 6)::text !~ 'destination_label|Bandung', 'cells tier: neither the destination_label key nor its value appears');
select is((select title || '|' || area_label || '|' || destination_label from public.sessions where id = 'd000000a-0000-0000-0000-000000000000'), 'D convoy|Jakarta Selatan|Bandung', 'the organizer still reads the original title, area_label and destination_label from public.sessions');
select * from finish();
rollback;
