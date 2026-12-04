begin;
select plan(43);
-- Fixtures. Run as the test superuser, like the M1 tests. Sessions: organizer A owns one convoy per status plus a meet-up; B owns one convoy.
insert into auth.users (id, raw_user_meta_data) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"lk_a"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"lk_b"}');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('f1000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK draft', 'convoy', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK published', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK open', 'convoy', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000004-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK full', 'convoy', 'full', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000005-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK in progress', 'convoy', 'in_progress', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000006-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK completed', 'convoy', 'completed', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000007-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK cancelled', 'convoy', 'cancelled', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000008-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK meet-up', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f1000009-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK spare', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('f10000b1-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'LK B convoy', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true);
insert into public.routes (id, owner_id, title, geometry, waypoints) values
 ('e1000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 1', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 2', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 3', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000004-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 4', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000005-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 5', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000006-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 6', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000007-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 7', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000008-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 8', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e1000009-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LK route 9', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('e10000b1-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'LK B route', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]');

-- Schema shape
select col_is_fk('public', 'routes', 'session_id', 'routes.session_id is now a foreign key');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.routes'::regclass and conname = 'routes_session_id_fkey'), 'n', 'the foreign key is ON DELETE SET NULL');
select ok((select indexdef from pg_indexes where schemaname = 'public' and indexname = 'routes_one_per_session') ~ 'UNIQUE INDEX.*WHERE \(session_id IS NOT NULL\)', 'one route per session: partial unique index');

-- anon
reset role; set local role anon;
select throws_ok($$select public.link_route_to_session('e1000001-0000-0000-0000-000000000000'::uuid, 'f1000002-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot call link_route_to_session');
select throws_ok($$select public.unlink_route('e1000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot call unlink_route');

-- organizer A
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$update public.routes set session_id = 'f1000002-0000-0000-0000-000000000000' where id = 'e1000001-0000-0000-0000-000000000000'$$, '42501', null, 'direct update of session_id still fails');
select throws_ok($$insert into public.routes (title, geometry, waypoints, session_id) values ('LK direct', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'f1000002-0000-0000-0000-000000000000')$$, '42501', null, 'direct insert with session_id still fails');
select lives_ok($$select public.link_route_to_session('e1000001-0000-0000-0000-000000000000'::uuid, 'f1000002-0000-0000-0000-000000000000'::uuid)$$, 'owner links a convoy route to their published session');
select is((select session_id from public.routes where id = 'e1000001-0000-0000-0000-000000000000'), 'f1000002-0000-0000-0000-000000000000'::uuid, 'the link is stored');
select lives_ok($$update public.routes set title = 'LK route 1 renamed' where id = 'e1000001-0000-0000-0000-000000000000'$$, 'a linked route can still be renamed');
select lives_ok($$select public.link_route_to_session('e1000001-0000-0000-0000-000000000000'::uuid, 'f1000002-0000-0000-0000-000000000000'::uuid)$$, 'linking again to the same session is a no-op');
select throws_ok($$select public.link_route_to_session('e1000002-0000-0000-0000-000000000000'::uuid, 'f1000002-0000-0000-0000-000000000000'::uuid)$$, '23505', null, 'a second route cannot link to the same session');
select throws_ok($$select public.link_route_to_session('e1000001-0000-0000-0000-000000000000'::uuid, 'f1000009-0000-0000-0000-000000000000'::uuid)$$, '23514', 'route is already linked to a session; unlink it first', 'a linked route cannot be moved without unlinking');
select throws_ok($$select public.link_route_to_session('e1000002-0000-0000-0000-000000000000'::uuid, 'f1000008-0000-0000-0000-000000000000'::uuid)$$, '23514', 'this session category cannot have a route', 'a non-convoy session is rejected');
select lives_ok($$select public.link_route_to_session('e1000003-0000-0000-0000-000000000000'::uuid, 'f1000001-0000-0000-0000-000000000000'::uuid)$$, 'linking is allowed while the session is a draft');
select lives_ok($$select public.link_route_to_session('e1000004-0000-0000-0000-000000000000'::uuid, 'f1000003-0000-0000-0000-000000000000'::uuid)$$, 'linking is allowed while the session is open');
select lives_ok($$select public.link_route_to_session('e1000005-0000-0000-0000-000000000000'::uuid, 'f1000004-0000-0000-0000-000000000000'::uuid)$$, 'linking is allowed while the session is full');
select throws_ok($$select public.link_route_to_session('e1000006-0000-0000-0000-000000000000'::uuid, 'f1000005-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'linking is rejected while the session is in progress');
select throws_ok($$select public.link_route_to_session('e1000007-0000-0000-0000-000000000000'::uuid, 'f1000006-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'linking is rejected for a completed session');
select throws_ok($$select public.link_route_to_session('e1000008-0000-0000-0000-000000000000'::uuid, 'f1000007-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'linking is rejected for a cancelled session');
select throws_ok($$select public.link_route_to_session('e1000009-0000-0000-0000-000000000000'::uuid, 'f10000b1-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'another organizer''s session is rejected as not found');
select throws_ok($$select public.link_route_to_session('e1000009-0000-0000-0000-000000000000'::uuid, '99999999-9999-9999-9999-999999999999'::uuid)$$, 'P0002', 'session not found', 'a missing session gives the identical error');
select throws_ok($$select public.link_route_to_session('e10000b1-0000-0000-0000-000000000000'::uuid, 'f1000009-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'another user''s route is rejected as not found');
select throws_ok($$select public.link_route_to_session('99999999-9999-9999-9999-999999999999'::uuid, 'f1000009-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'a missing route gives the identical error');
select lives_ok($$select public.unlink_route('e1000001-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks while the session is published');
select ok((select session_id is null from public.routes where id = 'e1000001-0000-0000-0000-000000000000'), 'the route is unlinked and still exists');
select lives_ok($$select public.unlink_route('e1000001-0000-0000-0000-000000000000'::uuid)$$, 'unlinking an unlinked route is a no-op');
select lives_ok($$select public.link_route_to_session('e1000002-0000-0000-0000-000000000000'::uuid, 'f1000002-0000-0000-0000-000000000000'::uuid)$$, 'the session accepts another route once the first is unlinked');

-- organizer B
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.unlink_route('e1000002-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'another user cannot unlink a route');

-- organizer A again: deletions, then unlinking while in progress
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$delete from public.sessions where id = 'f1000001-0000-0000-0000-000000000000'$$, 'owner deletes a draft session that has a linked route');
select ok((select count(*) = 1 from public.routes where id = 'e1000003-0000-0000-0000-000000000000' and session_id is null), 'the route survives with a null session_id');
select lives_ok($$delete from public.routes where id = 'e1000004-0000-0000-0000-000000000000'$$, 'owner deletes a linked route');
select ok((select count(*) = 1 from public.sessions where id = 'f1000003-0000-0000-0000-000000000000'), 'deleting a route leaves its session untouched');
select lives_ok($$select public.link_route_to_session('e1000009-0000-0000-0000-000000000000'::uuid, 'f1000009-0000-0000-0000-000000000000'::uuid)$$, 'link a route to the spare session before it starts');
reset role;
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours', status = 'in_progress' where id = 'f1000009-0000-0000-0000-000000000000';
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.unlink_route('e1000009-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow unlinking a route', 'unlinking is rejected while the session is in progress');

-- privileged writers: the same rules apply
reset role;
select throws_ok($$update public.routes set session_id = 'f10000b1-0000-0000-0000-000000000000' where id = 'e1000008-0000-0000-0000-000000000000'$$, 'P0002', 'session not found', 'even a privileged writer cannot link to another owner''s session');
select throws_ok($$update public.routes set session_id = 'f1000008-0000-0000-0000-000000000000' where id = 'e1000008-0000-0000-0000-000000000000'$$, '23514', 'this session category cannot have a route', 'even a privileged writer cannot link a non-convoy session');
select throws_ok($$update public.routes set session_id = 'f1000007-0000-0000-0000-000000000000' where id = 'e1000008-0000-0000-0000-000000000000'$$, '23514', 'session status does not allow linking a route', 'even a privileged writer cannot link a cancelled session');
select throws_ok($$update public.sessions set category = 'meet_up' where id = 'f1000002-0000-0000-0000-000000000000'$$, '23514', 'cannot change category while a route is linked', 'a session with a linked route cannot stop being a convoy');
select lives_ok($$update public.sessions set category = 'meet_up' where id = 'f1000006-0000-0000-0000-000000000000'$$, 'a session without a linked route can still change category (privileged writer)');
delete from public.sessions where id = 'f1000004-0000-0000-0000-000000000000';
select ok((select count(*) = 1 from public.routes where id = 'e1000005-0000-0000-0000-000000000000' and session_id is null), 'deleting a non-draft session also leaves the route with a null session_id');
-- C4 lock order (structural; a real race needs two connections, see the manual check in the patch notes)
select ok(position('for share' in pg_get_functiondef('public.link_route_to_session(uuid,uuid)'::regprocedure)) between 1 and position('for update' in pg_get_functiondef('public.link_route_to_session(uuid,uuid)'::regprocedure)) - 1, 'link_route_to_session locks the session (for share) before the route (for update)');
select ok(position('for share' in pg_get_functiondef('public.unlink_route(uuid)'::regprocedure)) between 1 and position('for update' in pg_get_functiondef('public.unlink_route(uuid)'::regprocedure)) - 1, 'unlink_route locks the session (for share) before the route (for update)');
select * from finish();
rollback;
