-- Phase 5 / M5: category route rules, publish gate, linking/unlinking and ownership.
begin;
select plan(27);
insert into auth.users (id, raw_user_meta_data) values ('a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"m5_a"}'), ('a5bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"m5_b"}');
-- A owns: convoy drafts c1 (no route), c2 (route), c3 (route to be unlinked); community events e1 (none), e2 (route); meet-up m1. B owns convoy draft cb.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('a5000001-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 convoy none', 'convoy', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a5000002-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 convoy route', 'convoy', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a5000003-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 convoy unlinked', 'convoy', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a5000004-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 event none', 'community_event', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a5000005-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 event route', 'community_event', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a5000006-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 meetup', 'meet_up', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('a50000b1-0000-0000-0000-000000000000', 'a5bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'M5 B convoy', 'convoy', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true);
insert into public.routes (id, owner_id, title, geometry, waypoints) values
 ('a5e00001-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 r1', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('a5e00002-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 r2', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('a5e00003-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 r3', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('a5e00004-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 r4', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('a5e00005-0000-0000-0000-000000000000', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'M5 r5', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]'),
 ('a5e000b1-0000-0000-0000-000000000000', 'a5bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'M5 B route', 'LINESTRING(106.8 -6.2,107.6 -6.9)', '[[106.8,-6.2],[107.6,-6.9]]');

-- Schema shape
select ok(not has_function_privilege('authenticated', 'public.session_has_route(uuid)', 'execute') and not has_function_privilege('anon', 'public.session_has_route(uuid)', 'execute'), 'session_has_route is not callable by clients');
select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.session_has_route(uuid)'::regprocedure), 'session_has_route is definer with an empty search_path');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);

-- Convoy: route required before publishing
select throws_ok($$select public.transition_session('a5000001-0000-0000-0000-000000000000', 'published')$$, '23514', 'a convoy needs a route before it can be published', 'convoy without a route cannot be published');
select is((select status::text from public.sessions where id = 'a5000001-0000-0000-0000-000000000000'), 'draft', 'the failed publish leaves the convoy a draft');
select lives_ok($$select public.link_route_to_session('a5e00002-0000-0000-0000-000000000000'::uuid, 'a5000002-0000-0000-0000-000000000000'::uuid)$$, 'owner links a route to a convoy draft');
select is((select public.transition_session('a5000002-0000-0000-0000-000000000000', 'published'))::text, 'published', 'convoy with a route publishes');
select lives_ok($$select public.link_route_to_session('a5e00003-0000-0000-0000-000000000000'::uuid, 'a5000003-0000-0000-0000-000000000000'::uuid)$$, 'second convoy draft gets a route');
select lives_ok($$select public.unlink_route('a5e00003-0000-0000-0000-000000000000'::uuid)$$, 'owner unlinks it again while still a draft');
select throws_ok($$select public.transition_session('a5000003-0000-0000-0000-000000000000', 'published')$$, '23514', 'a convoy needs a route before it can be published', 'a convoy whose route was unlinked cannot be published');
select throws_ok($$select public.link_route_to_session('a5e00004-0000-0000-0000-000000000000'::uuid, 'a5000002-0000-0000-0000-000000000000'::uuid)$$, '23505', null, 'a convoy cannot get a second route (exactly one)');

-- Community event: route optional
select is((select public.transition_session('a5000004-0000-0000-0000-000000000000', 'published'))::text, 'published', 'community event publishes without a route');
select lives_ok($$select public.link_route_to_session('a5e00004-0000-0000-0000-000000000000'::uuid, 'a5000005-0000-0000-0000-000000000000'::uuid)$$, 'community event accepts a route');
select is((select public.transition_session('a5000005-0000-0000-0000-000000000000', 'published'))::text, 'published', 'community event publishes with a route');
select is((select session_id from public.routes where id = 'a5e00004-0000-0000-0000-000000000000'), 'a5000005-0000-0000-0000-000000000000'::uuid, 'the community event link is stored');
select lives_ok($$select public.unlink_route('a5e00004-0000-0000-0000-000000000000'::uuid)$$, 'community event route can be unlinked');

-- Other categories: attachment prohibited
select throws_ok($$select public.link_route_to_session('a5e00005-0000-0000-0000-000000000000'::uuid, 'a5000006-0000-0000-0000-000000000000'::uuid)$$, '23514', 'this session category cannot have a route', 'meet-up cannot have a route');
select is((select count(*) from public.routes where session_id = 'a5000006-0000-0000-0000-000000000000')::int, 0, 'no link was stored on the meet-up');

-- Ownership
select throws_ok($$select public.link_route_to_session('a5e00005-0000-0000-0000-000000000000'::uuid, 'a50000b1-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'cannot link to another organizer''s session');
select throws_ok($$select public.link_route_to_session('a5e000b1-0000-0000-0000-000000000000'::uuid, 'a5000001-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'route not found', 'cannot link another user''s route');
select throws_ok($$select public.transition_session('a50000b1-0000-0000-0000-000000000000', 'published')$$, 'P0002', 'session not found', 'cannot publish another organizer''s convoy');
select throws_ok($$update public.routes set session_id = 'a5000001-0000-0000-0000-000000000000' where id = 'a5e00005-0000-0000-0000-000000000000'$$, '42501', null, 'clients still cannot write routes.session_id directly');

-- Privileged writers are held to the same category rule and the publish gate
reset role;
select throws_ok($$update public.routes set session_id = 'a5000006-0000-0000-0000-000000000000' where id = 'a5e00005-0000-0000-0000-000000000000'$$, '23514', 'this session category cannot have a route', 'privileged writer cannot attach a route to a meet-up');
select throws_ok($$update public.sessions set status = 'published' where id = 'a5000001-0000-0000-0000-000000000000'$$, '23514', 'a convoy needs a route before it can be published', 'privileged publish of a route-less convoy is rejected too');
select lives_ok($$update public.sessions set category = 'community_event' where id = 'a5000002-0000-0000-0000-000000000000'$$, 'a session with a route can switch convoy to community event');
select throws_ok($$update public.sessions set category = 'meet_up' where id = 'a5000002-0000-0000-0000-000000000000'$$, '23514', 'cannot change category while a route is linked', 'but not to a category that prohibits routes');
select lives_ok($$update public.sessions set category = 'meet_up' where id = 'a5000001-0000-0000-0000-000000000000'$$, 'a route-less session can change category freely');

-- Route privacy: nobody but the owner sees a route row
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a5bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select count(*) from public.routes where owner_id = 'a5aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')::int, 0, 'another user cannot read the organizer''s routes');
select * from finish();
rollback;
