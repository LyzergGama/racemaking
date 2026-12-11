-- Phase 5 / M6-C: competitive sessions need an approved venue AND an approved, matching track configuration.
-- All coordinates are SYNTHETIC fixtures near 0,0 (geometry) and 106.9,-6.5 (the legacy approved_venues point). No real venue is used or shipped.
-- Fixtures are built through the supported admin RPCs (see m6c_venue / m6c_track). The only privileged setup is m6c_force, used for the three
-- historical or drift states the RPCs cannot produce; each use is commented where it appears. Every ASSERTION runs through the real triggers and RPCs.

begin;
select plan(63);

insert into auth.users (id, raw_user_meta_data) values
 ('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"m6c_admin"}'),
 ('c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"m6c_org"}');
update public.profiles set role = 'admin' where id = 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- Pre-existing data baseline: nothing is linked or backfilled by the migration.
create temp table m6c_baseline on commit drop as select
  (select count(*)::int from public.approved_venues) as av_count,
  (select count(*)::int from public.approved_venues where catalogue_venue_id is not null) as linked_count,
  (select count(*)::int from public.venues) as venue_count;
grant select on m6c_baseline to authenticated;
-- Pre-existing authorizations (e.g. Sentul Kecil) are legitimate data. Snapshot every row, with a content hash, BEFORE any fixture exists.
create temp table m6c_pre_av on commit drop as select id, catalogue_venue_id, md5(a::text) as h from public.approved_venues a;

insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
 ('c6000001-0000-0000-0000-000000000000', 'C6 circuit', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,drag_event,track_day}', true, 'ev/1', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000002-0000-0000-0000-000000000000', 'C6 other', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,drag_event,track_day}', true, 'ev/2', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000003-0000-0000-0000-000000000000', 'C6 unlinked', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/3', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000004-0000-0000-0000-000000000000', 'C6 suspended catalogue', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/4', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000005-0000-0000-0000-000000000000', 'C6 boundary suspended', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/5', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000006-0000-0000-0000-000000000000', 'C6 link target', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/6', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
 ('c6000007-0000-0000-0000-000000000000', 'C6 link target two', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/7', 'verified', now(), 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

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
-- NARROW, DOCUMENTED PRIVILEGED SETUP. Used only where the fixture must be a state that production's own guards make unreachable through
-- the supported RPCs (a historical row, or drift that approval-time checks prevent), because the assertion under test is the session-time /
-- discovery-time RE-CHECK of exactly that state. It disables ONE named trigger on ONE table for ONE statement inside this rolled-back test
-- transaction and re-enables it at once. It never touches the validation under test (sessions_upd, session_assert_track, track_session_problem).
create function pg_temp.m6c_force(p_table regclass, p_trigger text, p_sql text) returns void language plpgsql as $f$
begin
  execute format('alter table %s disable trigger %I', p_table, p_trigger);
  begin
    execute p_sql;
  exception when others then
    -- the failed statement rolls its own subtransaction back (including the DISABLE), so the trigger is already enabled; re-raise
    raise;
  end;
  execute format('alter table %s enable trigger %I', p_table, p_trigger);
  -- reliability check: the trigger must be back to ENABLED ('O') or the fixture fails loudly
  if (select tgenabled from pg_trigger where tgrelid = p_table and tgname = p_trigger) <> 'O' then
    raise exception 'm6c_force: trigger % on % was not re-enabled', p_trigger, p_table;
  end if;
end $f$;

-- Linked, approved venues: main, other, susp venue (suspended below), susp boundary (boundary drift below). Unlinked catalogue venues for the link tests.
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'main', 'c6000001-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'other', 'c6000002-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'susp venue', 'c6000004-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'susp boundary', 'c6000005-0000-0000-0000-000000000000');
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'link a', null, false);
select pg_temp.m6c_venue('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'archived', null, false, true);
-- Tracks on the main venue: circuit, drag, draft, suspended, archived, unverified (under review), outside (see below).
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'circuit', 'main');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'drag', 'main', true);
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'draft', 'main', false, 'draft');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'suspended', 'main', false, 'suspended');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'archived', 'main', false, 'archived');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'unverified', 'main', false, 'review');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'outside', 'main');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'other', 'other');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'suspvenue', 'susp venue');
select pg_temp.m6c_track('c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'suspboundary', 'susp boundary');
-- Supported path: an administrator suspends a venue after approval (venues have no cascade guard).
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_venue_lifecycle((select id from m6c_ids where k = 'v:susp venue'), 'suspended', 'fixture: venue suspended after approval');
select set_config('request.jwt.claim.sub', '', true);
-- PRIVILEGED SETUP 1 of 3 (venue_boundaries_guard): a boundary suspended while one of its tracks is still approved. M6-B forbids that on purpose
-- (a boundary cannot leave approval while an approved track depends on it), so the RPCs cannot reach it. The session-time re-check is what is tested.
select pg_temp.m6c_force('public.venue_boundaries', 'venue_boundaries_guard', $q$update public.venue_boundaries set lifecycle_status = 'suspended' where venue_id = (select id from m6c_ids where k = 'v:susp boundary')$q$);
-- PRIVILEGED SETUP 2 of 3 (track_configurations_guard): an approved track whose layout drifted outside the approved boundary. Geometry is frozen once
-- approved and approval checks containment, so this is unreachable via the RPCs; the assertion is that session creation re-validates actual geometry.
select pg_temp.m6c_force('public.track_configurations', 'track_configurations_guard', $q$update public.track_configurations set layout = extensions.st_geomfromtext('LINESTRING(0.02 0,0.025 0,0.025 0.003,0.02 0.003,0.02 0)', 4326), start_finish_line = extensions.st_geomfromtext('LINESTRING(0.0225 -0.0002,0.0225 0.0002)', 4326) where id = (select id from m6c_ids where k = 't:outside')$q$);

-- ---------------------------------------------------------------- bridge: schema and privileges
-- Was: linked_count = 0 (assumes an empty database). Now: every link that already existed must be a REVIEWED authorization, judged on the row itself and the
-- authorization rules, never on audit events: an unreviewed or guessed link fails. The requirement is taken from the executable M6-C spec in
-- session_venue_authorization.test.sql (what admin_create_session_venue guarantees): verified, closed course, verified_by = an ADMINISTRATOR, a verification timestamp,
-- non-blank evidence and operator name, competitive categories only. (The RPC function body itself has not been inspected; see HANDOVER 3.1.) Catalogue approval is a
-- creation-time gate and may legitimately lapse later (suspension), so it is deliberately not re-asserted on existing rows here.
select is((select count(*)::int from m6c_pre_av p join public.approved_venues a on a.id = p.id left join public.venues v on v.id = a.catalogue_venue_id
  where p.catalogue_venue_id is not null
    and not (v.id is not null and v.lifecycle_status <> 'archived' and a.verification_status = 'verified' and a.is_closed_course and a.last_verified_at is not null
             and exists (select 1 from public.profiles pr where pr.id = a.verified_by and pr.role = 'admin')
             and nullif(btrim(a.authorization_evidence_path), '') is not null and nullif(btrim(a.operator_name), '') is not null
             and cardinality(a.permitted_event_types) > 0
             and not exists (select 1 from unnest(a.permitted_event_types) t where public.session_group(t) <> 'compete'))), 0, 'every pre-existing catalogue link is a reviewed authorization: verified by an administrator, closed course, evidence and operator recorded, competitive categories only');
select ok(not has_column_privilege('authenticated', 'public.approved_venues', 'catalogue_venue_id', 'select') and not has_column_privilege('anon', 'public.approved_venues', 'catalogue_venue_id', 'select'), 'the bridge column is not readable by clients');
select ok(not has_function_privilege('authenticated', 'public.track_session_problem(uuid,uuid,public.session_category)', 'execute') and not has_function_privilege('anon', 'public.track_session_problem(uuid,uuid,public.session_category)', 'execute'), 'the eligibility function is not callable by clients');
select ok(not has_function_privilege('anon', 'public.session_assert_track(uuid,uuid,public.session_category)', 'execute') and not has_function_privilege('anon', 'public.list_session_track_options(public.session_category)', 'execute'), 'anon cannot call the session track functions');
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.oid in ('public.track_session_problem(uuid,uuid,public.session_category)'::regprocedure, 'public.session_assert_track(uuid,uuid,public.session_category)'::regprocedure, 'public.list_session_track_options(public.session_category)'::regprocedure, 'public.admin_link_approved_venue(uuid,uuid,text)'::regprocedure)), 'the session track functions are definer with an empty search_path');
select ok(exists (select 1 from pg_constraint where conname = 'sessions_track_only_compete' and conrelid = 'public.sessions'::regclass) and exists (select 1 from pg_constraint where conname = 'sessions_track_needs_venue' and conrelid = 'public.sessions'::regclass), 'table constraints tie a track to a venue and to COMPETE categories');
select ok(not exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'session_category' and e.enumlabel = 'touring'), 'no touring category exists');
select ok(public.session_group('track_session') = 'compete' and public.session_group('drag_event') = 'compete' and public.session_group('track_day') = 'compete' and public.session_group('meet_up') = 'ride' and public.session_group('convoy') = 'ride' and public.session_group('community_event') = 'ride', 'COMPETE and RIDE groups are unchanged');

-- ---------------------------------------------------------------- bridge: admin link RPC
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.admin_link_approved_venue('c6000006-0000-0000-0000-000000000000', gen_random_uuid())$$, '42501', null, 'a non-admin cannot link a venue');
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.admin_link_approved_venue('c6000006-0000-0000-0000-000000000000', (select id from public.venues where slug = 'm6c-link-a'))$$, 'an administrator can link an approved venue to a catalogue venue');
select throws_ok($$select public.admin_link_approved_venue('c6000007-0000-0000-0000-000000000000', (select id from public.venues where slug = 'm6c-link-a'))$$, '23505', null, 'one catalogue venue cannot back two approved venues');
select throws_ok($$select public.admin_link_approved_venue('c6000006-0000-0000-0000-000000000000', (select id from public.venues where slug = 'm6c-main'))$$, '23514', null, 'an existing link is permanent');
select throws_ok($$select public.admin_link_approved_venue('c6000007-0000-0000-0000-000000000000', gen_random_uuid())$$, 'P0002', null, 'an unknown catalogue venue is rejected');
reset role;
select is((select count(*)::int from public.venue_audit where venue_id = (select id from public.venues where slug = 'm6c-link-a') and changes ? 'approved_venue_link'), 1, 'the link is recorded in the append-only venue history');
select throws_ok($$update public.approved_venues set catalogue_venue_id = null where id = 'c6000006-0000-0000-0000-000000000000'$$, '23514', null, 'even the service role cannot unlink or relink');
select throws_ok($$update public.approved_venues set catalogue_venue_id = (select id from public.venues where slug = 'm6c-archived') where id = 'c6000007-0000-0000-0000-000000000000'$$, '23514', null, 'an archived catalogue venue cannot be linked');

-- ---------------------------------------------------------------- eligible options for the form
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select array_agg(o_track_id order by o_track_id) from public.list_session_track_options('track_session') where o_track_id in (select id from m6c_ids)), (select array_agg(id order by id) from m6c_ids where k in ('t:circuit', 't:other')), 'track_session options are exactly the approved, valid, non-drag tracks');
select is((select array_agg(o_track_id order by o_track_id) from public.list_session_track_options('drag_event') where o_track_id in (select id from m6c_ids)), (select array_agg(id order by id) from m6c_ids where k in ('t:drag')), 'drag_event options are only drag-racing tracks');
select is((select count(*)::int from public.list_session_track_options('meet_up')) + (select count(*)::int from public.list_session_track_options('convoy')) + (select count(*)::int from public.list_session_track_options('community_event')), 0, 'RIDE categories have no track options');
select ok((select bool_and(o_venue_name is not null and o_province is not null) from public.list_session_track_options('track_day')), 'options carry only venue name and province');

-- ---------------------------------------------------------------- creation: accepted
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('T circuit', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'))$$, 'track session on an approved circuit configuration is created');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('T drag', 'drag_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:drag'))$$, 'drag event on an approved drag configuration is created');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('T day', 'track_day', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'))$$, 'track day on an approved circuit configuration is created');
reset role;
select is((select count(*)::int from public.sessions where title in ('T circuit', 'T drag', 'T day') and track_configuration_id is not null), 3, 'the track configuration is stored on the session');
select ok((select bool_and(extensions.st_distance(public_location, 'SRID=4326;POINT(106.9 -6.5)'::extensions.geography) = 0) from public.sessions where title in ('T circuit', 'T drag', 'T day')), 'public location is still the coarse M1 venue point; track geometry is never exposed');
select ok((select extensions.st_distance(a.location, extensions.st_centroid(b.boundary)::extensions.geography) > 1000000 from public.approved_venues a join public.venues v on v.id = a.catalogue_venue_id join public.venue_boundaries b on b.venue_id = v.id where a.id = 'c6000001-0000-0000-0000-000000000000'), 'fixture sanity: the reference point is thousands of km from the boundary, so authorization cannot be radius based');

-- ---------------------------------------------------------------- creation: rejected
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id) values ('X none', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000')$$, '23514', null, 'a competitive session without a track configuration is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X draft', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:draft'))$$, '23514', null, 'a draft track configuration is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X susp', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:suspended'))$$, '23514', null, 'a suspended track configuration is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X arch', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:archived'))$$, '23514', null, 'an archived track configuration is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X unver', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:unverified'))$$, '23514', null, 'an unverified track configuration is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X out', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:outside'))$$, '23514', null, 'a layout outside the approved boundary is rejected on actual geometry');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X other', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:other'))$$, '23514', null, 'a track configuration of a different venue is rejected (mismatch)');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X unlinked', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000003-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'))$$, '23514', null, 'an approved venue that is not linked to the catalogue cannot host competition');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X sv', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000004-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:suspvenue'))$$, '23514', null, 'a suspended catalogue venue blocks competition even with an approved track');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X sb', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000005-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:suspboundary'))$$, '23514', null, 'a suspended boundary blocks competition even with an approved track');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X dd', 'drag_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'))$$, '23514', null, 'a drag event cannot use a circuit configuration (discipline mismatch)');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X ts', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:drag'))$$, '23514', null, 'a track session cannot use a drag configuration (discipline mismatch)');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('X ride', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', (select id from m6c_ids where k = 't:circuit'))$$, '23514', null, 'a RIDE session cannot carry a track configuration');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, track_configuration_id) values ('X pin', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, (select id from m6c_ids where k = 't:circuit'))$$, '23514', null, 'a track configuration without a venue is rejected');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed, track_configuration_id) values ('X route', 'convoy', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true, (select id from m6c_ids where k = 't:circuit'))$$, '23514', null, 'a convoy cannot carry a track configuration');
reset role;
select throws_ok($$insert into public.sessions (organizer_id, title, category, starts_at, ends_at, capacity, venue_id) values ('c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'X svc', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000')$$, '23514', null, 'the rule also binds the service role and other privileged writers');

-- ---------------------------------------------------------------- lifecycle re-checks and immutability
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$update public.sessions set track_configuration_id = (select id from m6c_ids where k = 't:drag') where title = 'T circuit'$$, '42501', null, 'clients cannot re-point a session to another track configuration');
select is((select public.transition_session((select id from public.sessions where title = 'T circuit'), 'published'))::text, 'published', 'an eligible competitive draft can be published');
reset role;
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_track_lifecycle((select id from m6c_ids where k = 't:circuit'), 'suspended', 'suspended after publication');
select set_config('request.jwt.claim.sub', '', true);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'T circuit'), 'open')$$, '23514', null, 'a session cannot open after its track configuration is suspended');
select throws_ok($$select public.transition_session((select id from public.sessions where title = 'T day'), 'published')$$, '23514', null, 'a draft cannot be published after its track configuration is suspended');
select lives_ok($$select public.transition_session((select id from public.sessions where title = 'T circuit'), 'cancelled')$$, 'cancelling stays possible when the track configuration is suspended');
select is((select count(*)::int from public.sessions where title = 'T drag'), 1, 'a session on an unaffected configuration is untouched');
reset role;

-- ---------------------------------------------------------------- legacy compete sessions (no track configuration) stay readable and cancellable, but cannot progress
-- PRIVILEGED SETUP 3 of 3 (sessions_ins): a competitive session created BEFORE M6-C, so it has no track configuration. Production can no longer create
-- one (that is asserted above), but such rows exist; only the INSERT guard is bypassed to represent history. Updates and transitions below run live.
select pg_temp.m6c_force('public.sessions', 'sessions_ins', $q$insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, public_location) values ('c6e00001-0000-0000-0000-000000000000', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Legacy compete', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', 'SRID=4326;POINT(106.9 -6.5)')$q$);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.transition_session('c6e00001-0000-0000-0000-000000000000', 'open')$$, '23514', null, 'a legacy competitive session without a track configuration cannot open');
select lives_ok($$select public.transition_session('c6e00001-0000-0000-0000-000000000000', 'cancelled')$$, 'a legacy competitive session can still be cancelled');
reset role;

-- ---------------------------------------------------------------- public discovery follows eligibility
set local role authenticated;
select set_config('request.jwt.claim.sub', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select public.transition_session((select id from public.sessions where title = 'T drag'), 'published'))::text, 'published', 'discovery fixture: eligible drag event is published');
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values ('D ride', 'meet_up', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'SRID=4326;POINT(106.8456 -6.2088)', true)$$, 'discovery fixture: a RIDE session');
select is((select public.transition_session((select id from public.sessions where title = 'D ride'), 'published'))::text, 'published', 'discovery fixture: the RIDE session is published');
reset role;
-- Same historical state as above (see PRIVILEGED SETUP 3): a published pre-M6-C competitive session without a track configuration.
select pg_temp.m6c_force('public.sessions', 'sessions_ins', $q$insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, venue_id, public_location) values ('c6e00002-0000-0000-0000-000000000000', 'c6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Legacy listed', 'track_session', 'published', now() + interval '2 days', now() + interval '2 days 3 hours', 20, 'c6000001-0000-0000-0000-000000000000', 'SRID=4326;POINT(106.9 -6.5)')$q$);
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'T drag')), 1, 'an eligible published competitive session is in public discovery');
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = 'c6e00002-0000-0000-0000-000000000000'), 0, 'a legacy competitive session without a track configuration is not in public discovery');
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'D ride')), 1, 'a RIDE session is in public discovery');
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_track_lifecycle((select id from m6c_ids where k = 't:drag'), 'suspended', 'discovery check');
select set_config('request.jwt.claim.sub', '', true);
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'T drag')), 0, 'a suspended track configuration removes its session from public discovery');
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_track_lifecycle((select id from m6c_ids where k = 't:drag'), 'under_review');
select public.admin_set_track_lifecycle((select id from m6c_ids where k = 't:drag'), 'approved'); -- supported re-approval after review
select set_config('request.jwt.claim.sub', '', true);
-- Boundary drift again (same reason as PRIVILEGED SETUP 1): the main venue still has approved tracks, so only the guard bypass can suspend its boundary.
select pg_temp.m6c_force('public.venue_boundaries', 'venue_boundaries_guard', $q$update public.venue_boundaries set lifecycle_status = 'suspended' where venue_id = (select id from m6c_ids where k = 'v:main')$q$);
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'T drag')), 0, 'a suspended venue boundary removes its session from public discovery');
select pg_temp.m6c_force('public.venue_boundaries', 'venue_boundaries_guard', $q$update public.venue_boundaries set lifecycle_status = 'approved' where venue_id = (select id from m6c_ids where k = 'v:main')$q$);
select set_config('request.jwt.claim.sub', 'c6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select public.admin_set_venue_lifecycle((select id from m6c_ids where k = 'v:main'), 'suspended', 'discovery check'); -- supported
select set_config('request.jwt.claim.sub', '', true);
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'T drag')), 0, 'a suspended catalogue venue removes its session from public discovery');
select is((select count(*)::int from jsonb_array_elements(public.sessions_in_bounds(106.0, -7.0, 107.5, -5.5, 12)->'features') f where (f->'properties'->>'id')::uuid = (select id from public.sessions where title = 'D ride')), 1, 'RIDE discovery is unaffected by venue and track suspensions');
select ok(not has_function_privilege('anon', 'public.session_venue_listable(uuid,public.session_category,uuid)', 'execute') and not has_function_privilege('authenticated', 'public.session_venue_listable(uuid,public.session_category,uuid)', 'execute'), 'the three-argument listability helper is not callable by clients');

-- ---------------------------------------------------------------- existing data preserved
-- Was: unlinked_count >= baseline total (wrong as soon as one pre-existing row is linked). Now: every pre-existing row exists and is byte-identical, link included.
select is((select count(*)::int from m6c_pre_av p join public.approved_venues a on a.id = p.id and md5(a::text) = p.h), (select count(*)::int from m6c_pre_av), 'every pre-existing approved venue (including any existing catalogue link) is preserved unchanged');
select is((select count(*)::int from public.venues where slug not like 'm6c-%'), (select venue_count from m6c_baseline), 'no catalogue venue was deleted or added by the migration');

select * from finish();
rollback;
