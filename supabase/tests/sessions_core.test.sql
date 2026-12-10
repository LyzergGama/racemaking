begin;
select plan(67);
insert into auth.users (id, raw_user_meta_data) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"org_a"}'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"org_b"}'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"org_c"}'), ('dddddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"adm"}');
update public.profiles set role = 'admin' where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
insert into public.approved_venues (id, name, operator_name, operator_contact, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values ('00000001-0000-0000-0000-000000000000', 'S circuit', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,drag_event,track_day}', True, 'ev/1', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000002-0000-0000-0000-000000000000', 'S pending', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', True, 'ev/2', 'pending', null, null),
 ('00000003-0000-0000-0000-000000000000', 'S open lot', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{meet_up}', False, 'ev/3', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000004-0000-0000-0000-000000000000', 'S day only', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_day}', True, 'ev/4', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd'),
 ('00000005-0000-0000-0000-000000000000', 'S soon suspended', 'Operator', 'secret-contact', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', True, 'ev/5', 'verified', now(), 'dddddddd-dddd-dddd-dddd-dddddddddddd');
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
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core1', '00000001-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core4', '00000004-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core5', '00000005-0000-0000-0000-000000000000');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core1c', 'core1');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core1d', 'core1', true);
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core4c', 'core4');
select pg_temp.m6c_track('dddddddd-dddd-dddd-dddd-dddddddddddd', 'core5c', 'core5');
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('f0000001-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Fix draft','meet_up','draft', now()+interval '1 day', now()+interval '1 day 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true), ('f0000002-0000-0000-0000-000000000000','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Fix published','meet_up','published', now()+interval '1 day', now()+interval '1 day 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true);
select ok((select relrowsecurity from pg_class where oid = 'public.sessions'::regclass), 'RLS enabled on sessions');
select ok(public.session_transition_allowed('draft','published') and not public.session_transition_allowed('draft','open') and public.session_transition_allowed('open','full') and public.session_transition_allowed('full','open') and public.session_transition_allowed('in_progress','cancelled') and not public.session_transition_allowed('completed','cancelled') and not public.session_transition_allowed('cancelled','published'), 'transition matrix');
reset role; set local role anon;
select throws_ok($$select * from public.sessions$$, '42501', null, 'anon cannot read sessions');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('anon', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '42501', null, 'anon cannot create sessions');
select throws_ok($$select public.transition_session('f0000001-0000-0000-0000-000000000000', 'published')$$, '42501', null, 'anon cannot call transition_session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A meet', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'organizer creates a meet-up draft');
select is((select status::text from public.sessions where title = 'A meet'), 'draft', 'new sessions start as draft');
reset role;
select ok((select abs(extensions.st_x(public_location::extensions.geometry) - 106.825) < 1e-9 and abs(extensions.st_y(public_location::extensions.geometry) - -6.225) < 1e-9 from public.sessions where title = 'A meet'), 'public location is the grid-cell center');
select ok((select extensions.st_distance(public_location, meeting_point) between 1 and 4500 from public.sessions where title = 'A meet'), 'public location differs from the precise point by under 4.5 km');
set local role authenticated;
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A comm', 'community_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'community event at a non-venue place is created');
reset role;
select ok((select extensions.st_distance(public_location, meeting_point) between 1 and 4500 from public.sessions where title = 'A comm'), 'community events at non-venue places stay coarse');
set local role authenticated;
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, location_visibility) values ('A x1', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, 'exact')$$, '23514', null, 'meet-up cannot use exact visibility');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A x2', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', false)$$, '23514', null, 'residential confirmation is required without a venue');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, residential_confirmed) values ('A x3', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, true)$$, '23502', null, 'a session needs a location');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A x4', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, null, false)$$, '23514', null, 'track session without a venue is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('A x5', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000002-0000-0000-0000-000000000000')$$, '23514', null, 'pending venue is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('A x6', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000003-0000-0000-0000-000000000000')$$, '23514', null, 'verified venue that is not a closed course is rejected for competition');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('A x7', 'drag_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000004-0000-0000-0000-000000000000')$$, '23514', null, 'closed course that does not permit the category is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('A x8', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000002-0000-0000-0000-000000000000')$$, '23514', null, 'meet-up at an unverified venue is rejected');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('A track', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:core1c'))$$, 'track session at a verified closed course is created');
reset role;
select is((select extensions.st_distance(public_location, 'SRID=4326;POINT(106.9 -6.5)'::extensions.geography) from public.sessions where title = 'A track'), 0::double precision, 'venue sessions show the venue location');
set local role authenticated;
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('A drag', 'drag_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:core1d'))$$, 'drag event at a verified closed course is created');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('A day', 'track_day', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000004-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:core4c'))$$, 'track day at a venue that permits it is created');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y1', 'meet_up', now() - interval '1 hour', now() + interval '1 hour', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'session cannot start in the past');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y2', 'meet_up', now() + interval '2 days', now() + interval '1 day', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'end must be after start');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y3', 'meet_up', now() + interval '2 days', now() + interval '20 days', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'duration over 14 days rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y4', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 1, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'capacity 1 rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y5', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 501, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'capacity 501 rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, 'empty title rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A y6', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(-0.12 51.5)', true)$$, '23514', null, 'meeting point outside Indonesia rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, destination_label) values ('A y7', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, 'Bandung')$$, '23514', null, 'destination label only for convoy');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, status) values ('A z1', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, 'published')$$, '42501', null, 'client cannot set status on insert');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, public_location) values ('A z2', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, 'SRID=4326;POINT(106 -6)')$$, '42501', null, 'client cannot set public_location');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, organizer_id) values ('A z3', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')$$, '42501', null, 'client cannot set organizer_id');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('B own', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'another organizer creates a session');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is((select count(*) from public.sessions where organizer_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), 0::bigint, 'organizers cannot read other organizers'' sessions');
with u as (update public.sessions set title = 'Hijack' where id = 'f0000001-0000-0000-0000-000000000000' returning 1) select is((select count(*) from u), 0::bigint, 'cannot edit another organizer''s session');
with d as (delete from public.sessions where id = 'f0000001-0000-0000-0000-000000000000' returning 1) select is((select count(*) from d), 0::bigint, 'cannot delete another organizer''s session');
select throws_ok($$select public.transition_session('f0000001-0000-0000-0000-000000000000', 'published')$$, 'P0002', null, 'cannot transition another organizers session');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A flow', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'draft for the lifecycle test');
select is((select public.transition_session((select id from public.sessions where title = 'A flow'), 'published'))::text, 'published', 'draft to published');
select throws_ok($$update public.sessions set capacity = 30 where title = 'A flow'$$, '23514', null, 'capacity is frozen after draft');
select throws_ok($$update public.sessions set starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' where title = 'A flow'$$, '23514', null, 'dates are frozen after draft');
select lives_ok($$update public.sessions set title = 'A flow edited' where title = 'A flow'$$, 'wording can still change after publishing');
update public.sessions set title = 'A flow' where title = 'A flow edited';
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A flow'), 'draft')$$, '23514', null, 'published cannot return to draft');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A flow'), 'full')$$, '23514', null, 'full is system-only');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A flow'), 'expired')$$, '23514', null, 'expired is system-only');
select throws_ok($$update public.sessions set status = 'open' where title = 'A flow'$$, '42501', null, 'clients cannot update status directly');
select throws_ok($$update public.sessions set public_location = 'SRID=4326;POINT(106 -6)' where title = 'A flow'$$, '42501', null, 'clients cannot update public_location');
select throws_ok($$update public.sessions set category = 'convoy' where title = 'A flow'$$, '42501', null, 'clients cannot update category');
select is((select public.transition_session((select id from public.sessions where title = 'A flow'), 'open'))::text, 'open', 'published to open');
select is((select public.transition_session((select id from public.sessions where title = 'A flow'), 'cancelled'))::text, 'cancelled', 'open to cancelled');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A flow'), 'published')$$, '23514', null, 'cancelled is terminal');
select is((select public.transition_session((select id from public.sessions where title = 'A track'), 'published'))::text, 'published', 'competition session publishes at its approved venue');
reset role;
update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours' where title = 'A track';
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is((select public.transition_session((select id from public.sessions where title = 'A track'), 'in_progress'))::text, 'in_progress', 'published to in progress');
select is((select public.transition_session((select id from public.sessions where title = 'A track'), 'completed'))::text, 'completed', 'in progress to completed');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A track'), 'cancelled')$$, '23514', null, 'completed is terminal');
with d as (delete from public.sessions where title = 'A track' returning 1) select is((select count(*) from d), 0::bigint, 'only drafts can be deleted');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('A susp', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, '00000005-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:core5c'))$$, 'draft at a venue that is later suspended');
reset role;
update public.approved_venues set verification_status = 'suspended' where id = '00000005-0000-0000-0000-000000000000';
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A susp'), 'published')$$, '23514', null, 'cannot publish at a suspended venue');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('A late', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'draft for the late-publish check');
reset role;
update public.sessions set starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' where title = 'A late';
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'A late'), 'published')$$, '23514', null, 'cannot publish a session that already started');
select lives_ok($$delete from public.sessions where title = 'A late'$$, 'owner deletes a draft');
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-cccc-cccc-cccccccccccc', true);
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) select 'C fill ' || g, 'meet_up', now() + interval '3 days', now() + interval '3 days 2 hours', 10, 'SRID=4326;POINT(106.9 -6.3)', true from generate_series(1, 10) g$$, 'organizer reaches the 10 active-session limit');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('C eleventh', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, '23514', null, '11th active session rejected');
select is((select public.transition_session((select id from public.sessions where title = 'C fill 1'), 'cancelled'))::text, 'cancelled', 'cancelling frees an active slot');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('C again', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'a new session fits after cancelling one');
select * from finish();
rollback;
