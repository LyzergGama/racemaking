begin;
select plan(19);
insert into auth.users (id, raw_user_meta_data) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"v_user"}'), ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"v_admin"}');
update public.profiles set role = 'admin' where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
insert into public.approved_venues (id, name, operator_name, operator_contact, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values ('00000001-0000-0000-0000-000000000000', 'V verified', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,track_day}', True, 'ev/1', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000002-0000-0000-0000-000000000000', 'V pending evidence', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', True, 'ev/2', 'pending', null, null),
 ('00000003-0000-0000-0000-000000000000', 'V pending evidence 2', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_day}', True, 'ev/3', 'pending', null, null),
 ('00000004-0000-0000-0000-000000000000', 'V pending no evidence', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{meet_up}', False, null, 'pending', null, null);
select ok((select relrowsecurity from pg_class where oid = 'public.approved_venues'::regclass), 'RLS enabled on approved_venues');
reset role; set local role anon;
select throws_ok($$select operator_contact from public.approved_venues$$, '42501', null, 'anon cannot read operator contact');
select throws_ok($$select authorization_evidence_path from public.approved_venues$$, '42501', null, 'anon cannot read evidence path');
select is((select count(*) from public.approved_venues where id in ('00000001-0000-0000-0000-000000000000','00000002-0000-0000-0000-000000000000','00000003-0000-0000-0000-000000000000','00000004-0000-0000-0000-000000000000')), 1::bigint, 'anon sees verified venues only');
select throws_ok($$select public.verify_venue('00000002-0000-0000-0000-000000000000')$$, '42501', null, 'anon cannot call verify_venue');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$insert into public.approved_venues (name, operator_name, location, province) values ('x','y','SRID=4326;POINT(106 -6)','z')$$, '42501', null, 'signed-in user cannot create a venue');
select throws_ok($$update public.approved_venues set verification_status = 'verified' where id = '00000002-0000-0000-0000-000000000000'$$, '42501', null, 'signed-in user cannot verify a venue by updating the table');
select throws_ok($$delete from public.approved_venues where id = '00000001-0000-0000-0000-000000000000'$$, '42501', null, 'signed-in user cannot delete a venue');
select throws_ok($$select public.verify_venue('00000002-0000-0000-0000-000000000000')$$, '42501', null, 'non-admin cannot call verify_venue');
select throws_ok($$select public.suspend_venue('00000001-0000-0000-0000-000000000000')$$, '42501', null, 'non-admin cannot call suspend_venue');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select lives_ok($$select public.verify_venue('00000002-0000-0000-0000-000000000000')$$, 'administrator verifies a venue with evidence');
reset role;
select ok((select verification_status = 'verified' and verified_by = 'dddddddd-dddd-dddd-dddd-dddddddddddd' and last_verified_at is not null from public.approved_venues where id = '00000002-0000-0000-0000-000000000000'), 'verification is attributed to the administrator');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-dddd-dddd-dddddddddddd', true);
select throws_ok($$select public.verify_venue('00000004-0000-0000-0000-000000000000')$$, '23514', null, 'cannot verify a venue without authorization evidence');
select throws_ok($$select public.verify_venue('99999999-9999-9999-9999-999999999999')$$, 'P0002', null, 'verifying an unknown venue fails');
select lives_ok($$select public.suspend_venue('00000001-0000-0000-0000-000000000000')$$, 'administrator suspends a venue');
reset role; set local role anon;
select is((select count(*) from public.approved_venues where id = '00000001-0000-0000-0000-000000000000'), 0::bigint, 'suspended venues disappear from public view');
reset role;
select throws_ok($$update public.approved_venues set verification_status = 'verified', verified_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', last_verified_at = now() where id = '00000003-0000-0000-0000-000000000000'$$, '23514', null, 'verifier must be an administrator profile');
select throws_ok($$update public.approved_venues set verification_status = 'verified', verified_by = null where id = '00000003-0000-0000-0000-000000000000'$$, '23514', null, 'verified venue needs a named verifier');
select throws_ok($$insert into public.approved_venues (name, operator_name, location, province, permitted_event_types, is_closed_course) values ('x','y','SRID=4326;POINT(106 -6)','z','{drag_event}', false)$$, '23514', null, 'competition categories require a closed course');
select * from finish();
rollback;
