begin;
select plan(61);

-- Public discovery withholds title; this test-only temp view maps fixture ids to titles for assertions.
create temp view n_title_of as select id, title from public.sessions;
grant select on n_title_of to anon, authenticated;

-- Fixtures (superuser).
-- Primary origin O_JKT = (-6.20, 106.82).
-- Precise point P_JKT = (106.81234, -6.20987) snaps to grid centre (106.825, -6.225) (~2.8 km from O_JKT).
-- Mid point P_MID = (106.95, -6.62) snaps to (106.975, -6.625) (~50.1 km from O_JKT).
-- Near-edge inside P_IN = (107.61, -6.48) snaps to (107.625, -6.475) (~94.2 km from O_JKT, <= 100 km).
-- Near-edge outside P_OUT = (107.76, -6.48) snaps to (107.775, -6.475) (~109.9 km from O_JKT, > 100 km).
-- Far point P_SBY = (112.75, -7.25) (~665 km from O_JKT).
-- Oracle test point P_ORACLE = (106.801, -6.201) snaps to (106.825, -6.225); we probe from an origin 99 km west of P_ORACLE
-- whose distance to (106.801, -6.201) is < 100 km while its distance to snapped (106.825, -6.225) is > 100 km.
insert into auth.users (id, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', '{"username":"n_org_a"}'),
  ('22222222-2222-2222-2222-222222222222', '{"username":"n_org_b"}'),
  ('33333333-3333-3333-3333-333333333333', '{"username":"n_rider"}'),
  ('44444444-4444-4444-4444-444444444444', '{"username":"n_adm"}');
update public.profiles set role = 'admin' where id = '44444444-4444-4444-4444-444444444444';

insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
  ('00000e01-0000-0000-0000-000000000000', 'N Sentul Circuit', 'Op', 'SRID=4326;POINT(106.857 -6.535)', 'Jawa Barat', '{track_session}', true, 'ev/n1', 'verified', now(), '44444444-4444-4444-4444-444444444444'),
  ('00000e02-0000-0000-0000-000000000000', 'N Suspended Circuit', 'Op', 'SRID=4326;POINT(106.86 -6.54)', 'Jawa Barat', '{track_session}', true, 'ev/n2', 'verified', now(), '44444444-4444-4444-4444-444444444444'),
  ('00000e03-0000-0000-0000-000000000000', 'N Plain Venue', 'Op', 'SRID=4326;POINT(106.88 -6.30)', 'DKI Jakarta', '{}', false, 'ev/n3', 'verified', now(), '44444444-4444-4444-4444-444444444444');

create temp table n_m6c_ids (k text primary key, id uuid not null);
grant select on n_m6c_ids to authenticated, anon;

create function pg_temp.n_m6c_venue(p_admin uuid, p_key text, p_av uuid) returns uuid language plpgsql as $f$
declare v uuid; b uuid; u text := 'https://example.org/n7/' || p_key;
begin
  perform set_config('request.jwt.claim.sub', p_admin::text, true);
  v := public.admin_create_venue(jsonb_build_object('name', 'N7 ' || p_key));
  perform public.admin_add_venue_link(v, 'verification_source', u, 'fixture');
  perform public.admin_set_venue_verification(v, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v, 'under_review');
  perform public.admin_set_venue_lifecycle(v, 'approved');
  b := public.admin_create_venue_boundary(v, '{"type":"Polygon","coordinates":[[[-0.01,-0.01],[0.01,-0.01],[0.01,0.01],[-0.01,0.01],[-0.01,-0.01]]]}'::jsonb);
  perform public.admin_add_boundary_link(b, 'verification_source', u || '/b', 'fixture');
  perform public.admin_set_boundary_verification(b, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(b, 'under_review');
  perform public.admin_set_boundary_lifecycle(b, 'approved');
  perform public.admin_link_approved_venue(p_av, v, 'fixture');
  insert into pg_temp.n_m6c_ids values ('v:' || p_key, v);
  perform set_config('request.jwt.claim.sub', '', true);
  return v;
end $f$;

create function pg_temp.n_m6c_track(p_admin uuid, p_key text, p_venue_key text) returns uuid language plpgsql as $f$
declare t uuid; v uuid := (select id from pg_temp.n_m6c_ids where k = 'v:' || p_venue_key); u text := 'https://example.org/n7/t/' || p_key;
begin
  perform set_config('request.jwt.claim.sub', p_admin::text, true);
  t := public.admin_create_track_configuration(v, '{"discipline":"road_racing","layout_kind":"closed_circuit","direction":"counterclockwise","layout":{"type":"LineString","coordinates":[[0,0],[0.005,0],[0.005,0.003],[0,0.003],[0,0]]},"start_finish_line":{"type":"LineString","coordinates":[[0.0025,-0.0002],[0.0025,0.0002]]}}'::jsonb || jsonb_build_object('name', 'N7 ' || p_key));
  perform public.admin_add_track_link(t, 'verification_source', u, 'fixture');
  perform public.admin_set_track_verification(t, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(t, 'under_review');
  perform public.admin_set_track_lifecycle(t, 'approved');
  insert into pg_temp.n_m6c_ids values ('t:' || p_key, t);
  perform set_config('request.jwt.claim.sub', '', true);
  return t;
end $f$;

select pg_temp.n_m6c_venue('44444444-4444-4444-4444-444444444444', 'v1', '00000e01-0000-0000-0000-000000000000');
select pg_temp.n_m6c_venue('44444444-4444-4444-4444-444444444444', 'v2', '00000e02-0000-0000-0000-000000000000');
select pg_temp.n_m6c_track('44444444-4444-4444-4444-444444444444', 't1', 'v1');
select pg_temp.n_m6c_track('44444444-4444-4444-4444-444444444444', 't2', 'v2');

-- Isolate from unrelated seeded sessions inside this rolled-back transaction.
update public.sessions set status = 'cancelled' where status in ('draft', 'published', 'open', 'full', 'in_progress');

-- Organizer A (10 active max; keep <= 10 active for A and B by distributing across helpers).
-- Non-visible statuses at Jakarta:
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
  ('e0000001-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N draft', 'meet_up', 'draft', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000002-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N in_progress', 'meet_up', 'in_progress', now() + interval '1 hour', now() + interval '5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000003-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N completed', 'meet_up', 'completed', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000004-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N cancelled', 'meet_up', 'cancelled', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000005-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N expired', 'meet_up', 'expired', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000006-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N ended_pub', 'meet_up', 'published', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true),
  ('e0000007-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N ended_exact', 'meet_up', 'open', now() + interval '2 days', now() + interval '2 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true);
update public.sessions set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' where id = 'e0000006-0000-0000-0000-000000000000';
update public.sessions set starts_at = now() - interval '2 hours', ends_at = now() where id = 'e0000007-0000-0000-0000-000000000000';

-- Visible Jakarta sessions (Organizer A: 5 more active, total 9 active):
insert into public.sessions (id, organizer_id, title, description, requirements, category, vehicle_kind, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed, area_label, destination_label) values
  ('e0000010-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N pub_car', 'Secret street 123', 'Bring helmet', 'convoy', 'car', 'published', now() + interval '3 days', now() + interval '3 days 4 hours', 12, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'Kemang Selatan', 'Puncak'),
  ('e0000011-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N open_any', null, null, 'meet_up', null, 'open', now() + interval '4 days', now() + interval '4 days 4 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null),
  ('e0000012-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N open_frozen', null, null, 'meet_up', 'motorcycle', 'open', now() + interval '1 hour', now() + interval '4 hours', 15, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null),
  ('e0000013-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N full_any', null, null, 'meet_up', null, 'full', now() + interval '2 days', now() + interval '2 days 3 hours', 10, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null),
  ('e0000014-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'N started_running', null, null, 'meet_up', null, 'open', now() + interval '2 days', now() + interval '2 days 5 hours', 20, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null);
update public.sessions set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = 'e0000014-0000-0000-0000-000000000000';

-- Open check-in on 'N open_frozen' using the real RPC as organizer A!
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
select public.open_check_in('e0000012-0000-0000-0000-000000000000', 150);
reset role;

-- Organizer B fixtures (venues, distance tiers, edge of 100 km, outside 100 km, suspended venue):
insert into public.sessions (id, organizer_id, title, category, vehicle_kind, status, starts_at, ends_at, capacity, venue_id, track_configuration_id, meeting_point, residential_confirmed) values
  ('e0000020-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N venue_ok', 'track_session', 'car', 'open', now() + interval '12 hours', now() + interval '16 hours', 30, '00000e01-0000-0000-0000-000000000000', (select id from n_m6c_ids where k = 't:t1'), 'SRID=4326;POINT(106.861 -6.539)', true),
  ('e0000021-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N venue_susp', 'track_session', 'car', 'open', now() + interval '12 hours', now() + interval '16 hours', 30, '00000e02-0000-0000-0000-000000000000', (select id from n_m6c_ids where k = 't:t2'), null, false),
  ('e0000022-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N venue_ride', 'meet_up', null, 'published', now() + interval '10 days', now() + interval '10 days 3 hours', 25, '00000e03-0000-0000-0000-000000000000', null, null, false);
insert into public.sessions (id, organizer_id, title, category, vehicle_kind, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed) values
  ('e0000023-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N mid_50km', 'meet_up', null, 'open', now() + interval '6 hours', now() + interval '9 hours', 20, 'SRID=4326;POINT(106.95 -6.62)', true),
  ('e0000024-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N edge_inside', 'meet_up', null, 'open', now() + interval '5 hours', now() + interval '8 hours', 20, 'SRID=4326;POINT(107.61 -6.48)', true),
  ('e0000025-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N edge_outside', 'meet_up', null, 'open', now() + interval '5 hours', now() + interval '8 hours', 20, 'SRID=4326;POINT(107.76 -6.48)', true),
  ('e0000026-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'N far_sby', 'meet_up', null, 'open', now() + interval '5 hours', now() + interval '8 hours', 20, 'SRID=4326;POINT(112.75 -7.25)', true);
update public.approved_venues set verification_status = 'suspended' where id = '00000e02-0000-0000-0000-000000000000';

-- 510 sessions in Yogyakarta to exercise the 500-row cap and truncation flag.
insert into auth.users (id, raw_user_meta_data)
  select ('e5000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, jsonb_build_object('username', 'ncap' || g)
  from generate_series(1, 51) g;
insert into public.sessions (organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
  select ('e5000000-0000-0000-0000-' || lpad((((g - 1) / 10) + 1)::text, 12, '0'))::uuid,
         'N cap ' || g, 'meet_up', 'open', now() + interval '2 days' + (g * interval '1 minute'), now() + interval '2 days 6 hours' + (g * interval '1 minute'),
         10, 'SRID=4326;POINT(110.37 -7.8)', true
  from generate_series(1, 510) g;

-- ==================================================================
-- 1. Security, signature, grants, coexistence, and GiST index checks
-- ==================================================================
select ok(
  (select prosecdef from pg_proc where oid = 'public.sessions_nearby(double precision,double precision,public.session_category,public.vehicle_kind,text,text)'::regprocedure)
  and (select array_to_string(proconfig, ',') from pg_proc where oid = 'public.sessions_nearby(double precision,double precision,public.session_category,public.vehicle_kind,text,text)'::regprocedure) ~ 'search_path=(""|'''')',
  'sessions_nearby is SECURITY DEFINER with empty search_path'
);
select ok(
  not has_function_privilege('public', 'public.sessions_nearby(double precision,double precision,public.session_category,public.vehicle_kind,text,text)', 'execute')
  and has_function_privilege('anon', 'public.sessions_nearby(double precision,double precision,public.session_category,public.vehicle_kind,text,text)', 'execute')
  and has_function_privilege('authenticated', 'public.sessions_nearby(double precision,double precision,public.session_category,public.vehicle_kind,text,text)', 'execute'),
  'sessions_nearby is revoked from public and granted to anon and authenticated only'
);
select is(
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'sessions_nearby'),
  1::bigint,
  'only one sessions_nearby overload exists (no client-controlled radius overload)'
);
select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('sessions', 'routes', 'session_checkins') and ('anon' = any (roles) or 'public' = any (roles))),
  0::bigint,
  'no public or anon RLS policy added to sessions, routes, or session_checkins'
);
select ok(
  has_function_privilege('anon', 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)', 'execute')
  and has_function_privilege('authenticated', 'public.sessions_in_bounds(double precision,double precision,double precision,double precision,integer,public.session_category,public.vehicle_kind,text)', 'execute'),
  'sessions_in_bounds remains operational for anon and authenticated (M7-6 not executed)'
);
select ok(
  exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'sessions' and indexname = 'sessions_public_location_gix' and indexdef ~* 'using gist'),
  'sessions_public_location_gix GiST index exists on public.sessions'
);
-- Verify PostgreSQL planner can use sessions_public_location_gix for ST_DWithin(public_location, origin, 100000).
create function pg_temp.explain_lines(p_sql text) returns table (line text) language plpgsql as $f$
begin
  return query execute 'explain (format text) ' || p_sql;
end $f$;
create function pg_temp.plan_uses_gix() returns boolean language plpgsql as $f$
declare
  v_plan text;
  v_origin extensions.geography := extensions.st_setsrid(extensions.st_makepoint(106.82, -6.20), 4326)::extensions.geography;
begin
  perform set_config('enable_seqscan', 'off', true);
  select string_agg(line, E'\n') into v_plan
    from pg_temp.explain_lines(format('select id from public.sessions where extensions.st_dwithin(public_location, %L::extensions.geography, 100000)', v_origin::text));
  perform set_config('enable_seqscan', 'on', true);
  return v_plan ~ 'sessions_public_location_gix';
end $f$;
select ok(pg_temp.plan_uses_gix(), 'ST_DWithin(public_location, origin, 100000) uses GiST index sessions_public_location_gix');

-- Verify fixture distance sanity before switching role
select ok(
  extensions.st_distance((select public_location from public.sessions where id = 'e0000024-0000-0000-0000-000000000000'), extensions.st_setsrid(extensions.st_makepoint(106.82, -6.20), 4326)::extensions.geography) <= 100000
  and extensions.st_distance((select public_location from public.sessions where id = 'e0000025-0000-0000-0000-000000000000'), extensions.st_setsrid(extensions.st_makepoint(106.82, -6.20), 4326)::extensions.geography) > 100000,
  'fixture sanity: N edge_inside is <= 100,000 m and N edge_outside is > 100,000 m from Jakarta origin'
);

-- ==================================================================
-- 2. Anon discovery: radius, visibility, projection, privacy, filters, sort, cap
-- ==================================================================
reset role; set local role anon;

select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f),
  array['N edge_inside','N full_any','N mid_50km','N open_any','N open_frozen','N pub_car','N started_running','N venue_ok','N venue_ride']::text[],
  'anon: returns only publicly visible, non-ended, venue-listable sessions within 100 km'
);

select is(
  (select count(*)
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
   where (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid)
         in ('N draft','N in_progress','N completed','N cancelled','N expired','N ended_pub','N ended_exact','N venue_susp','N edge_outside','N far_sby')),
  0::bigint,
  'anon: excludes non-public statuses, ended (including ends_at = now()), suspended venue, and sessions > 100 km'
);

select is(
  (public.sessions_nearby(-6.20, 106.82)->>'radius_m')::integer,
  100000,
  'response reports fixed radius_m = 100000'
);

select is(
  public.sessions_nearby(-6.20, 106.82)->>'sort',
  'distance',
  'default sort is distance'
);

select is(
  (public.sessions_nearby(-6.20, 106.82)->>'truncated')::boolean,
  false,
  'non-capped result reports truncated = false'
);

select ok(
  not exists (
    select 1 from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
    where (f->'properties'->>'distance_m')::integer > 100000 or (f->'properties'->>'distance_m')::integer < 0
  ),
  'every returned session has 0 <= distance_m <= 100000'
);

-- Projection allowlist checks
select is(
  (select array_agg(k order by k collate "C") from jsonb_object_keys(public.sessions_nearby(-6.20, 106.82)) k),
  array['features','radius_m','sort','truncated','type']::text[],
  'top-level keys match the exact allowlist'
);
select is(
  (select array_agg(k order by k collate "C") from (select distinct k from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f, jsonb_object_keys(f) k) q),
  array['geometry','properties','type']::text[],
  'feature keys match exact GeoJSON Feature keys'
);
select is(
  (select array_agg(k order by k collate "C") from (select distinct k from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f, jsonb_object_keys(f->'properties') k) q),
  array['accepts_requests','capacity','category','distance_m','ends_at','id','starts_at','status','vehicle_kind','venue_id','venue_name']::text[],
  'properties keys match the exact 11-key public allowlist'
);

-- Privacy & zero leakage checks
select ok(
  public.sessions_nearby(-6.20, 106.82)::text !~ '106\.812|-6\.209|106\.861|-6\.539|11111111-1111|22222222-2222|organizer|meeting|residential|description|requirements|location_visibility|Secret street|Bring helmet|Kemang Selatan|Puncak|N pub_car|N Suspended Circuit|active_count|seats_left|opened_at|opened_by|deadline|extensions_used|"title"|area_label|destination_label',
  'anon: no private coordinates, free-text fields, organizer ids, counts, or check-in metadata appear anywhere'
);
select ok(
  (select (f->'geometry'->'coordinates'->>0)::numeric = 106.857
      and (f->'geometry'->'coordinates'->>1)::numeric = -6.535
      and f->'properties'->>'venue_name' = 'N Sentul Circuit'
      and f->'properties'->>'venue_id' = '00000e01-0000-0000-0000-000000000000'
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
   where f->'properties'->>'id' = 'e0000020-0000-0000-0000-000000000000'),
  'venue session exposes venue point and name, never its meeting point'
);
select is(
  (select (f->'properties'->>'distance_m')::integer
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
   where f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000'),
  round(extensions.st_distance(
    extensions.st_setsrid(extensions.st_makepoint(106.825, -6.225), 4326)::extensions.geography,
    extensions.st_setsrid(extensions.st_makepoint(106.82, -6.20), 4326)::extensions.geography
  ))::integer,
  'distance_m is computed strictly against public_location (grid centre), not meeting_point'
);

-- Meeting-point distance oracle prevention test:
-- For e0000010, meeting_point = (106.81234, -6.20987), public_location = (106.825, -6.225).
-- Choose probe origin directly west at (-6.20987, 105.915):
-- distance to meeting_point (106.81234, -6.20987) is ~99.27 km (< 100 km),
-- distance to public_location (106.825, -6.225) is ~100.69 km (> 100 km).
-- Because sessions_nearby filters ONLY by public_location, e0000010 MUST NOT appear!
select ok(
  extensions.st_distance(extensions.st_setsrid(extensions.st_makepoint(106.81234, -6.20987), 4326)::extensions.geography, extensions.st_setsrid(extensions.st_makepoint(105.915, -6.20987), 4326)::extensions.geography) < 100000
  and extensions.st_distance(extensions.st_setsrid(extensions.st_makepoint(106.825, -6.225), 4326)::extensions.geography, extensions.st_setsrid(extensions.st_makepoint(105.915, -6.20987), 4326)::extensions.geography) > 100000,
  'oracle test setup: probe is < 100 km from meeting_point and > 100 km from public_location'
);
select is(
  (select count(*)
   from jsonb_array_elements(public.sessions_nearby(-6.20987, 105.915)->'features') f
   where f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000'),
  0::bigint,
  'meeting_point inside 100 km with public_location outside 100 km is NOT returned (no meeting_point distance oracle)'
);

-- Joinability & frozen check-in state checks
select is(
  (select (f->'properties'->>'accepts_requests')::boolean from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f where f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000'),
  false,
  'published session has accepts_requests = false'
);
select is(
  (select (f->'properties'->>'accepts_requests')::boolean from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f where f->'properties'->>'id' = 'e0000011-0000-0000-0000-000000000000'),
  true,
  'open session without check-in has accepts_requests = true'
);
select is(
  (select (f->'properties'->>'accepts_requests')::boolean from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f where f->'properties'->>'id' = 'e0000013-0000-0000-0000-000000000000'),
  false,
  'full session has accepts_requests = false'
);
select ok(
  (select f->'properties'->>'status' = 'open' and (f->'properties'->>'accepts_requests')::boolean = false
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
   where f->'properties'->>'id' = 'e0000012-0000-0000-0000-000000000000'),
  'open session with check-in opened remains visible with status = open and accepts_requests = false (frozen)'
);

-- Direct table access still blocked for anon
select throws_ok($$select * from public.sessions$$, '42501', null, 'anon cannot read sessions directly');
select throws_ok($$select * from public.session_checkins$$, '42501', null, 'anon cannot read session_checkins directly');

-- Category filter
select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_category => 'convoy')->'features') f),
  array['N pub_car']::text[],
  'category filter: convoy'
);
select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_category => 'track_session')->'features') f),
  array['N venue_ok']::text[],
  'category filter: track_session excludes suspended venue'
);

-- Vehicle filter (NULL-safe + null-means-any parity with sessions_in_bounds)
select ok(
  (select bool_or(f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000')
      and bool_or(f->'properties'->>'id' = 'e0000011-0000-0000-0000-000000000000')
      and bool_or(f->'properties'->>'id' = 'e0000012-0000-0000-0000-000000000000')
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_vehicle_kind => null)->'features') f),
  'vehicle filter NULL: returns car, motorcycle, AND null (any-vehicle) sessions'
);
select ok(
  (select bool_or(f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000')
      and bool_or(f->'properties'->>'id' = 'e0000011-0000-0000-0000-000000000000')
      and not bool_or(f->'properties'->>'id' = 'e0000012-0000-0000-0000-000000000000')
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_vehicle_kind => 'car')->'features') f),
  'vehicle filter car: matches car and any-vehicle (null), excludes motorcycle'
);
select ok(
  (select bool_or(f->'properties'->>'id' = 'e0000012-0000-0000-0000-000000000000')
      and bool_or(f->'properties'->>'id' = 'e0000011-0000-0000-0000-000000000000')
      and not bool_or(f->'properties'->>'id' = 'e0000010-0000-0000-0000-000000000000')
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_vehicle_kind => 'motorcycle')->'features') f),
  'vehicle filter motorcycle: matches motorcycle and any-vehicle (null), excludes car'
);

-- Time window filter
select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_within => '24h')->'features') f),
  array['N edge_inside','N mid_50km','N open_frozen','N venue_ok']::text[],
  'time window 24h: excludes already-started session and >24h sessions'
);
select is(
  (select count(*)
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_within => '7d')->'features') f
   where f->'properties'->>'id' = 'e0000022-0000-0000-0000-000000000000'),
  0::bigint,
  'time window 7d: excludes session starting in 10 days'
);
select is(
  (select count(*)
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_within => '30d')->'features') f
   where f->'properties'->>'id' = 'e0000022-0000-0000-0000-000000000000'),
  1::bigint,
  'time window 30d: includes session starting in 10 days'
);

-- Sorting verification
select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_sort => 'distance')->'features') f),
  array['N started_running','N open_frozen','N full_any','N pub_car','N open_any','N venue_ride','N venue_ok','N mid_50km','N edge_inside']::text[],
  'sort=distance: orders nearest first, tie-breaking by starts_at then id'
);
select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82, p_sort => 'starts_at')->'features') f),
  array['N started_running','N open_frozen','N edge_inside','N mid_50km','N venue_ok','N full_any','N pub_car','N open_any','N venue_ride']::text[],
  'sort=starts_at: orders earliest starts_at first, tie-breaking by distance then id'
);
select is(
  public.sessions_nearby(-6.20, 106.82, p_sort => null)->>'sort',
  'distance',
  'sort=NULL defaults cleanly to distance'
);
select is(
  public.sessions_nearby(-6.20, 106.82, p_sort => 'starts_at')->>'sort',
  'starts_at',
  'sort=starts_at echoes sort mode'
);

-- Outside Indonesia origin (London): valid coordinates, returns empty cleanly
select ok(
  jsonb_array_length(public.sessions_nearby(51.5, -0.1)->'features') = 0
  and (public.sessions_nearby(51.5, -0.1)->>'truncated')::boolean = false
  and (public.sessions_nearby(51.5, -0.1)->>'radius_m')::integer = 100000,
  'valid coordinates outside Indonesia return empty FeatureCollection without error'
);

-- 500-row cap and truncation flag (Yogyakarta cluster of 510 sessions)
select is(
  jsonb_array_length(public.sessions_nearby(-7.8, 110.37)->'features'),
  500,
  'result is capped at 500 features'
);
select is(
  (public.sessions_nearby(-7.8, 110.37)->>'truncated')::boolean,
  true,
  'capped result reports truncated = true'
);

-- Input validation errors (22023)
select throws_ok($$select public.sessions_nearby(null, 106.82)$$, '22023', 'coordinates are required', 'NULL lat rejected');
select throws_ok($$select public.sessions_nearby(-6.20, null)$$, '22023', 'coordinates are required', 'NULL lng rejected');
select throws_ok($$select public.sessions_nearby('NaN'::double precision, 106.82)$$, '22023', 'coordinates out of range', 'NaN lat rejected');
select throws_ok($$select public.sessions_nearby(-6.20, 'NaN'::double precision)$$, '22023', 'coordinates out of range', 'NaN lng rejected');
select throws_ok($$select public.sessions_nearby('Infinity'::double precision, 106.82)$$, '22023', 'coordinates out of range', '+Infinity lat rejected');
select throws_ok($$select public.sessions_nearby(-6.20, '-Infinity'::double precision)$$, '22023', 'coordinates out of range', '-Infinity lng rejected');
select throws_ok($$select public.sessions_nearby(90.01, 106.82)$$, '22023', 'coordinates out of range', 'lat > 90 rejected');
select throws_ok($$select public.sessions_nearby(-90.01, 106.82)$$, '22023', 'coordinates out of range', 'lat < -90 rejected');
select throws_ok($$select public.sessions_nearby(-6.20, 180.01)$$, '22023', 'coordinates out of range', 'lng > 180 rejected');
select throws_ok($$select public.sessions_nearby(-6.20, -180.01)$$, '22023', 'coordinates out of range', 'lng < -180 rejected');
select throws_ok($$select public.sessions_nearby(-6.20, 106.82, p_within => '48h')$$, '22023', 'unknown time window', 'invalid time window rejected');
select throws_ok($$select public.sessions_nearby(-6.20, 106.82, p_sort => 'popularity')$$, '22023', 'unknown sort order', 'invalid sort order rejected');
select throws_ok($$select public.sessions_nearby(-6.20, 106.82, p_sort => '')$$, '22023', 'unknown sort order', 'empty string sort order rejected');

-- ==================================================================
-- 3. Authenticated unrelated rider: same public results + frozen DB enforcement
-- ==================================================================
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);

select is(
  (select array_agg((select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid) order by (select t.title from n_title_of t where t.id = (f->'properties'->>'id')::uuid))
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f),
  array['N edge_inside','N full_any','N mid_50km','N open_any','N open_frozen','N pub_car','N started_running','N venue_ok','N venue_ride']::text[],
  'authenticated non-organizer sees identical public list to anon'
);
select throws_ok(
  $$select public.request_to_join('e0000012-0000-0000-0000-000000000000')$$,
  '23514',
  'check-in has opened; the participant list is closed',
  'PostgreSQL remains authoritative: request_to_join still refuses the frozen session'
);
select is((select count(*) from public.sessions), 0::bigint, 'authenticated non-organizer still cannot read sessions directly');

-- ==================================================================
-- 4. Organizer: own drafts remain hidden in discovery while direct owner access holds
-- ==================================================================
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

select is(
  (select count(*)
   from jsonb_array_elements(public.sessions_nearby(-6.20, 106.82)->'features') f
   where f->'properties'->>'id' = 'e0000001-0000-0000-0000-000000000000'),
  0::bigint,
  'organizer does not see their own draft in sessions_nearby'
);
select is(
  (select count(*) from public.sessions where id = 'e0000001-0000-0000-0000-000000000000'),
  1::bigint,
  'organizer still reads their own draft directly via existing owner RLS'
);

select * from finish();
rollback;
