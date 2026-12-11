-- Phase 5 / M6-D: get_session_venue_geometry exposes ONLY the public-safe boundary and track layout of one session.
-- Synthetic geometry near 0,0. Fixtures are built through the supported admin RPCs (as in session_track_validation.test.sql); no trigger is bypassed.
begin;
select plan(26);

insert into auth.users (id, raw_user_meta_data) values
 ('d6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"m6d_admin"}'), ('d6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"m6d_org"}'), ('d6cccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"m6d_other"}');
update public.profiles set role = 'admin' where id = 'd6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
 ('d6000001-0000-0000-0000-000000000000', 'D6 circuit', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,drag_event,track_day}', true, 'ev/secret-path', 'verified', now(), 'd6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('d6000002-0000-0000-0000-000000000000', 'D6 plain', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{meet_up}', false, 'ev/secret-path-2', 'verified', now(), 'd6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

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
select pg_temp.m6c_venue('d6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'main', 'd6000001-0000-0000-0000-000000000000');
select pg_temp.m6c_track('d6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'circuit', 'main');

-- sessions, created and published exactly as an organizer would
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('G compete', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'd6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('G compete draft', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'd6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('G ride venue', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'd6000001-0000-0000-0000-000000000000');
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('G ride plain', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'd6000002-0000-0000-0000-000000000000');
insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('G ride pin', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true);
select public.transition_session((select id from public.sessions where title = 'G compete'), 'published');
select public.transition_session((select id from public.sessions where title = 'G ride venue'), 'published');
select public.transition_session((select id from public.sessions where title = 'G ride plain'), 'published');
select public.transition_session((select id from public.sessions where title = 'G ride pin'), 'published');
reset role;
create temp table g_ids as select title, id from public.sessions;
grant select on g_ids to anon, authenticated;
select ok(has_function_privilege('anon', 'public.get_session_venue_geometry(uuid)', 'execute') and has_function_privilege('authenticated', 'public.get_session_venue_geometry(uuid)', 'execute'), 'anon and signed-in users can call the geometry projection');
select ok((select prosecdef and proconfig = array['search_path=""'] and provolatile = 's' from pg_proc where oid = 'public.get_session_venue_geometry(uuid)'::regprocedure), 'it is a stable definer function with an empty search_path');
select ok(not has_table_privilege('anon', 'public.venue_boundaries', 'select') and not has_table_privilege('anon', 'public.track_configurations', 'select') and has_table_privilege('authenticated', 'public.venue_boundaries', 'select') and (select relrowsecurity from pg_class where oid = 'public.venue_boundaries'::regclass) and (select relrowsecurity from pg_class where oid = 'public.track_configurations'::regclass), 'geometry tables retain admin-only RLS; authenticated grants do not bypass row policies');
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
select is(jsonb_typeof(public.get_session_venue_geometry((select id from g_ids where title = 'G compete'))), 'object', 'anon gets the geometry of a published competitive session');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_session_venue_geometry((select id from g_ids where title = 'G compete'))) k), array['boundary','track','venue'], 'only venue, boundary and track are returned');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) -> 'track') k), array['direction','discipline','finish_line','layout','layout_kind','length_m','name','start_finish_line'], 'the track object has exactly the public fields');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) -> 'venue') k), array['name','province'], 'the venue object has only name and province');
select ok(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) #>> '{boundary,type}' in ('Polygon', 'MultiPolygon'), 'the boundary is the approved polygon or multipolygon');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) #>> '{track,layout,type}', 'LineString', 'the layout is the approved line');
select ok((public.get_session_venue_geometry((select id from g_ids where title = 'G compete')))::text !~* '(secret|evidence|operator|verification|notes|created_by|organizer|meeting)', 'no evidence, operator, verification, audit or private-point text leaks');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) #>> '{venue,name}', 'D6 circuit', 'the venue name is the approved venue name');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete draft')), null, 'a draft session is invisible to anon');
select is(public.get_session_venue_geometry(gen_random_uuid()), null, 'an unknown session returns null, not an error');
select is(public.get_session_venue_geometry(null), null, 'a null id returns null');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride pin')), null, 'a RIDE session on a private map pin has no venue geometry');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride venue')) -> 'track', 'null'::jsonb, 'a RIDE session at a venue never carries a track layout');
select is(jsonb_typeof(public.get_session_venue_geometry((select id from g_ids where title = 'G ride venue')) -> 'boundary'), 'object', 'a RIDE session at a catalogue-linked venue shows its approved boundary');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride plain')) -> 'boundary', 'null'::jsonb, 'a venue with no catalogue link has no boundary to show, and nothing is invented');
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride plain')) #>> '{venue,name}', 'D6 plain', 'it still names the venue');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd6cccccc-cccc-cccc-cccc-cccccccccccc', true);
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete draft')), null, 'another signed-in user cannot see a draft session geometry');
select set_config('request.jwt.claim.sub', 'd6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is(jsonb_typeof(public.get_session_venue_geometry((select id from g_ids where title = 'G compete draft'))), 'object', 'the organizer sees the geometry of their own draft');
reset role;
select set_config('request.jwt.claim.sub', 'd6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_track_lifecycle((select id from m6c_ids where k = 't:circuit'), 'suspended', 'geometry check');
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')), null, 'a suspended track configuration removes the session from the public projection');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) -> 'track', 'null'::jsonb, 'the organizer no longer gets a track layout once the configuration is not eligible');
select is(jsonb_typeof(public.get_session_venue_geometry((select id from g_ids where title = 'G compete')) -> 'boundary'), 'object', 'the still-approved boundary stays visible to the organizer');
reset role;
select set_config('request.jwt.claim.sub', 'd6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_venue_lifecycle((select id from m6c_ids where k = 'v:main'), 'suspended', 'geometry check');
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride venue')), null, 'a suspended catalogue venue also hides a RIDE session venue geometry from the public');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is(public.get_session_venue_geometry((select id from g_ids where title = 'G ride venue')) -> 'boundary', 'null'::jsonb, 'and the organizer sees no boundary of a suspended venue');
reset role;

select * from finish();
rollback;
