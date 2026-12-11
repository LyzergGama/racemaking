-- Phase 5 / M6-C repair: administrator workflow that creates the M1 session authorization (approved_venues) for an approved catalogue venue.
-- Regression for: "Sentul Kecil is approved in the catalogue but never appears in the COMPETE form, because approved_venues was empty".
-- All coordinates are SYNTHETIC fixtures (a 3 km box near 106.9, -6.5, inside the discovery envelope). No real venue is used or shipped.
-- Fixtures use only the supported admin RPCs (catalogue, boundary, track), in the order an administrator would. No trigger is bypassed.

begin;
select plan(76);

insert into auth.users (id, raw_user_meta_data) values
 ('5a000001-0000-0000-0000-000000000001', '{"username":"sv_admin"}'),
 ('5a000002-0000-0000-0000-000000000002', '{"username":"sv_org"}'),
 ('5a000003-0000-0000-0000-000000000003', '{"username":"sv_plain"}');
update public.profiles set role = 'admin' where id = '5a000001-0000-0000-0000-000000000001';

-- A pre-existing M1 venue that the workflow must never touch.
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by)
values ('5a0000ff-0000-0000-0000-0000000000ff', 'SV pre-existing', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/pre', 'verified', now(), '5a000001-0000-0000-0000-000000000001');
create temp table sv_pre on commit drop as select md5(a::text) as h from public.approved_venues a where id = '5a0000ff-0000-0000-0000-0000000000ff';
-- Legitimate pre-existing authorizations (e.g. Sentul Kecil) must survive untouched. Snapshot them BEFORE any fixture exists and assert deltas, never absolutes.
create temp table sv_pre_av on commit drop as select id, catalogue_venue_id, md5(a::text) as h from public.approved_venues a;
create temp table sv_pre_cnt on commit drop as select count(*)::int as linked from public.approved_venues where catalogue_venue_id is not null;
create temp table sv_pre_opts (c text, v uuid, t uuid);
grant select on sv_pre_av, sv_pre_cnt to authenticated; grant select, insert on sv_pre_opts to authenticated;

create temp table sv_ids (k text primary key, id uuid not null);
grant select, insert on sv_ids to authenticated; grant select on sv_ids to anon;

-- p_state: 'approved' (default) | 'draft' | 'review' (under review, verified) | 'archived'. p_boundary: 'approved' | 'draft' | 'none'.
create function pg_temp.sv_venue(p_key text, p_state text default 'approved', p_boundary text default 'approved') returns uuid language plpgsql as $f$
declare v uuid; b uuid; u text := 'https://example.org/sv/' || replace(p_key, ' ', '-');
begin
  perform set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
  v := public.admin_create_venue(jsonb_build_object('name', 'SV ' || p_key, 'province', 'Jawa Barat'));
  if p_state = 'archived' then
    perform public.admin_set_venue_lifecycle(v, 'archived', 'fixture: archived');
  elsif p_state <> 'draft' then
    perform public.admin_add_venue_link(v, 'verification_source', u, 'src');
    perform public.admin_set_venue_verification(v, 'verified', 'fixture');
    perform public.admin_set_venue_lifecycle(v, 'under_review');
    if p_state = 'approved' then
      perform public.admin_set_venue_lifecycle(v, 'approved');
      if p_boundary <> 'none' then
        b := public.admin_create_venue_boundary(v, '{"type":"Polygon","coordinates":[[[106.89,-6.51],[106.92,-6.51],[106.92,-6.49],[106.89,-6.49],[106.89,-6.51]]]}'::jsonb);
        if p_boundary = 'approved' then
          perform public.admin_add_boundary_link(b, 'verification_source', u || '/b', 'src');
          perform public.admin_set_boundary_verification(b, 'verified', 'fixture');
          perform public.admin_set_boundary_lifecycle(b, 'under_review');
          perform public.admin_set_boundary_lifecycle(b, 'approved');
        end if;
      end if;
    end if;
  end if;
  insert into pg_temp.sv_ids values ('v:' || p_key, v);
  perform set_config('request.jwt.claim.sub', '', true);
  return v;
end $f$;

-- p_kind: 'circuit' (road racing, closed circuit) | 'drag' (drag racing, point to point). p_final: approved | draft | archived | suspended | review (under review, verified) .
create function pg_temp.sv_track(p_key text, p_venue_key text, p_kind text default 'circuit', p_final text default 'approved') returns uuid language plpgsql as $f$
declare t uuid; v uuid := (select id from pg_temp.sv_ids where k = 'v:' || p_venue_key); u text := 'https://example.org/sv/t/' || replace(p_key, ' ', '-'); d jsonb;
begin
  perform set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
  d := case when p_kind = 'drag'
    then '{"discipline":"drag_racing","layout_kind":"point_to_point","direction":"forward","layout":{"type":"LineString","coordinates":[[106.9,-6.495],[106.904,-6.495],[106.904,-6.4947],[106.908,-6.4947]]},"start_finish_line":{"type":"LineString","coordinates":[[106.901,-6.4952],[106.901,-6.4948]]},"finish_line":{"type":"LineString","coordinates":[[106.907,-6.4949],[106.907,-6.4945]]}}'::jsonb
    else '{"discipline":"karting","layout_kind":"closed_circuit","direction":"counterclockwise","layout":{"type":"LineString","coordinates":[[106.9,-6.5],[106.905,-6.5],[106.905,-6.497],[106.9,-6.497],[106.9,-6.5]]},"start_finish_line":{"type":"LineString","coordinates":[[106.9025,-6.5002],[106.9025,-6.4998]]}}'::jsonb end;
  t := public.admin_create_track_configuration(v, d || jsonb_build_object('name', 'SV ' || p_key));
  if p_final = 'archived' then
    perform public.admin_set_track_lifecycle(t, 'archived', 'fixture: archived track');
  elsif p_final <> 'draft' then
    perform public.admin_add_track_link(t, 'verification_source', u, 'src');
    perform public.admin_set_track_verification(t, 'verified', 'fixture');
    perform public.admin_set_track_lifecycle(t, 'under_review');
    if p_final in ('approved', 'suspended') then perform public.admin_set_track_lifecycle(t, 'approved'); end if;
    if p_final = 'suspended' then perform public.admin_set_track_lifecycle(t, 'suspended', 'fixture: suspended'); end if;
  end if;
  insert into pg_temp.sv_ids values ('t:' || p_key, t);
  perform set_config('request.jwt.claim.sub', '', true);
  return t;
end $f$;

-- Sentul-Kecil-like: approved venue + approved boundary + approved road-type track, plus an ARCHIVED and a DRAFT sibling that must never be promoted.
select pg_temp.sv_venue('main');
select pg_temp.sv_track('main circuit', 'main');
select pg_temp.sv_track('main archived', 'main', 'circuit', 'archived');
select pg_temp.sv_track('main draft', 'main', 'circuit', 'draft');
-- Refusal fixtures.
select pg_temp.sv_venue('road only');
select pg_temp.sv_track('road only circuit', 'road only');
select pg_temp.sv_venue('drag only');
select pg_temp.sv_track('drag only strip', 'drag only', 'drag');
select pg_temp.sv_venue('no live track');
select pg_temp.sv_track('nlt archived', 'no live track', 'circuit', 'archived');
select pg_temp.sv_track('nlt draft', 'no live track', 'circuit', 'draft');
select pg_temp.sv_track('nlt suspended', 'no live track', 'circuit', 'suspended');
select pg_temp.sv_track('nlt review', 'no live track', 'circuit', 'review');
select pg_temp.sv_venue('draft venue', 'draft');
select pg_temp.sv_venue('review venue', 'review');
select pg_temp.sv_venue('archived venue', 'archived');
select pg_temp.sv_venue('no boundary', 'approved', 'none');
select pg_temp.sv_venue('draft boundary', 'approved', 'draft');
select pg_temp.sv_track('draft boundary circuit', 'draft boundary', 'circuit', 'draft');
-- Second authorizable venue (explicit coordinates, drag + road).
select pg_temp.sv_venue('both');
select pg_temp.sv_track('both circuit', 'both');
select pg_temp.sv_track('both drag', 'both', 'drag');

-- Catalogue fingerprint: the workflow must leave every catalogue row byte-identical.
create temp table sv_cat on commit drop as
  select 'v:' || v.slug as k, md5(v::text) as h from public.venues v where v.slug like 'sv-%'
  union all select 'b:' || v.slug, md5(b::text) from public.venue_boundaries b join public.venues v on v.id = b.venue_id where v.slug like 'sv-%'
  union all select 't:' || t.slug, md5(t::text) from public.track_configurations t where t.slug like 'sv-%';

-- ---------------------------------------------------------------- starting state reproduces the reported defect
select is((select count(*)::int from public.approved_venues where catalogue_venue_id is not null), (select linked from sv_pre_cnt), 'repro: no fixture catalogue venue is linked yet (only pre-existing links exist)');
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000002-0000-0000-0000-000000000002', true);
-- Record what the pre-existing authorized venues already offer (no fixture exists yet, so this is exactly the pre-existing set).
insert into sv_pre_opts select 'track_session', o_approved_venue_id, o_track_id from public.list_session_track_options('track_session');
insert into sv_pre_opts select 'track_day', o_approved_venue_id, o_track_id from public.list_session_track_options('track_day');
insert into sv_pre_opts select 'drag_event', o_approved_venue_id, o_track_id from public.list_session_track_options('drag_event');
select is((select count(*)::int from public.list_session_track_options('track_session') where o_track_id in (select id from sv_ids)), 0, 'repro: an approved, bounded, tracked catalogue venue offers NO COMPETE option until it is authorized');
reset role;

-- ---------------------------------------------------------------- privileges and structure
select ok(not has_function_privilege('anon', 'public.admin_create_session_venue(uuid,text,text,public.session_category[],text,text,double precision,double precision,text)', 'execute')
      and not has_function_privilege('anon', 'public.admin_get_session_authorization(uuid)', 'execute'), 'anon cannot call either function');
select ok((select bool_and(p.prosecdef and p.proconfig = array['search_path=""']) from pg_proc p where p.oid in (
  'public.admin_create_session_venue(uuid,text,text,public.session_category[],text,text,double precision,double precision,text)'::regprocedure,
  'public.admin_get_session_authorization(uuid)'::regprocedure)), 'both functions are SECURITY DEFINER with an empty search_path');
select ok(not has_table_privilege('authenticated', 'public.approved_venues', 'insert') and not has_table_privilege('authenticated', 'public.approved_venues', 'update')
      and not has_table_privilege('authenticated', 'public.approved_venues', 'delete') and not has_table_privilege('anon', 'public.approved_venues', 'insert'), 'clients still have no write grant on approved_venues');
select ok(not has_column_privilege('authenticated', 'public.approved_venues', 'catalogue_venue_id', 'select') and not has_column_privilege('authenticated', 'public.approved_venues', 'authorization_evidence_path', 'select'), 'the link and the evidence path stay unreadable by clients');

-- ---------------------------------------------------------------- authorization of the caller
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000003-0000-0000-0000-000000000003', true);
select throws_ok($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '42501', null, 'a non-admin cannot create a session authorization');
select throws_ok($$select public.admin_get_session_authorization((select id from sv_ids where k = 'v:main'))$$, '42501', null, 'a non-admin cannot read the authorization panel data');
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '42501', null, 'a signed-out caller is refused');
reset role;
set local role anon;
select throws_ok($$select public.admin_create_session_venue(gen_random_uuid(), 'Op', 'ev', array['track_session']::public.session_category[])$$, '42501', null, 'anon is refused at the privilege level');
reset role;
select is((select count(*)::int from public.approved_venues where catalogue_venue_id is not null), (select linked from sv_pre_cnt), 'refused callers created nothing');

-- ---------------------------------------------------------------- refusals (each runs as the administrator)
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
select throws_ok($$select public.admin_create_session_venue(gen_random_uuid(), 'Op', 'ev', array['track_session']::public.session_category[])$$, 'P0002', null, 'an unknown catalogue venue is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:draft venue'), 'Op', 'ev', array['track_session']::public.session_category[], 'Jawa Barat')$$, '%approved and verified%', 'a draft catalogue venue cannot be authorized');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:review venue'), 'Op', 'ev', array['track_session']::public.session_category[], 'Jawa Barat')$$, '%approved and verified%', 'a venue still under review cannot be authorized');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:archived venue'), 'Op', 'ev', array['track_session']::public.session_category[], 'Jawa Barat')$$, '%approved and verified%', 'an archived catalogue venue cannot be authorized');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:no boundary'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '%boundary must be approved%', 'a venue without a boundary cannot be authorized');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:draft boundary'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '%boundary must be approved%', 'a venue whose boundary is only a draft cannot be authorized');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:no live track'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '%fits the category track_session%', 'archived, draft, suspended and unverified tracks never satisfy compatibility');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:road only'), 'Op', 'ev', array['drag_event']::public.session_category[])$$, '%fits the category drag_event%', 'a road-type track does not satisfy drag_event');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:drag only'), 'Op', 'ev', array['track_session']::public.session_category[])$$, '%fits the category track_session%', 'a drag-racing track does not satisfy track_session');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:drag only'), 'Op', 'ev', array['track_day']::public.session_category[])$$, '%fits the category track_day%', 'a drag-racing track does not satisfy track_day');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session', 'drag_event']::public.session_category[])$$, '%fits the category drag_event%', 'one incompatible permitted category refuses the whole request');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['meet_up']::public.session_category[])$$, '%only competitive categories%', 'RIDE categories cannot be authorized for a venue here');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session', 'convoy']::public.session_category[])$$, '%only competitive categories%', 'a RIDE category mixed into the list is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array[]::public.session_category[])$$, '%at least one permitted%', 'an empty category list is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', null)$$, '%at least one permitted%', 'a null category list is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', '   ', array['track_session']::public.session_category[])$$, '%evidence is required%', 'blank evidence is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), '', 'ev', array['track_session']::public.session_category[])$$, '%operator name is required%', 'a missing operator name is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session']::public.session_category[], null, null, -6.5, null)$$, '%together%', 'half a coordinate pair is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session']::public.session_category[], null, null, 0, 0)$$, '%inside the approved venue boundary%', 'a location outside the boundary is refused');
select throws_ilike($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Op', 'ev', array['track_session']::public.session_category[], null, null, 95, 106.9)$$, '%out of range%', 'out-of-range coordinates are refused');
reset role;
select is((select count(*)::int from public.approved_venues where catalogue_venue_id is not null), (select linked from sv_pre_cnt), 'every refusal rolled back: nothing was created');

-- ---------------------------------------------------------------- the repair: Sentul-Kecil-like creation
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
select lives_ok($$insert into sv_ids select 'av:main', public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'SV Operator', 'evidence://sv/main', array['track_session', 'track_day', 'track_day']::public.session_category[], null, 'ops@example.org', null, null, 'repair')$$, 'an administrator creates the session authorization for an approved catalogue venue');
reset role;
select is((select count(*)::int from public.approved_venues where catalogue_venue_id = (select id from sv_ids where k = 'v:main')), 1, 'exactly one approved_venues row is linked to the catalogue venue');
select is((select name from public.approved_venues where id = (select id from sv_ids where k = 'av:main')), 'SV main', 'the session venue carries the catalogue venue name');
select is((select province from public.approved_venues where id = (select id from sv_ids where k = 'av:main')), 'Jawa Barat', 'the province defaults from the catalogue venue');
select is((select permitted_event_types from public.approved_venues where id = (select id from sv_ids where k = 'av:main')), array['track_session', 'track_day']::public.session_category[], 'permitted categories are stored de-duplicated and only the requested ones');
select ok((select is_closed_course and verification_status = 'verified' and verified_by = '5a000001-0000-0000-0000-000000000001' and last_verified_at is not null and authorization_evidence_path = 'evidence://sv/main' from public.approved_venues where id = (select id from sv_ids where k = 'av:main')), 'closed course, verified by the calling administrator, with evidence and a timestamp');
select ok((select extensions.st_covers(b.boundary, a.location::extensions.geometry) from public.approved_venues a join public.venue_boundaries b on b.venue_id = a.catalogue_venue_id where a.id = (select id from sv_ids where k = 'av:main')), 'the default venue location lies inside the approved boundary');
select is((select count(*)::int from public.venue_audit where venue_id = (select id from sv_ids where k = 'v:main') and changes ? 'session_authorization'), 1, 'the creation is recorded in the append-only venue history');
select ok(not exists (select 1 from public.venue_audit where changes::text like '%evidence://%'), 'the evidence reference is not copied into the audit history');
select is((select count(*)::int from sv_cat c where c.h <> coalesce((select md5(v::text) from public.venues v where 'v:' || v.slug = c.k), (select md5(b::text) from public.venue_boundaries b join public.venues v on v.id = b.venue_id where 'b:' || v.slug = c.k), (select md5(t::text) from public.track_configurations t where 't:' || t.slug = c.k), 'gone')), 0, 'no catalogue venue, boundary or track configuration was changed, promoted, downgraded or recreated');
select is((select lifecycle_status::text from public.track_configurations where slug = 'sv-main-archived'), 'archived', 'the archived track configuration is still archived');
select is((select lifecycle_status::text from public.track_configurations where slug = 'sv-main-draft'), 'draft', 'the draft track configuration is still a draft');
select is((select md5(a::text) from public.approved_venues a where id = '5a0000ff-0000-0000-0000-0000000000ff'), (select h from sv_pre), 'a pre-existing approved venue is untouched');
-- NEW: every pre-existing approved venue (e.g. Sentul Kecil, with its link and permitted types) is byte-identical after the workflow ran.
select is((select count(*)::int from sv_pre_av p join public.approved_venues a on a.id = p.id and md5(a::text) = p.h), (select count(*)::int from sv_pre_av), 'every pre-existing approved venue, including any existing catalogue link, is unchanged by the workflow');
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
select throws_ok($$select public.admin_create_session_venue((select id from sv_ids where k = 'v:main'), 'Other Op', 'ev2', array['track_session']::public.session_category[])$$, '23505', null, 'a second authorization for the same catalogue venue is refused');
select throws_ok($$select public.admin_link_approved_venue((select id from sv_ids where k = 'av:main'), (select id from sv_ids where k = 'v:both'))$$, '23514', null, 'the new link is permanent like every other link');
reset role;

-- ---------------------------------------------------------------- explicit coordinates and a venue with both disciplines
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
select lives_ok($$insert into sv_ids select 'av:both', public.admin_create_session_venue((select id from sv_ids where k = 'v:both'), 'Both Op', 'evidence://sv/both', array['track_session', 'drag_event', 'track_day']::public.session_category[], 'Banten', null, -6.5, 106.9)$$, 'explicit coordinates inside the boundary and an explicit province are accepted');
reset role;
select ok((select extensions.st_x(location::extensions.geometry) = 106.9 and extensions.st_y(location::extensions.geometry) = -6.5 and province = 'Banten' from public.approved_venues where id = (select id from sv_ids where k = 'av:both')), 'the explicit coordinates and province are stored');

-- ---------------------------------------------------------------- what the COMPETE form is offered (list_session_track_options)
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000002-0000-0000-0000-000000000002', true);
select is((select array_agg(o_track_id order by o_track_id) from public.list_session_track_options('track_session') where o_approved_venue_id = (select id from sv_ids where k = 'av:main')), array[(select id from sv_ids where k = 't:main circuit')], 'track_session offers the approved track of the newly authorized venue, with the approved_venues id the form posts');
select is((select count(*)::int from public.list_session_track_options('track_session') where o_track_id in (select id from sv_ids where k in ('t:main archived', 't:main draft'))), 0, 'the archived and draft tracks are never offered');
select is((select o_venue_name || '|' || o_province || '|' || o_track_name from public.list_session_track_options('track_day') where o_approved_venue_id = (select id from sv_ids where k = 'av:main')), 'SV main|Jawa Barat|SV main circuit', 'track_day offers the venue and track names the form displays');
select is((select count(*)::int from public.list_session_track_options('drag_event') where o_approved_venue_id = (select id from sv_ids where k = 'av:main')), 0, 'drag_event is not offered at a venue not authorized for it');
select is((select array_agg(o_track_id order by o_track_id) from public.list_session_track_options('drag_event') where o_approved_venue_id = (select id from sv_ids where k = 'av:both')), array[(select id from sv_ids where k = 't:both drag')], 'drag_event offers only the drag-racing track');
select is((select count(*)::int from public.list_session_track_options('track_session') where o_approved_venue_id = (select id from sv_ids where k = 'av:both') and o_track_id = (select id from sv_ids where k = 't:both drag')), 0, 'track_session never offers the drag-racing track');
select is((select count(*)::int from public.list_session_track_options('meet_up')) + (select count(*)::int from public.list_session_track_options('convoy')), 0, 'RIDE categories still have no options');
-- Fixture tracks may only be offered at the two venues authorized above; every other option must come from an authorization that already existed (linked) before this test.
select ok((select coalesce(bool_and(case when o_track_id in (select id from sv_ids) then o_approved_venue_id in ((select id from sv_ids where k = 'av:main'), (select id from sv_ids where k = 'av:both')) else o_approved_venue_id in (select id from sv_pre_av where catalogue_venue_id is not null) end), true) from public.list_session_track_options('track_session')), 'no option comes from an unauthorized venue');
-- NEW: the pre-existing authorized venues still offer exactly what they offered before the fixtures, for both categories they permit.
-- Compared as a MULTISET (rows grouped with their count), so a duplicated or dropped row is detected even if list_session_track_options does not guarantee unique rows
-- (its definition has not been inspected; the older exact-array assertions above already rely on uniqueness implicitly).
select is((select count(*)::int from
    (select c, v, t, count(*)::int as n from sv_pre_opts group by c, v, t) before_set
    full join (select c, v, t, count(*)::int as n from (
        select 'track_session' as c, o_approved_venue_id as v, o_track_id as t from public.list_session_track_options('track_session') where o_track_id not in (select id from sv_ids)
        union all
        select 'track_day', o_approved_venue_id, o_track_id from public.list_session_track_options('track_day') where o_track_id not in (select id from sv_ids)
        union all
        select 'drag_event', o_approved_venue_id, o_track_id from public.list_session_track_options('drag_event') where o_track_id not in (select id from sv_ids)) cur group by c, v, t) after_set
    using (c, v, t)
  where before_set.n is distinct from after_set.n), 0, 'pre-existing authorized venues still offer exactly the options they offered before (none gained, none lost, no duplicate-count change)');
select is((select count(*)::int from public.list_session_track_options('track_session') where o_approved_venue_id = '5a0000ff-0000-0000-0000-0000000000ff'), 0, 'the unlinked pre-existing venue is still not offered (no automatic linking happened)');

-- ---------------------------------------------------------------- the offered ids create a real session, which publishes and is discoverable
select lives_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  select 'SV session', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, o_approved_venue_id, o_track_id from public.list_session_track_options('track_session') where o_approved_venue_id = (select id from sv_ids where k = 'av:main')$$, 'a COMPETE draft is created with exactly the venue id and track id the picker returned');
select is((select public.transition_session((select id from public.sessions where title = 'SV session'), 'published'))::text, 'published', 'the draft publishes');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('SV wrong', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, (select id from sv_ids where k = 'av:main'), (select id from sv_ids where k = 't:both circuit'))$$, '23514', null, 'a track of another venue is still rejected for this venue');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('SV archived', 'track_session', now() + interval '2 days', now() + interval '2 days 3 hours', 20, (select id from sv_ids where k = 'av:main'), (select id from sv_ids where k = 't:main archived'))$$, '23514', null, 'the archived track cannot be used even though its venue is now authorized');
select throws_ok($$insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id) values ('SV drag', 'drag_event', now() + interval '2 days', now() + interval '2 days 3 hours', 20, (select id from sv_ids where k = 'av:main'), (select id from sv_ids where k = 't:main circuit'))$$, '23514', null, 'a drag event cannot use a road-type track');
reset role;
select ok((select jsonb_array_length(public.sessions_in_bounds(106.8, -6.6, 107.0, -6.4, 12)->'features')) >= 1 and exists (
  select 1 from jsonb_array_elements(public.sessions_in_bounds(106.8, -6.6, 107.0, -6.4, 12)->'features') f where f->'properties'->>'venue_name' = 'SV main'), 'public discovery (sessions_in_bounds) lists the session at the authorized venue');

-- ---------------------------------------------------------------- admin read model
set local role authenticated;
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
select is((select (public.admin_get_session_authorization((select id from sv_ids where k = 'v:main')) -> 'authorization' ->> 'verification_status')), 'verified', 'the panel reads the authorization status');
select is((select jsonb_array_length(public.admin_get_session_authorization((select id from sv_ids where k = 'v:main')) -> 'eligible_options')), 2, 'the panel lists exactly the options the form will offer (track_session and track_day on the one approved track)');
select ok((select (public.admin_get_session_authorization((select id from sv_ids where k = 'v:road only')) ->> 'venue_ready')::boolean and (public.admin_get_session_authorization((select id from sv_ids where k = 'v:road only')) ->> 'boundary_ready')::boolean and public.admin_get_session_authorization((select id from sv_ids where k = 'v:road only')) -> 'authorization' = 'null'::jsonb), 'a catalogue-ready venue without authorization reports ready and no authorization');
select is((select public.admin_get_session_authorization((select id from sv_ids where k = 'v:no boundary')) ->> 'boundary_ready'), 'false', 'the panel reports a missing boundary');
select is((select jsonb_array_length(public.admin_get_session_authorization((select id from sv_ids where k = 'v:main')) -> 'tracks')), 3, 'the panel lists all three track configurations including archived and draft');
select ok(not (public.admin_get_session_authorization((select id from sv_ids where k = 'v:main'))::text like '%coordinates%'), 'the panel data carries no geometry');
select throws_ok($$select public.admin_get_session_authorization(gen_random_uuid())$$, 'P0002', null, 'an unknown venue is reported as not found');
reset role;

-- ---------------------------------------------------------------- suspension still works through the existing M1 control, and removes the options
select set_config('request.jwt.claim.sub', '5a000001-0000-0000-0000-000000000001', true);
set local role authenticated;
select lives_ok($$select public.suspend_venue((select id from sv_ids where k = 'av:main'))$$, 'an administrator can suspend the session authorization with the existing M1 control');
select set_config('request.jwt.claim.sub', '5a000002-0000-0000-0000-000000000002', true);
select is((select count(*)::int from public.list_session_track_options('track_session') where o_approved_venue_id = (select id from sv_ids where k = 'av:main')), 0, 'a suspended authorization removes the venue from the form options');
reset role;
select is((select lifecycle_status::text from public.venues where slug = 'sv-main'), 'approved', 'suspending the session authorization leaves the catalogue approval untouched (the two decisions stay separate)');

select * from finish();
rollback;
