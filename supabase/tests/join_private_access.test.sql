-- Phase 6 / M1 patch 3: participant access to the precise meeting point and the full route of ONE session; grant, revocation and privacy boundaries.
-- Fixtures run as the test superuser; everything asserted runs as anon or authenticated.
begin;
select plan(69);
insert into auth.users (id, raw_user_meta_data) values
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"pa_org"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"pa_b"}'),
 ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"pa_c"}'), ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"pa_d"}'),
 ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '{"username":"pa_e"}'), ('f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', '{"username":"pa_stranger"}'),
 ('22222222-2222-2222-2222-222222222222', '{"username":"pa_other_org"}');
-- P1: convoy with route R1 (the one under test). P2: another convoy of the same organizer with its own route R2 (B is NOT a member). P3: a meet-up, no route.
-- P4: another organizer's convoy with route R4. Each precise meeting point is distinctive so a leak is recognisable.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed, description, requirements) values
 ('c8000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'PA convoy one', 'convoy', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(106.81234 -6.20456)', true, 'PA description', 'PA requirements'),
 ('c8000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'PA convoy two', 'convoy', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(106.95678 -6.31234)', true, null, null),
 ('c8000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'PA meet-up', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(106.70123 -6.10987)', true, null, null),
 ('c8000004-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'PA other convoy', 'convoy', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(107.11111 -6.41111)', true, null, null);
insert into public.routes (id, owner_id, session_id, title, geometry, waypoints) values
 ('e8000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c8000001-0000-0000-0000-000000000000', 'PA route one', 'LINESTRING(106.81234 -6.20456,107.2 -6.6,107.6 -6.9)', '[[106.81234,-6.20456],[107.2,-6.6],[107.6,-6.9]]'),
 ('e8000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c8000002-0000-0000-0000-000000000000', 'PA route two', 'LINESTRING(106.95678 -6.31234,107.3 -6.7)', '[[106.95678,-6.31234],[107.3,-6.7]]'),
 ('e8000004-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'c8000004-0000-0000-0000-000000000000', 'PA route four', 'LINESTRING(107.11111 -6.41111,107.4 -6.8)', '[[107.11111,-6.41111],[107.4,-6.8]]');
-- Membership fixtures (superuser, through the same guard triggers): B active on P1 and P3; C only PENDING on P1; D removed from P1; E left P1; F (stranger) active on P4 only.
create function public.pa_admit(s uuid, u uuid, ended text default null) returns uuid language plpgsql security definer as $$
declare r uuid := gen_random_uuid(); p uuid;
begin
  insert into public.session_join_requests (id, session_id, requester_id) values (r, s, u);
  update public.session_join_requests set status = 'approved', resolved_at = now() where id = r;
  insert into public.session_participants (session_id, user_id, request_id) values (s, u, r) returning id into p;
  if ended is not null then update public.session_participants set status = ended::public.participant_status, ended_at = now() where id = p; end if;
  return p;
end $$;
create function public.pa_status(s uuid) returns text language sql stable security definer as $$ select status::text from public.sessions where id = s $$;
grant execute on function public.pa_status(uuid) to authenticated;
create function public.lc_pid_pa(s uuid, u uuid) returns uuid language sql stable security definer as $$ select id from public.session_participants where session_id = s and user_id = u and status = 'active' limit 1 $$;
create function public.lc_rid_pa(s uuid, u uuid) returns uuid language sql stable security definer as $$ select id from public.session_join_requests where session_id = s and requester_id = u and status = 'pending' limit 1 $$;
grant execute on function public.lc_pid_pa(uuid, uuid), public.lc_rid_pa(uuid, uuid) to authenticated;
select public.pa_admit('c8000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.pa_admit('c8000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
select public.pa_admit('c8000004-0000-0000-0000-000000000000', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0');
insert into public.session_join_requests (session_id, requester_id) values ('c8000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc');
select public.pa_admit('c8000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd', 'removed');
select public.pa_admit('c8000001-0000-0000-0000-000000000000', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'left');

-- ------------------------------------------------------------ grants and structure
select is((select bool_or(has_function_privilege('anon', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('get_joined_session', 'get_joined_session_route')), false, 'anon cannot execute the participant access functions');
select is((select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('get_joined_session', 'get_joined_session_route')), true, 'authenticated can execute them (they return NULL without access)');
select ok(not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('sessions', 'routes') and (coalesce(qual, '') ilike '%session_participants%' or coalesce(with_check, '') ilike '%session_participants%' or coalesce(qual, '') ilike '%join_requests%')), 'no policy on sessions or routes refers to participants or requests: access is function-only');
select is((select count(*)::int from information_schema.column_privileges where table_schema = 'public' and table_name = 'sessions' and column_name = 'meeting_point' and grantee in ('anon', 'authenticated') and privilege_type = 'SELECT'), 0, 'the precise meeting point has no direct client SELECT grant, for anyone');
select is((select count(*)::int from information_schema.column_privileges where table_schema = 'public' and table_name = 'routes' and column_name in ('geometry', 'waypoints') and grantee = 'anon'), 0, 'anon has no grant on route geometry');
set local role anon;
select throws_ok($$select public.get_joined_session('c8000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot read a joined session');
select throws_ok($$select public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot read a joined route');
reset role;

-- ------------------------------------------------------------ an approved, active participant
set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select isnt(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'B reads the session they joined');
select is((public.get_joined_session('c8000001-0000-0000-0000-000000000000') -> 'meeting_point' ->> 'lat')::float8, -6.20456::float8, 'B receives the precise meeting point (latitude)');
select is((public.get_joined_session('c8000001-0000-0000-0000-000000000000') -> 'meeting_point' ->> 'lng')::float8, 106.81234::float8, 'B receives the precise meeting point (longitude)');
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000') ->> 'title', 'PA convoy one', 'B receives the title');
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000') -> 'organizer' ->> 'username', 'pa_org', 'B sees the organizer by public profile only');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_joined_session('c8000001-0000-0000-0000-000000000000')) k),
  array['approved_venues', 'area_label', 'capacity', 'category', 'description', 'destination_label', 'ends_at', 'has_route', 'id', 'meeting_point', 'organizer', 'requirements', 'starts_at', 'status', 'title', 'vehicle_kind', 'venue_id'],
  'the participant projection is an exact allowlist (no residential flag, no timestamps, no internal column)');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_joined_session('c8000001-0000-0000-0000-000000000000') -> 'organizer') k), array['alias', 'id', 'username'], 'the organizer is exposed as id, username and alias only');
select is((public.get_joined_session('c8000001-0000-0000-0000-000000000000') ->> 'has_route')::boolean, true, 'B is told a route exists');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000') ->> 'id', 'e8000001-0000-0000-0000-000000000000', 'B receives the route linked to this session');
select is(jsonb_array_length(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000') -> 'waypoints'), 3, 'B receives the full waypoint list, including the start');
select is(jsonb_array_length(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000') -> 'geometry' -> 'coordinates'), 3, 'B receives the full geometry');
select is((public.get_joined_session_route('c8000001-0000-0000-0000-000000000000') -> 'geometry' -> 'coordinates' -> 0 ->> 0)::float8, 106.81234::float8, 'the route start is exact, not coarsened');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000')) k), array['created_at', 'description', 'distance_m', 'geometry', 'id', 'title', 'waypoints'], 'the route projection matches get_route and carries no owner or session id');

-- Privacy boundaries: nothing beyond that one session and route.
select is(public.get_joined_session('c8000002-0000-0000-0000-000000000000'), null, 'B cannot read another session of the same organizer');
select is(public.get_joined_session_route('c8000002-0000-0000-0000-000000000000'), null, 'B cannot read another session''s route of the same organizer');
select is(public.get_joined_session('c8000004-0000-0000-0000-000000000000'), null, 'B cannot read another organizer''s session');
select is(public.get_joined_session_route('c8000004-0000-0000-0000-000000000000'), null, 'B cannot read another organizer''s route');
select is(public.get_joined_session('99999999-9999-9999-9999-999999999999'), null, 'a missing session gives the same NULL as a forbidden one');
select is(public.get_joined_session_route('c8000003-0000-0000-0000-000000000000'), null, 'a joined session without a linked route returns no route (not some other route)');
select is((public.get_joined_session('c8000003-0000-0000-0000-000000000000') ->> 'has_route')::boolean, false, 'and says so');
select isnt(public.get_joined_session('c8000003-0000-0000-0000-000000000000'), null, 'memberships are per session: B reads the second session they joined');
select is((public.get_joined_session('c8000003-0000-0000-0000-000000000000') -> 'meeting_point' ->> 'lat')::float8, -6.10987::float8, 'and gets that session''s own point, not the first one''s');
select is((select count(*)::int from public.routes), 0, 'B has no direct read of any route row');
select is((select count(*)::int from public.sessions), 0, 'B has no direct read of any session row');
select is(public.get_route('e8000001-0000-0000-0000-000000000000'), null, 'get_route stays owner-only: B gets nothing for the linked route');
select is(public.get_my_session('c8000001-0000-0000-0000-000000000000'), null, 'get_my_session stays organizer-only');
select throws_ok($$select meeting_point from public.sessions$$, '42501', null, 'the meeting point column is not directly selectable');
select is((select count(*)::int from (select geometry, waypoints from public.routes) t), 0, 'selecting route geometry directly returns no row to a participant (owner-only RLS)');
select is((select count(*)::int from public.session_participants), 2, 'B sees only their own two membership rows, not other participants');
select is((select count(*)::int from public.session_participants where user_id <> 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 0, 'participants cannot see each other');

-- ------------------------------------------------------------ everyone else gets nothing
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'a PENDING request grants no session access');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'a PENDING request grants no route access');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'a REMOVED participant has no session access');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'a REMOVED participant has no route access');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'a participant who LEFT has no session access');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'a participant who LEFT has no route access');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'a participant of another session has no access to this one');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'nor to its route');
select isnt(public.get_joined_session('c8000004-0000-0000-0000-000000000000'), null, 'but has access to their own session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'the organizer uses get_my_session; the participant function is for participants only');
select isnt(public.get_my_session('c8000001-0000-0000-0000-000000000000'), null, 'the organizer''s own access is unchanged');
select isnt(public.get_route('e8000001-0000-0000-0000-000000000000'), null, 'and so is the organizer''s route access');
select is((select count(*)::int from public.session_participants where session_id = 'c8000001-0000-0000-0000-000000000000'), 3, 'the organizer sees every membership row of their own session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'another organizer has no access');
select is((select count(*)::int from public.session_participants where session_id = 'c8000001-0000-0000-0000-000000000000'), 0, 'another organizer cannot list this session''s participants');

-- ------------------------------------------------------------ revocation ends access in the same transaction
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.remove_participant(public.lc_pid_pa('c8000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'the organizer removes B');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'B lost the session access immediately');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'B lost the route access immediately');
select isnt(public.get_joined_session('c8000003-0000-0000-0000-000000000000'), null, 'removal from one session does not touch B''s other membership');
select lives_ok($$select public.leave_session('c8000003-0000-0000-0000-000000000000'::uuid)$$, 'B leaves the second session');
select is(public.get_joined_session('c8000003-0000-0000-0000-000000000000'), null, 'leaving ends access at once');

-- A person who left can ask again and, once approved again, gets access again (a new membership row).
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select lives_ok($$select public.request_to_join('c8000001-0000-0000-0000-000000000000'::uuid)$$, 'E asks again after leaving');
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'the new pending request still grants nothing');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.approve_join_request(public.lc_rid_pa('c8000001-0000-0000-0000-000000000000', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'))$$, 'the organizer approves E again');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select isnt(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'E has access again');
select is((select count(*)::int from public.session_participants where user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'), 2, 'E''s old membership row is kept next to the new one');

-- ------------------------------------------------------------ access follows the session lifecycle
reset role;
update public.sessions set status = 'full' where id = 'c8000001-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select isnt(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'access while the session is full');
reset role;
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours' where id = 'c8000001-0000-0000-0000-000000000000';
-- M4 (ADR 0017): a session starts only once every active participant is verified as arrived.
insert into public.session_arrivals (participant_id, session_id, method, verified_by)
  select id, session_id, 'manual', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' from public.session_participants where session_id = 'c8000001-0000-0000-0000-000000000000' and status = 'active';
update public.sessions set status = 'in_progress' where id = 'c8000001-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select isnt(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'access while the session is in progress');
select isnt(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'route access while the session is in progress');
reset role;
update public.sessions set status = 'completed' where id = 'c8000001-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select is(public.get_joined_session('c8000001-0000-0000-0000-000000000000'), null, 'no private access once the session is completed, although the membership row is still active');
select is(public.get_joined_session_route('c8000001-0000-0000-0000-000000000000'), null, 'no route access once the session is completed');
reset role;
update public.sessions set status = 'cancelled' where id = 'c8000002-0000-0000-0000-000000000000';
select public.pa_admit('c8000004-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd');
update public.sessions set status = 'cancelled' where id = 'c8000004-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select is(public.get_joined_session('c8000004-0000-0000-0000-000000000000'), null, 'no private access to a cancelled session');
reset role;
select * from finish();
rollback;
