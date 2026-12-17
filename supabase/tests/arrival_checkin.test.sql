-- Phase 6 / M4 (ADR 0017): arrival verification, roster freeze, removal and start gates, notifications.
begin;
select plan(92);
insert into auth.users (id, raw_user_meta_data) values
 ('a9000000-0000-0000-0000-000000000001', '{"username":"m4_org"}'),
 ('a9000000-0000-0000-0000-000000000002', '{"username":"m4_other"}'),
 ('a9000000-0000-0000-0000-000000000003', '{"username":"m4_b"}'),
 ('a9000000-0000-0000-0000-000000000004', '{"username":"m4_c"}'),
 ('a9000000-0000-0000-0000-000000000005', '{"username":"m4_d"}'),
 ('a9000000-0000-0000-0000-000000000006', '{"username":"m4_e"}'),
 ('a9000000-0000-0000-0000-000000000007', '{"username":"m4_x"}');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','M4 1','meet_up','open', now() + interval '60 minutes', now() + interval '60 minutes' + interval '4 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true),
 ('c9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000001','M4 2','meet_up','open', now() + interval '300 minutes', now() + interval '300 minutes' + interval '4 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true),
 ('c9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000001','M4 3','meet_up','open', now() + interval '60 minutes', now() + interval '60 minutes' + interval '4 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true),
 ('c9000000-0000-0000-0000-000000000005','a9000000-0000-0000-0000-000000000001','M4 5','meet_up','open', now() + interval '60 minutes', now() + interval '60 minutes' + interval '4 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true),
 ('c9000000-0000-0000-0000-000000000006','a9000000-0000-0000-0000-000000000001','M4 6','meet_up','open', now() + interval '60 minutes', now() + interval '60 minutes' + interval '4 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true);
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by)
 select 'd9000000-0000-0000-0000-000000000001','M4 venue','op','SRID=4326;POINT(106.8 -6.2)','Banten','{}', false, 'e', 'pending', null, null;
update public.profiles set role = 'admin' where id = 'a9000000-0000-0000-0000-000000000002';
update public.approved_venues set verification_status='verified', verified_by='a9000000-0000-0000-0000-000000000002', last_verified_at=now() where id='d9000000-0000-0000-0000-000000000001';
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id) values
 ('c9000000-0000-0000-0000-000000000004','a9000000-0000-0000-0000-000000000001','M4 venue meet','meet_up','open', now() + interval '1 hour', now() + interval '5 hours', 10, 'd9000000-0000-0000-0000-000000000001');
-- session 5 is already past its scheduled start, for the late-opening cases
update public.sessions set starts_at = now() - interval '10 minutes' where id = 'c9000000-0000-0000-0000-000000000005';
create function public.t_admit(s uuid, u uuid) returns void language plpgsql as $$
declare r uuid := gen_random_uuid();
begin
  insert into public.session_join_requests (id, session_id, requester_id) values (r, s, u);
  update public.session_join_requests set status='approved', resolved_at=now() where id=r;
  insert into public.session_participants (session_id, user_id, request_id) values (s, u, r);
end $$;
create function public.t_pid(s uuid, u uuid) returns uuid language sql stable security definer as $$ select id from public.session_participants where session_id=s and user_id=u order by joined_at limit 1 $$;
create function public.t_rid(s uuid, u uuid) returns uuid language sql stable security definer as $$ select id from public.session_join_requests where session_id=s and requester_id=u limit 1 $$;
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
 ('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000001','M4 7','meet_up','open', now() + interval '60 minutes', now() + interval '300 minutes', 10, 'SRID=4326;POINT(106.8 -6.2)', true);
select public.t_admit('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000003'); select public.t_admit('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000004');
select public.t_admit('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000003');
select public.t_admit('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000004');
select public.t_admit('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000005');
select public.t_admit('c9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000003');
select public.t_admit('c9000000-0000-0000-0000-000000000004','a9000000-0000-0000-0000-000000000003');
select public.t_admit('c9000000-0000-0000-0000-000000000005','a9000000-0000-0000-0000-000000000003');
insert into public.session_join_requests (session_id, requester_id) values ('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000006');
select ok((select relrowsecurity from pg_class where oid='public.session_checkins'::regclass), 'session_checkins: RLS enabled');
select ok(not has_table_privilege('authenticated','public.session_checkins','select,insert,update,delete') and not has_table_privilege('anon','public.session_checkins','select,insert,update,delete'), 'session_checkins: no client grant');
select ok((select relrowsecurity from pg_class where oid='public.session_arrivals'::regclass), 'session_arrivals: RLS enabled');
select ok(not has_table_privilege('authenticated','public.session_arrivals','select,insert,update,delete') and not has_table_privilege('anon','public.session_arrivals','select,insert,update,delete'), 'session_arrivals: no client grant');
select ok((select relrowsecurity from pg_class where oid='public.session_checkin_audit'::regclass), 'session_checkin_audit: RLS enabled');
select ok(not has_table_privilege('authenticated','public.session_checkin_audit','select,insert,update,delete') and not has_table_privilege('anon','public.session_checkin_audit','select,insert,update,delete'), 'session_checkin_audit: no client grant');
select ok((select relrowsecurity from pg_class where oid='public.session_notifications'::regclass), 'session_notifications: RLS enabled');
select ok(not has_table_privilege('authenticated','public.session_notifications','select,insert,update,delete') and not has_table_privilege('anon','public.session_notifications','select,insert,update,delete'), 'session_notifications: no client grant');
select is((select bool_or(has_function_privilege('anon',oid,'execute')) from pg_proc where pronamespace='public'::regnamespace and proname in ('open_check_in','check_in_gps','verify_arrival_manual','extend_arrival_deadline','get_my_check_in','get_session_arrivals','list_my_notifications','mark_notifications_read')), false, 'anon cannot execute any arrival RPC');
select ok((select count(*)=0 from information_schema.columns where table_schema='public' and table_name in ('session_checkins','session_arrivals','session_checkin_audit','session_notifications') and column_name ~ '(lat|lng|lon|point|location|distance|geom)'), 'no coordinate or distance column exists');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000002')$q$, '23514', null, 'cannot open more than 2 hours early');
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001', 49)$q$, '23514', null, 'radius below 50 refused');
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001', 501)$q$, '23514', null, 'radius above 500 refused');
select throws_ok($q$select public.transition_session('c9000000-0000-0000-0000-000000000001','in_progress')$q$, '23514', null, 'direct start is blocked while riders are unverified, even before check-in opens');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000002', true);
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001')$q$, 'P0002', null, 'another organizer gets not found');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001')$q$, 'P0002', null, 'a participant cannot open check-in');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 10)$q$, '23514', null, 'no GPS check-in before opening');
select is((public.get_my_check_in('c9000000-0000-0000-0000-000000000001')->>'opened')::text, 'false', 'rider sees check-in not open');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001')$q$, 'organizer opens check-in');
select throws_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000001')$q$, '23514', null, 'cannot open twice');
reset role;
select is((select c.deadline = s.starts_at from session_checkins c join sessions s on s.id=c.session_id where s.id='c9000000-0000-0000-0000-000000000001')::text, 'true', 'deadline is the scheduled start');
select is((select radius_m from session_checkins where session_id='c9000000-0000-0000-0000-000000000001')::text, '100', 'default radius is 100 m');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000007', true);
select throws_ok($q$select public.request_to_join('c9000000-0000-0000-0000-000000000001')$q$, '23514', null, 'no new join requests after opening');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select throws_ok($q$select public.approve_join_request(public.t_rid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000006'))$q$, '23514', null, 'a pending request cannot be approved after opening');
reset role;
select is((select status from session_join_requests where session_id='c9000000-0000-0000-0000-000000000001' and requester_id='a9000000-0000-0000-0000-000000000006')::text, 'pending', 'the failed approval rolled back entirely');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000007', true);
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 10)$q$, 'P0002', null, 'a stranger gets not found');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000006', true);
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 10)$q$, 'P0002', null, 'a pending requester gets not found');
select is((public.get_my_check_in('c9000000-0000-0000-0000-000000000001'))::text, null, 'pending requester sees no check-in state');
select is((public.get_session_arrivals('c9000000-0000-0000-0000-000000000001'))::text, null, 'non-organizer sees no board');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select is((public.get_session_arrivals('c9000000-0000-0000-0000-000000000001'))::text, null, 'participants cannot see the board');
select is((public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 101))::text, 'poor_accuracy', 'accuracy worse than 100 m rejected');
select is((public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 'Infinity'))::text, 'poor_accuracy', 'infinite accuracy rejected');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', 'NaN', 106.8, 10)$q$, '23514', null, 'NaN latitude refused');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', 91, 106.8, 10)$q$, '23514', null, 'latitude out of range refused');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, -1)$q$, '23514', null, 'negative accuracy refused');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, null, 10)$q$, '23514', null, 'null longitude refused');
select is((public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2011, 106.8, 10))::text, 'outside_radius', 'about 122 m away is outside 100 m');
reset role;
select is((select count(*) from session_arrivals where session_id='c9000000-0000-0000-0000-000000000001')::text, '0', 'rejected readings leave no arrival');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select is((public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2008, 106.8, 100))::text, 'verified', 'about 88 m with 100 m accuracy verifies');
select is((public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 10))::text, 'already_verified', 'second check-in is idempotent');
select is((public.get_my_check_in('c9000000-0000-0000-0000-000000000001')->>'verified')::text, 'true', 'rider sees verified');
select is((select (public.get_my_check_in('c9000000-0000-0000-0000-000000000001')::text !~ '106\.8|-6\.2'))::text, 'true', 'status never contains coordinates');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select throws_ok($q$select public.remove_participant(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000004'))$q$, '23514', null, 'absent rider cannot be removed before the deadline');
select throws_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 3)$q$, '23514', null, 'stale extension count refused');
select lives_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 0)$q$, 'first extension');
select throws_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 0)$q$, '23514', null, 'a repeated tap does not extend twice');
reset role;
select is((select c.deadline - s.starts_at from session_checkins c join sessions s on s.id=c.session_id where s.id='c9000000-0000-0000-0000-000000000001')::text, '00:05:00', 'deadline moved by 5 minutes');
select is((select array_agg(recipient_id order by recipient_id) from session_notifications where session_id='c9000000-0000-0000-0000-000000000001' and kind='arrival_extended')::text, '{a9000000-0000-0000-0000-000000000004,a9000000-0000-0000-0000-000000000005}', 'only unverified riders are notified');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 1);
select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 2);
select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 3);
select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 4);
select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 5);
select throws_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 6)$q$, '23514', null, 'seventh extension refused');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select throws_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000001', 6)$q$, 'P0002', null, 'a rider cannot extend');
select throws_ok($q$select public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000004'))$q$, 'P0002', null, 'a rider cannot verify others');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000002', true);
select throws_ok($q$select public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000004'))$q$, 'P0002', null, 'another organizer cannot verify');
reset role;
update session_checkins set deadline = now() - interval '1 minute' where session_id='c9000000-0000-0000-0000-000000000001';
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.remove_participant(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000004'))$q$, 'absent rider removable after the deadline');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000004', true);
select is((public.get_joined_session('c9000000-0000-0000-0000-000000000001'))::text, null, 'removed rider loses the meeting point at once');
select is((public.get_joined_session_route('c9000000-0000-0000-0000-000000000001'))::text, null, 'removed rider loses the route at once');
select is((public.get_my_check_in('c9000000-0000-0000-0000-000000000001'))::text, null, 'removed rider has no check-in state');
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000001', -6.2, 106.8, 10)$q$, 'P0002', null, 'removed rider cannot check in');
select is((select count(*) from public.list_my_notifications() where kind='participant_removed')::text, '1', 'removed rider is notified');
select throws_ok($q$select public.request_to_join('c9000000-0000-0000-0000-000000000001')$q$, '23514', null, 'removal is final');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select is((select count(*) from public.list_my_notifications())::text, '0', 'a rider sees only their own notifications');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select throws_ok($q$select public.transition_session('c9000000-0000-0000-0000-000000000001','in_progress')$q$, '23514', null, 'start blocked while one rider is absent');
select is((public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000005')))::text, 'verified', 'organizer verifies in person');
select is((select string_agg(p->>'verified', ',') from jsonb_array_elements(public.get_session_arrivals('c9000000-0000-0000-0000-000000000001')->'participants') p)::text, 'true,true', 'board lists only active riders');
select lives_ok($q$select public.transition_session('c9000000-0000-0000-0000-000000000001','in_progress')$q$, 'start allowed once everyone is verified');
select throws_ok($q$select public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000005'))$q$, '23514', null, 'check-in is closed after start');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000005', true);
select is((select count(*) from (select public.mark_notifications_read()) m)::text, '1', 'mark read runs');
select is((select count(*) from public.list_my_notifications() where read_at is null)::text, '0', 'own notifications marked read');
reset role;
select is((select count(*) from session_checkin_audit where session_id='c9000000-0000-0000-0000-000000000001' and action='arrived_manual' and actor_id='a9000000-0000-0000-0000-000000000001')::text, '1', 'manual verification is audited');
select throws_ok($q$update session_checkin_audit set actor_id = null$q$, '23514', null, 'audit cannot be rewritten, even by a privileged writer');
select throws_ok($q$update sessions set status='in_progress' where id='c9000000-0000-0000-0000-000000000003'$q$, '23514', null, 'privileged direct update also hits the start gate');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000004')$q$, 'open for a venue session with no meeting point');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000004', -6.2, 106.8, 10)$q$, '23514', null, 'no GPS without a meeting point (venue coordinates are not used)');
select is((public.get_my_check_in('c9000000-0000-0000-0000-000000000004')->>'has_meeting_point')::text, 'false', 'rider is told to ask the organizer');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select is((public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000004','a9000000-0000-0000-0000-000000000003')))::text, 'verified', 'manual verification works without a meeting point');
select lives_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000005')$q$, 'open late, after the scheduled start');
reset role;
select is((select deadline - now() from session_checkins where session_id='c9000000-0000-0000-0000-000000000005')::text, '00:05:00', 'late opening still gives 5 minutes');
update session_checkins set deadline = now() - interval '20 minutes' where session_id='c9000000-0000-0000-0000-000000000005';
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000005', 0)$q$, 'extend long after the deadline');
reset role;
select is((select deadline - now() from session_checkins where session_id='c9000000-0000-0000-0000-000000000005')::text, '00:05:00', 'a late extension still lands in the future');
update sessions set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id='c9000000-0000-0000-0000-000000000005';
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select throws_ok($q$select public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000005','a9000000-0000-0000-0000-000000000003'))$q$, '23514', null, 'no verification from ends_at');
select throws_ok($q$select public.extend_arrival_deadline('c9000000-0000-0000-0000-000000000005', 1)$q$, '23514', null, 'no extension from ends_at');
select throws_ok($q$select public.transition_session('c9000000-0000-0000-0000-000000000005','in_progress')$q$, '23514', null, 'no start from ends_at');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000003', true);
select throws_ok($q$select public.check_in_gps('c9000000-0000-0000-0000-000000000005', -6.2, 106.8, 10)$q$, '23514', null, 'no GPS check-in from ends_at');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.transition_session('c9000000-0000-0000-0000-000000000006','in_progress')$q$, 'a session with no participants may start');
reset role;
-- ---- removal of a verified rider before the deadline, removal outside check-in, and a passed deadline starting nothing
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.open_check_in('c9000000-0000-0000-0000-000000000007')$q$, 'open check-in on session 7');
select is((public.verify_arrival_manual(public.t_pid('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000003')))::text, 'verified', 'verify B');
select throws_ok($q$select public.remove_participant(public.t_pid('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000004'))$q$, '23514', null, 'absent C cannot be removed before the deadline');
select lives_ok($q$select public.remove_participant(public.t_pid('c9000000-0000-0000-0000-000000000007','a9000000-0000-0000-0000-000000000003'))$q$, 'a verified rider can be removed before the deadline (existing removal behaviour)');
reset role;
update public.session_checkins set deadline = now() - interval '1 hour' where session_id = 'c9000000-0000-0000-0000-000000000007';
select is((select status::text from public.sessions where id = 'c9000000-0000-0000-0000-000000000007'), 'open', 'a passed deadline starts nothing');
select is((select status::text from public.session_participants where session_id = 'c9000000-0000-0000-0000-000000000007' and user_id = 'a9000000-0000-0000-0000-000000000004'), 'active', 'a passed deadline removes nothing');
set local role authenticated; select set_config('request.jwt.claim.sub', 'a9000000-0000-0000-0000-000000000001', true);
select lives_ok($q$select public.remove_participant(public.t_pid('c9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000003'))$q$, 'removal outside check-in is unchanged');
reset role;
select is((select count(*) from public.session_notifications where session_id = 'c9000000-0000-0000-0000-000000000003' and kind = 'participant_removed' and recipient_id = 'a9000000-0000-0000-0000-000000000003')::int, 1, 'every removal notifies, even outside check-in');
select is((select count(*) from public.session_checkin_audit where session_id = 'c9000000-0000-0000-0000-000000000003')::int, 0, 'no check-in audit rows without a check-in');

select * from finish();
rollback;
