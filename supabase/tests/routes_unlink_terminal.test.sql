-- M2 follow-up (review M-1): unlinking a route from expired, completed and cancelled sessions, and reusing the route.
-- WRITTEN, NOT EXECUTED unless the follow-up handover says otherwise.
begin;
select plan(36);
-- Fixtures (test superuser). Organizer A owns convoys g1..g9 and routes r1..r9; organizer B owns convoy gb and route rb.
-- g1 expires through the real expire_sessions; g2 completes; g3 is cancelled; g4 is in_progress; g5 is published; g6 is spare (published, for reuse);
-- g7 is a draft that expires (an "expired former draft"); g8 expires and is used for the cross-owner check together with gb.
insert into auth.users (id, raw_user_meta_data) values ('c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"ut_a"}'), ('c7bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"ut_b"}');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('c7000001-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g1 to expire', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000002-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g2 to complete', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000003-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g3 to cancel', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000004-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g4 in progress', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000005-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g5 published', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000006-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g6 spare', 'convoy', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000007-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g7 draft to expire', 'convoy', 'draft', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000008-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT g8 to expire', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c70000b1-0000-0000-0000-000000000000', 'c7bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'UT B to expire', 'convoy', 'published', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true);
insert into public.routes (id, owner_id, title, geometry, waypoints, session_id) values
 ('c7e00001-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 1', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000001-0000-0000-0000-000000000000'),
 ('c7e00002-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 2', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000002-0000-0000-0000-000000000000'),
 ('c7e00003-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 3', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000003-0000-0000-0000-000000000000'),
 ('c7e00004-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 4', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000004-0000-0000-0000-000000000000'),
 ('c7e00005-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 5', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000005-0000-0000-0000-000000000000'),
 ('c7e00007-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 7', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000007-0000-0000-0000-000000000000'),
 ('c7e00008-0000-0000-0000-000000000000', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UT route 8', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c7000008-0000-0000-0000-000000000000'),
 ('c7e000b1-0000-0000-0000-000000000000', 'c7bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'UT B route', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]', 'c70000b1-0000-0000-0000-000000000000');
-- Move the sessions into their statuses as a privileged writer (the M1 state machine still applies).
update public.sessions set status = 'in_progress' where id in ('c7000002-0000-0000-0000-000000000000', 'c7000004-0000-0000-0000-000000000000');
update public.sessions set status = 'completed' where id = 'c7000002-0000-0000-0000-000000000000';
update public.sessions set status = 'cancelled' where id = 'c7000003-0000-0000-0000-000000000000';
update public.sessions set starts_at = now() - interval '10 hours', ends_at = now() - interval '5 hours' where id in ('c7000001-0000-0000-0000-000000000000', 'c7000007-0000-0000-0000-000000000000', 'c7000008-0000-0000-0000-000000000000', 'c70000b1-0000-0000-0000-000000000000');
set local role service_role;
select lives_ok($t$do $x$ declare n integer; begin loop n := public.expire_sessions(1000); exit when n = 0; end loop; end $x$$t$, 'expire_sessions runs to completion as the service role');
reset role;

-- Fixture sanity and the state the bug report describes
select is((select array_agg(id::text || ':' || status::text order by id) from public.sessions where id::text like 'c70000%'),
  array['c7000001-0000-0000-0000-000000000000:expired', 'c7000002-0000-0000-0000-000000000000:completed', 'c7000003-0000-0000-0000-000000000000:cancelled', 'c7000004-0000-0000-0000-000000000000:in_progress', 'c7000005-0000-0000-0000-000000000000:published', 'c7000006-0000-0000-0000-000000000000:published', 'c7000007-0000-0000-0000-000000000000:expired', 'c7000008-0000-0000-0000-000000000000:expired', 'c70000b1-0000-0000-0000-000000000000:expired'], 'fixtures: expired, completed, cancelled, in_progress, published, spare, expired former draft, expired, B expired');
select ok((select count(*) = 7 from public.routes where owner_id = 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and session_id is not null), 'expiry does not unlink routes: every fixture route of A is still linked');
select ok(has_function_privilege('authenticated', 'public.unlink_route(uuid)', 'execute') and not has_function_privilege('anon', 'public.unlink_route(uuid)', 'execute'), 'unlink_route grants unchanged: authenticated yes, anon no');
select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.unlink_route(uuid)'::regprocedure), 'unlink_route is still SECURITY DEFINER with an empty search_path');

-- Organizer B cannot touch A's routes, and A cannot touch B's, including routes of terminal sessions
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.unlink_route('c7e00001-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'another user cannot unlink a route whose session is expired');
select throws_ok($$select public.link_route_to_session('c7e00001-0000-0000-0000-000000000000'::uuid, 'c70000b1-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'another user cannot link someone else''s route');
reset role;
select ok((select session_id = 'c7000001-0000-0000-0000-000000000000' from public.routes where id = 'c7e00001-0000-0000-0000-000000000000'), 'after the cross-owner attempts A''s route is still linked');

-- Organizer A
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.unlink_route('c7e000b1-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'A cannot unlink B''s route (session expired)');
-- expired
select lives_ok($$select public.unlink_route('c7e00001-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks a route from an expired session');
-- completed
select lives_ok($$select public.unlink_route('c7e00002-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks a route from a completed session');
-- cancelled
select lives_ok($$select public.unlink_route('c7e00003-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks a route from a cancelled session');
-- expired former draft
select lives_ok($$select public.unlink_route('c7e00007-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks a route from an expired former draft');
-- active restriction intact
select throws_ok($$select public.unlink_route('c7e00004-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow unlinking a route', 'unlinking is still rejected while the session is in_progress');
reset role;
select ok((select session_id = 'c7000004-0000-0000-0000-000000000000' from public.routes where id = 'c7e00004-0000-0000-0000-000000000000'), 'the in_progress route is still linked');
select ok((select count(*) = 4 from public.routes where id in ('c7e00001-0000-0000-0000-000000000000', 'c7e00002-0000-0000-0000-000000000000', 'c7e00003-0000-0000-0000-000000000000', 'c7e00007-0000-0000-0000-000000000000') and session_id is null), 'the four unlinked routes now have a null session_id');
select ok((select count(*) = 4 from public.routes where id in ('c7e00001-0000-0000-0000-000000000000', 'c7e00002-0000-0000-0000-000000000000', 'c7e00003-0000-0000-0000-000000000000', 'c7e00007-0000-0000-0000-000000000000')
   and title like 'UT route %' and extensions.st_equals(geometry::extensions.geometry, 'SRID=4326;LINESTRING(106.8 -6.2,107.6 -6.9)'::extensions.geometry) and waypoints = '[[106.8,-6.2],[107.6,-6.9]]'::jsonb and owner_id = 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), 'unlinked routes keep their title, geometry, waypoints and owner');
select is((select array_agg(status::text order by id) from public.sessions where id in ('c7000001-0000-0000-0000-000000000000', 'c7000002-0000-0000-0000-000000000000', 'c7000003-0000-0000-0000-000000000000', 'c7000007-0000-0000-0000-000000000000')), array['expired', 'completed', 'cancelled', 'expired'], 'unlinking does not change any session status');

-- An unlinked route cannot be linked back to a terminal session
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.link_route_to_session('c7e00001-0000-0000-0000-000000000000'::uuid, 'c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'the unlinked route cannot be relinked to its expired session');
select throws_ok($$select public.link_route_to_session('c7e00002-0000-0000-0000-000000000000'::uuid, 'c7000002-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'the unlinked route cannot be relinked to its completed session');
select throws_ok($$select public.link_route_to_session('c7e00003-0000-0000-0000-000000000000'::uuid, 'c7000003-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'the unlinked route cannot be relinked to its cancelled session');
select throws_ok($$select public.link_route_to_session('c7e00001-0000-0000-0000-000000000000'::uuid, 'c7000008-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session status does not allow linking a route', 'the unlinked route cannot be linked to any other terminal session either');
select throws_ok($$update public.routes set session_id = null where id = 'c7e00008-0000-0000-0000-000000000000'$$, '42501', null, 'clients still have no column grant on routes.session_id');
reset role;
select throws_ok($$update public.routes set session_id = 'c7000001-0000-0000-0000-000000000000' where id = 'c7e00001-0000-0000-0000-000000000000'$$, '23514', 'session status does not allow linking a route', 'even a privileged writer cannot link a route to the expired session');

-- Reuse: the route is free to link to an active session, and the old session is untouched
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.link_route_to_session('c7e00001-0000-0000-0000-000000000000'::uuid, 'c7000006-0000-0000-0000-000000000000'::uuid)$$, 'the route from the expired session links to a new published session');
select throws_ok($$select public.link_route_to_session('c7e00002-0000-0000-0000-000000000000'::uuid, 'c7000006-0000-0000-0000-000000000000'::uuid)$$, '23505', null, 'one route per session still holds: a second route cannot join the same session');
select lives_ok($$select public.unlink_route('c7e00001-0000-0000-0000-000000000000'::uuid)$$, 'the reused route can be unlinked again while its new session is published');
select lives_ok($$select public.unlink_route('c7e00001-0000-0000-0000-000000000000'::uuid)$$, 'unlinking an unlinked route is still a no-op');
select lives_ok($$select public.unlink_route('c7e00005-0000-0000-0000-000000000000'::uuid)$$, 'unlinking from a published session still works');
reset role;
select ok((select count(*) = 2 from public.routes where id in ('c7e00001-0000-0000-0000-000000000000', 'c7e00005-0000-0000-0000-000000000000') and session_id is null), 'both of those routes are unlinked');

-- Expired former drafts: current behavior, pending a product decision (see the follow-up handover and ADR 0009 amendment)
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c7aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$delete from public.sessions where id = 'c7000007-0000-0000-0000-000000000000'$$, 'CURRENT BEHAVIOR: deleting an expired former draft is not an error');
select lives_ok($$delete from public.sessions where id = 'c7000008-0000-0000-0000-000000000000'$$, 'CURRENT BEHAVIOR: deleting an expired session is not an error');
reset role;
select ok((select count(*) = 2 from public.sessions where id in ('c7000007-0000-0000-0000-000000000000', 'c7000008-0000-0000-0000-000000000000')), 'CURRENT BEHAVIOR: both expired rows survive, because the delete policy is draft-only (RLS filters them); reassess if the product decision changes');
reset role;

-- Structural: the C4 lock order is preserved
select ok(position('for share' in pg_get_functiondef('public.unlink_route(uuid)'::regprocedure)) between 1 and position('for update' in pg_get_functiondef('public.unlink_route(uuid)'::regprocedure)) - 1, 'unlink_route still locks the session (for share) before the route (for update)');
-- Fail-closed status rule (audit L-A). A future enum value cannot be tested without altering the enum (ALTER TYPE ... ADD VALUE inside the
-- test transaction cannot be used until it commits), so the rule is pinned two ways: (1) every existing status is classified here, so adding
-- a status to the enum fails this assertion until someone decides, in unlink_route and in this list, whether it may be unlinked; (2) the
-- function body is an allow-list (not in (...)) and no longer a block-list on in_progress.
select is_empty($$select s from unnest(enum_range(null::public.session_status)) s where s::text <> all (array['draft', 'published', 'open', 'full', 'in_progress', 'completed', 'cancelled', 'expired'])$$, 'every session status is classified: a new enum value fails here until unlink_route and this test are updated on purpose');
select ok(position('not in (''draft'', ''published'', ''open'', ''full'', ''completed'', ''cancelled'', ''expired'')' in (select p.prosrc from pg_proc p where p.oid = 'public.unlink_route(uuid)'::regprocedure)) > 0
      and position('= ''in_progress''' in (select p.prosrc from pg_proc p where p.oid = 'public.unlink_route(uuid)'::regprocedure)) = 0, 'unlink_route uses an explicit allow-list of seven statuses and does not block-list in_progress (fails closed for future statuses)');
select * from finish();
rollback;
