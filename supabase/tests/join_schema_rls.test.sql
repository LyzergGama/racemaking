-- Phase 6 / M1 patch 1: schema shape, RLS, grants, integrity triggers. Fixtures run as the test superuser, like the M1-M6 tests.
begin;
select plan(51);
insert into auth.users (id, raw_user_meta_data) values
 ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"jr_org"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"jr_b"}'),
 ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"jr_c"}'), ('22222222-2222-2222-2222-222222222222', '{"username":"jr_other_org"}'),
 ('f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', '{"username":"jr_stranger"}');
-- A organizes everything below; Z (22222222...) organizes one session of their own.
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('c6000001-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR open', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000002-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR draft', 'meet_up', 'draft', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR cap2', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 2, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000004-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR to cancel', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000005-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR to start', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000006-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'JR running', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true),
 ('c6000007-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'JR other organizer', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 3, 'SRID=4326;POINT(106.8456 -6.2088)', true);
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours', status = 'in_progress' where id = 'c6000006-0000-0000-0000-000000000000';

-- Requests: B and C are pending on the open session; B also has a pending request on Z's session.
insert into public.session_join_requests (id, session_id, requester_id) values
 ('d6000001-0000-0000-0000-000000000000', 'c6000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d6000002-0000-0000-0000-000000000000', 'c6000001-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc'),
 ('d6000003-0000-0000-0000-000000000000', 'c6000007-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

-- ------------------------------------------------------------ schema shape
select ok((select relrowsecurity from pg_class where oid = 'public.session_join_requests'::regclass), 'RLS enabled on session_join_requests');
select ok((select relrowsecurity from pg_class where oid = 'public.session_participants'::regclass), 'RLS enabled on session_participants');
select is((select count(*)::int from pg_tables where schemaname = 'public' and tablename in ('session_join_requests', 'session_participants')), 2, 'requests and participants are separate tables');
select ok((select indexdef from pg_indexes where schemaname = 'public' and indexname = 'join_requests_one_pending') ~ 'UNIQUE INDEX.*\(session_id, requester_id\).*WHERE \(status = ''pending''', 'one pending request per person and session (partial unique index)');
select ok((select indexdef from pg_indexes where schemaname = 'public' and indexname = 'participants_one_active') ~ 'UNIQUE INDEX.*\(session_id, user_id\).*WHERE \(status = ''active''', 'one active membership per person and session (partial unique index)');
select col_is_unique('public', 'session_participants', 'request_id', 'one membership per approved request');
select throws_ok($$insert into public.session_join_requests (session_id, requester_id) values ('c6000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')$$, '23505', null, 'a second pending request by the same person is rejected');

-- ------------------------------------------------------------ anon: nothing
set local role anon;
select throws_ok('select * from public.session_join_requests', '42501', null, 'anon cannot read requests');
select throws_ok('select * from public.session_participants', '42501', null, 'anon cannot read participants');
reset role;

-- ------------------------------------------------------------ authenticated: read-only, row-scoped
set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select count(*)::int from public.session_join_requests), 2, 'B sees only their own two requests');
select is((select count(*)::int from public.session_join_requests where requester_id <> 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 0, 'B sees nobody else''s request');
select throws_ok($$select updated_at from public.session_join_requests$$, '42501', null, 'columns outside the grant are not readable');
select throws_ok($$insert into public.session_join_requests (session_id, requester_id) values ('c6000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')$$, '42501', null, 'clients cannot insert a request directly');
select throws_ok($$update public.session_join_requests set status = 'approved' where id = 'd6000001-0000-0000-0000-000000000000'$$, '42501', null, 'clients cannot approve a request by direct update');
select throws_ok($$delete from public.session_join_requests where id = 'd6000001-0000-0000-0000-000000000000'$$, '42501', null, 'clients cannot delete request history');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000001-0000-0000-0000-000000000000')$$, '42501', null, 'clients cannot insert a participant directly');
select throws_ok($$update public.session_participants set status = 'left'$$, '42501', null, 'clients cannot update participants directly');
select throws_ok($$delete from public.session_participants$$, '42501', null, 'clients cannot delete participants');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select is((select count(*)::int from public.session_join_requests), 1, 'C sees only their own request');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is((select count(*)::int from public.session_join_requests), 2, 'the organizer sees the requests of their own session');
select is((select count(*)::int from public.session_join_requests where session_id = 'c6000007-0000-0000-0000-000000000000'), 0, 'the organizer does not see requests to another organizer''s session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
select is((select count(*)::int from public.session_join_requests), 1, 'another organizer sees only requests to their own session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', true);
select is((select count(*)::int from public.session_join_requests), 0, 'an unrelated user sees no requests');
reset role;

-- ------------------------------------------------------------ request integrity triggers (every writer, including the superuser)
select throws_ok($$insert into public.session_join_requests (session_id, requester_id) values ('c6000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, '23514', 'organizers cannot join their own session', 'the organizer cannot request their own session');
select throws_ok($$insert into public.session_join_requests (session_id, requester_id, status, resolved_at) values ('c6000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'approved', now())$$, '23514', 'a request starts as pending', 'a request cannot be created already approved');
select throws_ok($$update public.session_join_requests set requester_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc' where id = 'd6000003-0000-0000-0000-000000000000'$$, '23514', 'a request cannot be moved to another session or person', 'a request cannot be handed to another person');
select throws_ok($$update public.session_join_requests set session_id = 'c6000003-0000-0000-0000-000000000000' where id = 'd6000003-0000-0000-0000-000000000000'$$, '23514', 'a request cannot be moved to another session or person', 'a request cannot be moved to another session');
select throws_ok($$update public.session_join_requests set status = 'approved' where id = 'd6000003-0000-0000-0000-000000000000'$$, '23514', null, 'a resolved status needs a resolution time (check constraint)');
update public.session_join_requests set status = 'rejected', resolved_at = now() where id = 'd6000003-0000-0000-0000-000000000000';
select throws_ok($$update public.session_join_requests set status = 'approved', resolved_at = now() where id = 'd6000003-0000-0000-0000-000000000000'$$, '23514', 'a resolved request cannot be changed', 'a rejected request is frozen: it cannot be approved later');
select throws_ok($$update public.session_join_requests set status = 'pending', resolved_at = null where id = 'd6000003-0000-0000-0000-000000000000'$$, '23514', 'a resolved request cannot be changed', 'a rejected request cannot be reopened');

-- ------------------------------------------------------------ participant integrity triggers
-- B approved on the cap-2 session, C approved there too: that session is now exactly full.
insert into public.session_join_requests (id, session_id, requester_id) values
 ('d6000011-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d6000012-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc'),
 ('d6000013-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000011-0000-0000-0000-000000000000')$$, '23514', 'a participant needs an approved request for this session', 'a pending request does not admit anyone');
update public.session_join_requests set status = 'approved', resolved_at = now() where id in ('d6000011-0000-0000-0000-000000000000', 'd6000012-0000-0000-0000-000000000000', 'd6000013-0000-0000-0000-000000000000');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000003-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'd6000011-0000-0000-0000-000000000000')$$, '23514', 'a participant needs an approved request for this session', 'a request cannot admit a different person');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000001-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000011-0000-0000-0000-000000000000')$$, '23514', 'a participant needs an approved request for this session', 'a request cannot admit someone to a different session');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000003-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'd6000011-0000-0000-0000-000000000000')$$, '23514', 'organizers cannot join their own session', 'the organizer cannot be a participant');
select lives_ok($$insert into public.session_participants (id, session_id, user_id, request_id) values ('b6000001-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000011-0000-0000-0000-000000000000')$$, 'a participant is admitted with an approved request');
select lives_ok($$insert into public.session_participants (id, session_id, user_id, request_id) values ('b6000002-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'd6000012-0000-0000-0000-000000000000')$$, 'the second seat is taken');
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000003-0000-0000-0000-000000000000', 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0', 'd6000013-0000-0000-0000-000000000000')$$, '23514', 'session is full', 'capacity is enforced by the table itself, even for a privileged writer');
select throws_ok($$update public.sessions set capacity = 1 where id = 'c6000003-0000-0000-0000-000000000000'$$, '23514', 'capacity cannot be lower than the number of participants', 'capacity cannot drop below the admitted people');

-- Participants are admitted only while the session is open or full.
insert into public.session_join_requests (id, session_id, requester_id, status, resolved_at) values ('d6000021-0000-0000-0000-000000000000', 'c6000006-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'pending', null);
update public.session_join_requests set status = 'approved', resolved_at = now() where id = 'd6000021-0000-0000-0000-000000000000';
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000006-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000021-0000-0000-0000-000000000000')$$, '23514', 'session is not accepting participants', 'nobody is admitted to a session that is in progress');
insert into public.session_join_requests (id, session_id, requester_id) values ('d6000022-0000-0000-0000-000000000000', 'c6000002-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
update public.session_join_requests set status = 'approved', resolved_at = now() where id = 'd6000022-0000-0000-0000-000000000000';
select throws_ok($$insert into public.session_participants (session_id, user_id, request_id) values ('c6000002-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'd6000022-0000-0000-0000-000000000000')$$, '23514', 'session is not accepting participants', 'nobody is admitted to a draft');

-- Membership history: active can end, ended cannot change, identity is fixed.
select throws_ok($$update public.session_participants set user_id = 'f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0' where id = 'b6000001-0000-0000-0000-000000000000'$$, '23514', 'membership identity cannot be changed', 'a membership cannot be handed to another person');
select throws_ok($$update public.session_participants set status = 'left' where id = 'b6000001-0000-0000-0000-000000000000'$$, '23514', null, 'ending a membership needs an end time (check constraint)');
select lives_ok($$update public.session_participants set status = 'removed', ended_at = now() where id = 'b6000001-0000-0000-0000-000000000000'$$, 'an active membership can end');
select throws_ok($$update public.session_participants set status = 'active', ended_at = null where id = 'b6000001-0000-0000-0000-000000000000'$$, '23514', 'ended membership cannot be changed', 'an ended membership cannot be revived');
select is((select status::text from public.session_join_requests where id = 'd6000011-0000-0000-0000-000000000000'), 'approved', 'ending a membership leaves the approved request in the history');

-- Pending requests close when the session is cancelled or starts; history is kept and nothing is deleted.
insert into public.session_join_requests (id, session_id, requester_id) values
 ('d6000031-0000-0000-0000-000000000000', 'c6000004-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d6000032-0000-0000-0000-000000000000', 'c6000005-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('d6000033-0000-0000-0000-000000000000', 'c6000005-0000-0000-0000-000000000000', 'cccccccc-cccc-cccc-cccc-cccccccccccc');
update public.sessions set status = 'cancelled' where id = 'c6000004-0000-0000-0000-000000000000';
select is((select status::text from public.session_join_requests where id = 'd6000031-0000-0000-0000-000000000000'), 'closed', 'cancelling a session closes its pending requests');
select ok((select resolved_at is not null from public.session_join_requests where id = 'd6000031-0000-0000-0000-000000000000'), 'a closed request carries its resolution time');
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours' where id = 'c6000005-0000-0000-0000-000000000000';
update public.sessions set status = 'in_progress' where id = 'c6000005-0000-0000-0000-000000000000';
select is((select count(*)::int from public.session_join_requests where session_id = 'c6000005-0000-0000-0000-000000000000' and status = 'closed'), 2, 'starting a session closes every pending request');
select is((select status::text from public.session_join_requests where id = 'd6000001-0000-0000-0000-000000000000'), 'pending', 'requests of other sessions are untouched');
select is((select count(*)::int from public.session_join_requests where session_id in ('c6000001-0000-0000-0000-000000000000', 'c6000002-0000-0000-0000-000000000000', 'c6000003-0000-0000-0000-000000000000', 'c6000004-0000-0000-0000-000000000000', 'c6000005-0000-0000-0000-000000000000', 'c6000006-0000-0000-0000-000000000000', 'c6000007-0000-0000-0000-000000000000')), 11, 'no request row was ever deleted by any of this');

-- Deleting a session (only possible for a draft, or by an administrator) takes its dependent rows with it.
delete from public.sessions where id = 'c6000002-0000-0000-0000-000000000000';
select is((select count(*)::int from public.session_join_requests where session_id = 'c6000002-0000-0000-0000-000000000000'), 0, 'deleting a session removes its dependent requests (cascade)');
select * from finish();
rollback;
