begin;
select plan(31);
insert into auth.users (id, raw_user_meta_data) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"h_a"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"h_b"}'), ('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', '{"username":"h_adm1"}'), ('d3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3', '{"username":"h_adm3"}');
update public.profiles set role = 'admin' where id in ('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1','d3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3');
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values ('00000001-0000-0000-0000-000000000000','H open lot','Op','SRID=4326;POINT(106.9 -6.5)','Jawa Barat','{meet_up,community_event}',False,'ev/1','verified',now(),'d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1'),
 ('00000002-0000-0000-0000-000000000000','H circuit','Op','SRID=4326;POINT(106.9 -6.5)','Jawa Barat','{track_session,track_day}',True,'ev/2','verified',now(),'d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1'),
 ('00000003-0000-0000-0000-000000000000','H circuit two','Op','SRID=4326;POINT(106.9 -6.5)','Jawa Barat','{track_session}',True,'ev/3','verified',now(),'d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1'),
 ('00000004-0000-0000-0000-000000000000','H circuit three','Op','SRID=4326;POINT(106.9 -6.5)','Jawa Barat','{track_session}',True,'ev/4','verified',now(),'d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1'),
 ('00000005-0000-0000-0000-000000000000','H admin3 venue','Op','SRID=4326;POINT(106.9 -6.5)','Jawa Barat','{meet_up}',False,'ev/5','verified',now(),'d3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3');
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
select pg_temp.m6c_venue('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard2', '00000002-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard3', '00000003-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard4', '00000004-0000-0000-0000-000000000000');
select pg_temp.m6c_track('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard2c', 'hard2');
select pg_temp.m6c_track('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard3c', 'hard3');
select pg_temp.m6c_track('d1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', 'hard4c', 'hard4');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, location_visibility) values ('H x1', 'community_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'exact')$$, '23514', null, 'H1: exact public location at arbitrary coordinates is rejected (community event)');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, location_visibility) values ('H x2', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'exact')$$, '23514', null, 'H1: exact visibility without a venue is rejected (meet-up)');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('H coarse', 'community_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true)$$, 'H1: community event at arbitrary coordinates is created, but coarse');
reset role;
select ok((select abs(extensions.st_x(public_location::extensions.geometry) - 106.825) < 1e-9 and abs(extensions.st_y(public_location::extensions.geometry) - -6.225) < 1e-9 from public.sessions where title = 'H coarse'), 'H1: its public location is the grid-cell center');
set local role authenticated;
select throws_ok($$update public.sessions set location_visibility = 'exact' where title = 'H coarse'$$, '42501', null, 'H1: clients cannot flip an existing session to exact');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, location_visibility) values ('H comm venue', 'community_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000001-0000-0000-0000-000000000000', 'exact')$$, 'H1: exact visibility is allowed at an approved venue');
reset role;
select is((select extensions.st_distance(public_location, 'SRID=4326;POINT(106.9 -6.5)'::extensions.geography) from public.sessions where title = 'H comm venue'), 0::double precision, 'H1: venue session shows the venue location');
select is((select count(*) from public.sessions where organizer_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and venue_id is null and extensions.st_distance(public_location, meeting_point) = 0), 0::bigint, 'H1: no non-venue session exposes its precise point');
set local role authenticated;
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, venue_id) values ('H x3', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, '00000001-0000-0000-0000-000000000000')$$, '23514', null, 'M1: venue cannot front for a far-away precise point');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, venue_id) values ('H x4', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', false, '00000001-0000-0000-0000-000000000000')$$, '23514', null, 'M1: original exploit (venue + far point + no confirmation) is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, venue_id) values ('H x5', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.905 -6.505)', false, '00000001-0000-0000-0000-000000000000')$$, '23514', null, 'M1: a precise point needs the residential confirmation even with a venue');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, venue_id) values ('H near', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.905 -6.505)', true, '00000001-0000-0000-0000-000000000000')$$, 'M1: a confirmed precise point at the venue is accepted');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('H novp', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000001-0000-0000-0000-000000000000')$$, 'M1: venue session without a precise point still needs no confirmation');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('H x6', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', false)$$, '23514', null, 'M1: non-venue precise point still needs confirmation');
reset role;
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, meeting_point, residential_confirmed, track_configuration_id) values ('f0000001-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','M2 compete susp','track_session','published', now() + interval '1 hour', now() + interval '1 hour' + interval '4 hours', 20, '00000002-0000-0000-0000-000000000000', null, false, (select id from m6c_ids where k = 't:hard2c')),
 ('f0000002-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','M2 ride susp','meet_up','published', now() + interval '1 hour', now() + interval '1 hour' + interval '4 hours', 20, '00000001-0000-0000-0000-000000000000', null, false, null),
 ('f0000003-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','M2 compete perm','track_session','published', now() + interval '1 hour', now() + interval '1 hour' + interval '4 hours', 20, '00000003-0000-0000-0000-000000000000', null, false, (select id from m6c_ids where k = 't:hard3c')),
 ('f0000004-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','M2 running','track_session','in_progress', now() + interval '1 hour', now() + interval '1 hour' + interval '4 hours', 20, '00000004-0000-0000-0000-000000000000', null, false, (select id from m6c_ids where k = 't:hard4c')),
 ('f0000005-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','L1 far','meet_up','published', now() + interval '9 days', now() + interval '9 days' + interval '4 hours', 20, null, 'SRID=4326;POINT(106.9 -6.3)', true, null),
 ('f0000006-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','L1 soon','meet_up','published', now() + interval '1 hour', now() + interval '1 hour' + interval '4 hours', 20, null, 'SRID=4326;POINT(106.9 -6.3)', true, null),
 ('f0000007-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','L1 three hours','meet_up','published', now() + interval '3 hours', now() + interval '3 hours' + interval '4 hours', 20, null, 'SRID=4326;POINT(106.9 -6.3)', true, null),
 ('f0000008-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','L1 ninety min','meet_up','published', now() + interval '90 minutes', now() + interval '90 minutes' + interval '4 hours', 20, null, 'SRID=4326;POINT(106.9 -6.3)', true, null);
update public.approved_venues set verification_status = 'suspended' where id in ('00000002-0000-0000-0000-000000000000','00000001-0000-0000-0000-000000000000','00000004-0000-0000-0000-000000000000');
update public.approved_venues set permitted_event_types = '{track_day}' where id = '00000003-0000-0000-0000-000000000000';
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'M2 compete susp'), 'in_progress')$$, '23514', null, 'M2: COMPETE session cannot start at a suspended venue');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'M2 compete susp'), 'open')$$, '23514', null, 'M2: COMPETE session cannot open at a suspended venue');
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'M2 compete susp'), 'cancelled')$$, 'M2: cancelling stays possible when the venue is suspended');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'M2 ride susp'), 'open')$$, '23514', null, 'M2: ride session cannot open at a suspended venue');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1', true);
select lives_ok($$select public.verify_venue('00000001-0000-0000-0000-000000000000')$$, 'M2: administrator re-verifies the venue');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'M2 ride susp'), 'open')$$, 'M2: session can open again once the venue is re-verified');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'M2 compete perm'), 'in_progress')$$, '23514', null, 'M2: COMPETE session cannot start once the venue stops permitting its category');
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'M2 running'), 'completed')$$, 'M2: completing stays possible when the venue is suspended');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'L1 far'), 'in_progress')$$, '23514', null, 'L1: a session 9 days away cannot be started');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'L1 three hours'), 'in_progress')$$, '23514', null, 'L1: a session 3 hours away cannot be started yet');
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'L1 ninety min'), 'in_progress')$$, 'L1: a session 90 minutes away can be started');
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'L1 soon'), 'in_progress')$$, 'L1: a session 1 hour away can be started');
reset role;
update public.profiles set role = 'user' where id = 'd3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3';
select lives_ok($$update public.approved_venues set name = 'H renamed' where id = '00000005-0000-0000-0000-000000000000'$$, 'M3: venue verified by a demoted admin can still be edited');
select throws_ok($$update public.approved_venues set verified_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' where id = '00000005-0000-0000-0000-000000000000'$$, '23514', null, 'M3: changing the verifier to a non-admin is still rejected');
update public.approved_venues set verification_status = 'pending' where id = '00000005-0000-0000-0000-000000000000';
select throws_ok($$update public.approved_venues set verification_status = 'verified' where id = '00000005-0000-0000-0000-000000000000'$$, '23514', null, 'M3: re-verifying with a demoted admin as verifier is rejected');
select throws_ok($$delete from auth.users where id = 'd3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3'$$, '23503', null, 'M3: an admin who verified venues cannot be deleted silently');
update public.approved_venues set verified_by = 'd1d1d1d1-d1d1-d1d1-d1d1-d1d1d1d1d1d1' where verified_by = 'd3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3';
select lives_ok($$delete from auth.users where id = 'd3d3d3d3-d3d3-d3d3-d3d3-d3d3d3d3d3d3'$$, 'M3: after reassigning the verifier the account can be deleted');
select * from finish();
rollback;
