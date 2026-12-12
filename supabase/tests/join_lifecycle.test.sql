-- Phase 6 / M1 patch 2: RPC authorization and the join request lifecycle (request, withdraw, approve, reject, remove, leave).
-- Fixtures run as the test superuser. Everything else runs as anon or authenticated through the RPCs, never by writing the tables.
begin;
select plan(103);
insert into auth.users (id, raw_user_meta_data) values
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"lc_org"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"lc_b"}'),
 ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"lc_c"}'), ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"lc_d"}'),
 ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '{"username":"lc_e"}'), ('22222222-2222-2222-2222-222222222222', '{"username":"lc_other_org"}'),
 ('f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', '{"username":"lc_stranger"}'), ('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', '{"username":"lc_admin"}'),
 ('91919191-9191-9191-9191-919191919191', '{"username":"lc_q1"}'), ('92929292-9292-9292-9292-929292929292', '{"username":"lc_q2"}');
update public.profiles set role = 'admin' where id = 'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1';
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by)
 values ('00000c01-0000-0000-0000-000000000000', 'LC open lot', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{meet_up}', false, 'ev/lc1', 'verified', now(), 'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1');
-- Sessions of organizer A (aaaaaaaa...) in every status that matters.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('c7000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC open cap2', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC published', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC draft', 'meet_up', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000004-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC running', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000005-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC completed', 'meet_up', 'completed', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000006-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC cancelled', 'meet_up', 'cancelled', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000007-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC expired', 'meet_up', 'expired', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000008-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC past end', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000009-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC stale full', 'meet_up', 'full', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c700000a-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC venue', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.9 -6.5)', true),
 ('c700000b-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC to cancel', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c700000c-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'LC ends later', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c7000010-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'LC other organizer', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(106.8456 -6.2088)', true);
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours', status = 'in_progress' where id = 'c7000004-0000-0000-0000-000000000000';
update public.sessions set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = 'c7000008-0000-0000-0000-000000000000';
-- Twenty open sessions (two organizers, ten each: the per-organizer cap) so a person can hold twenty pending requests.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
 select ('c71' || lpad(g::text, 5, '0') || '-0000-0000-0000-000000000000')::uuid, case when g <= 10 then '91919191-9191-9191-9191-919191919191'::uuid else '92929292-9292-9292-9292-929292929292'::uuid end,
        'LC cap filler ' || g, 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 5, 'SRID=4326;POINT(106.8456 -6.2088)', true from generate_series(1, 20) g;
insert into public.session_join_requests (session_id, requester_id) select id, 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0' from public.sessions where organizer_id in ('91919191-9191-9191-9191-919191919191', '92929292-9292-9292-9292-929292929292');

-- Look-up helpers, created inside this rolled-back transaction (definer, so they work under any role): the latest request or participant row for a person in a session.
create function public.lc_rid(s uuid, u uuid, st text default null) returns uuid language sql stable security definer as $$
  select id from public.session_join_requests where session_id = s and requester_id = u and (st is null or status::text = st) order by created_at desc, id limit 1 $$;
create function public.lc_pid(s uuid, u uuid, st text default 'active') returns uuid language sql stable security definer as $$
  select id from public.session_participants where session_id = s and user_id = u and status::text = st limit 1 $$;
create function public.lc_status(s uuid) returns text language sql stable security definer as $$ select status::text from public.sessions where id = s $$;
grant execute on function public.lc_rid(uuid, uuid, text), public.lc_pid(uuid, uuid, text), public.lc_status(uuid) to anon, authenticated;

-- ------------------------------------------------------------ grants
select is((select bool_or(has_function_privilege('anon', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('request_to_join', 'withdraw_join_request', 'approve_join_request', 'reject_join_request', 'remove_participant', 'leave_session', 'list_my_join_requests')), false, 'anon can execute none of the join RPCs');
select is((select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('request_to_join', 'withdraw_join_request', 'approve_join_request', 'reject_join_request', 'remove_participant', 'leave_session', 'list_my_join_requests')), true, 'authenticated can execute every join RPC');
select is((select bool_or(has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('session_sync_seat_status', 'join_requests_guard', 'session_participants_guard', 'sessions_capacity_participants_guard', 'sessions_close_pending_requests')), false, 'internal helpers and trigger functions are not executable by clients');
select is((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('request_to_join', 'withdraw_join_request', 'approve_join_request', 'reject_join_request', 'remove_participant', 'leave_session', 'list_my_join_requests', 'session_sync_seat_status', 'join_requests_guard', 'session_participants_guard')), true, 'every join function is SECURITY DEFINER with an empty search_path');

-- ------------------------------------------------------------ anon and signed-out
set local role anon;
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot request to join');
select throws_ok($$select public.approve_join_request('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot approve');
select throws_ok($$select public.reject_join_request('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot reject');
select throws_ok($$select public.withdraw_join_request('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot withdraw');
select throws_ok($$select public.remove_participant('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot remove a participant');
select throws_ok($$select public.leave_session('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', null, 'anon cannot leave');
select throws_ok($$select * from public.list_my_join_requests()$$, '42501', null, 'anon cannot list requests');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', 'sign in required', 'a token without a user cannot request');
select throws_ok($$select public.approve_join_request('c7000001-0000-0000-0000-000000000000'::uuid)$$, '42501', 'sign in required', 'a token without a user cannot approve');

-- ------------------------------------------------------------ requesting
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'B requests an open session');
select is((select status::text from public.session_join_requests where requester_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and session_id = 'c7000001-0000-0000-0000-000000000000'), 'pending', 'the new request is pending');
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23505', 'a join request is already pending', 'a second pending request is rejected');
select throws_ok($$select public.request_to_join('c7000002-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting join requests', 'a published (not yet open) session does not accept requests');
select throws_ok($$select public.request_to_join('c7000009-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting join requests', 'a full session does not accept requests');
select throws_ok($$select public.request_to_join('c7000003-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'a draft looks like a missing session');
select throws_ok($$select public.request_to_join('c7000004-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'a session in progress looks like a missing session');
select throws_ok($$select public.request_to_join('c7000005-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'a completed session looks like a missing session');
select throws_ok($$select public.request_to_join('c7000006-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'a cancelled session looks like a missing session');
select throws_ok($$select public.request_to_join('c7000007-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'session not found', 'an expired session looks like a missing session');
select throws_ok($$select public.request_to_join('99999999-9999-9999-9999-999999999999'::uuid)$$, 'P0002', 'session not found', 'a missing session gives the identical error');
select throws_ok($$select public.request_to_join('c7000008-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session has ended', 'an open session past its end time does not accept requests');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'organizers cannot join their own session', 'the organizer cannot request their own session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'C requests the same session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'D requests the same session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'too many pending join requests', 'a person with twenty pending requests cannot add a twenty-first');

-- ------------------------------------------------------------ approval: authorization (not found, never forbidden: no oracle)
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'request not found', 'another requester cannot approve a request');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'request not found', 'a requester cannot approve their own request');
select throws_ok($$select public.reject_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'request not found', 'a requester cannot reject their own request');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'request not found', 'another organizer cannot approve a request to someone else''s session');
select throws_ok($$select public.reject_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'request not found', 'another organizer cannot reject it either');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.approve_join_request('99999999-9999-9999-9999-999999999999'::uuid)$$, 'P0002', 'request not found', 'a missing request gives the identical error');

-- ------------------------------------------------------------ approval and capacity (cap 2: B, then C fill it; D must not fit)
select lives_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'the organizer approves B');
select is((select status::text from public.session_join_requests where id = public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')), 'approved', 'B''s request is approved');
select is((select count(*)::int from public.session_participants where session_id = 'c7000001-0000-0000-0000-000000000000' and user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and status = 'active'), 1, 'B is an active participant');
select is((select status::text from public.sessions where id = 'c7000001-0000-0000-0000-000000000000'), 'open', 'one seat of two taken: the session stays open');
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'approved'))$$, '23514', 'request is not pending', 'an approved request cannot be approved twice');
select lives_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc'))$$, 'the organizer approves C');
select is((select status::text from public.sessions where id = 'c7000001-0000-0000-0000-000000000000'), 'full', 'the last seat flips the session to full in the same step');
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd'))$$, '23514', 'session is full', 'D cannot be approved beyond capacity');
select is((select status::text from public.session_join_requests where id = public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd')), 'pending', 'the failed approval left D''s request pending');
select is((select count(*)::int from public.session_participants where session_id = 'c7000001-0000-0000-0000-000000000000' and status = 'active'), 2, 'exactly two participants hold the two seats');
select lives_ok($$select public.reject_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd'))$$, 'the organizer rejects D');
select ok((select status = 'rejected' and resolved_at is not null from public.session_join_requests where id = public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd')), 'D''s request is rejected and stamped');
select throws_ok($$select public.reject_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd'))$$, '23514', 'request is not pending', 'a rejected request cannot be rejected again');
select throws_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd'))$$, '23514', 'request is not pending', 'a rejected request cannot be approved later');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting join requests', 'D cannot ask again while the session is full');

-- ------------------------------------------------------------ revocation by the organizer
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.remove_participant(public.lc_pid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'participant not found', 'a participant cannot remove themselves through the organizer function');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select throws_ok($$select public.remove_participant(public.lc_pid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'P0002', 'participant not found', 'another organizer cannot remove a participant');
select throws_ok($$select public.reject_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'approved'))$$, 'P0002', 'request not found', 'another organizer cannot touch an approved request');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.remove_participant(public.lc_pid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'the organizer removes B');
select ok((select status = 'removed' and ended_at is not null from public.session_participants where session_id = 'c7000001-0000-0000-0000-000000000000' and user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 'B''s membership is ended and stamped');
select is((select status::text from public.sessions where id = 'c7000001-0000-0000-0000-000000000000'), 'open', 'the freed seat reopens the session');
select is((select status::text from public.session_join_requests where id = public.lc_rid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')), 'approved', 'B''s approved request stays in the history');
select throws_ok($$select public.remove_participant(public.lc_pid('c7000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'removed'))$$, '23514', 'participant is not active', 'an ended membership cannot be removed again');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'you were removed from this session', 'a removed participant cannot ask again');
select throws_ok($$select public.leave_session('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'membership not found', 'a removed participant has no membership to leave');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select throws_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'your request to join this session was declined', 'a rejected person cannot ask again');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', true);
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'E requests the reopened session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.approve_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'))$$, 'the organizer approves E into the freed seat');
select is((select status::text from public.sessions where id = 'c7000001-0000-0000-0000-000000000000'), 'full', 'the session is full again');

-- ------------------------------------------------------------ leaving, withdrawing, history
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', true);
select throws_ok($$select public.leave_session('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'P0002', 'membership not found', 'a non-member cannot leave');
select throws_ok($$select public.leave_session('99999999-9999-9999-9999-999999999999'::uuid)$$, 'P0002', 'membership not found', 'leaving a missing session gives the identical error');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select lives_ok($$select public.leave_session('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'C leaves');
select ok((select status = 'left' and ended_at is not null from public.session_participants where session_id = 'c7000001-0000-0000-0000-000000000000' and user_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'), 'C''s membership is ended and stamped');
select is(public.lc_status('c7000001-0000-0000-0000-000000000000'), 'open', 'leaving frees the seat and reopens the session');
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'someone who left may ask again');
select is((select count(*)::int from public.session_join_requests where session_id = 'c7000001-0000-0000-0000-000000000000' and requester_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc'), 2, 'the old request and the new one are both kept');
select lives_ok($$select public.withdraw_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'pending'))$$, 'C withdraws the new request');
select is((select count(*)::int from public.session_join_requests where session_id = 'c7000001-0000-0000-0000-000000000000' and requester_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc' and status = 'withdrawn' and resolved_at is not null), 1, 'the request is withdrawn and stamped');
select throws_ok($$select public.withdraw_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'withdrawn'))$$, '23514', 'only a pending request can be withdrawn', 'a withdrawn request cannot be withdrawn again');
select throws_ok($$select public.withdraw_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'approved'))$$, '23514', 'only a pending request can be withdrawn', 'an approved request cannot be withdrawn');
select throws_ok($$select public.withdraw_join_request(public.lc_rid('c7000001-0000-0000-0000-000000000000', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'))$$, 'P0002', 'request not found', 'nobody can withdraw someone else''s request');
select throws_ok($$select public.withdraw_join_request('99999999-9999-9999-9999-999999999999'::uuid)$$, 'P0002', 'request not found', 'withdrawing a missing request gives the identical error');
select lives_ok($$select public.request_to_join('c7000001-0000-0000-0000-000000000000'::uuid)$$, 'a withdrawn request does not block a new one');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select count(*)::int from public.list_my_join_requests()), (select count(*)::int from public.session_join_requests), 'B''s list holds exactly B''s own requests');
select ok(not exists (select 1 from jsonb_object_keys(to_jsonb((select r from public.list_my_join_requests() r limit 1))) k where k in ('title', 'description', 'meeting_point', 'area_label', 'destination_label', 'organizer_id')), 'the list carries no private or free-text session field');

-- ------------------------------------------------------------ no approvals once a session is not open or full (pending rows planted by the superuser)
reset role;
insert into public.session_join_requests (id, session_id, requester_id) values
 ('d7000001-0000-0000-0000-000000000000', 'c7000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000002-0000-0000-0000-000000000000', 'c7000002-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000003-0000-0000-0000-000000000000', 'c7000004-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000004-0000-0000-0000-000000000000', 'c7000005-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000005-0000-0000-0000-000000000000', 'c7000006-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000006-0000-0000-0000-000000000000', 'c7000007-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000007-0000-0000-0000-000000000000', 'c7000008-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d7000008-0000-0000-0000-000000000000', 'c7000009-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.approve_join_request('d7000001-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval in a draft');
select throws_ok($$select public.approve_join_request('d7000002-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval while only published');
select throws_ok($$select public.approve_join_request('d7000003-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval once in progress');
select throws_ok($$select public.approve_join_request('d7000004-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval after completion');
select throws_ok($$select public.approve_join_request('d7000005-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval after cancellation');
select throws_ok($$select public.approve_join_request('d7000006-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session is not accepting approvals', 'no approval after expiry');
select throws_ok($$select public.approve_join_request('d7000007-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session has ended', 'no approval after the session''s end time');
select is((select count(*)::int from public.session_participants where session_id in ('c7000003-0000-0000-0000-000000000000', 'c7000002-0000-0000-0000-000000000000', 'c7000004-0000-0000-0000-000000000000', 'c7000005-0000-0000-0000-000000000000', 'c7000006-0000-0000-0000-000000000000', 'c7000007-0000-0000-0000-000000000000', 'c7000008-0000-0000-0000-000000000000')), 0, 'none of those attempts created a participant');
select lives_ok($$select public.approve_join_request('d7000008-0000-0000-0000-000000000000'::uuid)$$, 'a stale full session with a free seat still admits (capacity is counted from rows)');
select is((select status::text from public.sessions where id = 'c7000009-0000-0000-0000-000000000000'), 'open', 'and is healed back to open');

-- Cancelling through the organizer RPC closes pending requests; they cannot be approved afterwards.
reset role;
insert into public.session_join_requests (id, session_id, requester_id) values ('d7000010-0000-0000-0000-000000000000', 'c700000b-0000-0000-0000-000000000000', 'dddddddd-dddd-dddd-dddd-dddddddddddd');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.transition_session('c700000b-0000-0000-0000-000000000000'::uuid, 'full')$$, '23514', 'this change is system-only', 'organizers still cannot set full by hand');
select lives_ok($$select public.transition_session('c700000b-0000-0000-0000-000000000000'::uuid, 'cancelled')$$, 'the organizer cancels the session');
select is((select status::text from public.session_join_requests where id = 'd7000010-0000-0000-0000-000000000000'), 'closed', 'its pending request is closed');
select throws_ok($$select public.approve_join_request('d7000010-0000-0000-0000-000000000000'::uuid)$$, '23514', 'request is not pending', 'a closed request cannot be approved');

-- A membership cannot be changed once the session has ended.
reset role;
insert into public.session_join_requests (id, session_id, requester_id) values ('d7000020-0000-0000-0000-000000000000', 'c700000c-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
update public.session_join_requests set status = 'approved', resolved_at = now() where id = 'd7000020-0000-0000-0000-000000000000';
insert into public.session_participants (id, session_id, user_id, request_id) values ('b7000020-0000-0000-0000-000000000000', 'c700000c-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd7000020-0000-0000-0000-000000000000');
update public.sessions set status = 'cancelled' where id = 'c700000c-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.remove_participant('b7000020-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session has ended', 'no removal after the session ended');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.leave_session('c700000c-0000-0000-0000-000000000000'::uuid)$$, '23514', 'session has ended', 'no leaving after the session ended');

-- ------------------------------------------------------------ a revocation never fails because the venue lost its approval
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
reset role;
update public.sessions set venue_id = '00000c01-0000-0000-0000-000000000000' where id = 'c700000a-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select lives_ok($$select public.request_to_join('c700000a-0000-0000-0000-000000000000'::uuid)$$, 'B requests the venue session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select lives_ok($$select public.request_to_join('c700000a-0000-0000-0000-000000000000'::uuid)$$, 'C requests the venue session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.approve_join_request(public.lc_rid('c700000a-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'B is approved at the venue');
select lives_ok($$select public.approve_join_request(public.lc_rid('c700000a-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc'))$$, 'C is approved at the venue');
reset role;
update public.approved_venues set verification_status = 'suspended' where id = '00000c01-0000-0000-0000-000000000000';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.remove_participant(public.lc_pid('c700000a-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'))$$, 'the organizer can still remove B after the venue was suspended');
select is((select status::text from public.session_participants where id = public.lc_pid('c700000a-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'removed')), 'removed', 'B''s membership ended');
select is((select status::text from public.sessions where id = 'c700000a-0000-0000-0000-000000000000'), 'full', 'the session stays full: it cannot reopen at a venue that is no longer approved');
select * from finish();
rollback;
