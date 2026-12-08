
-- Phase 5 / M6-B: venue boundaries + track configurations.
-- Geometry validation, containment, gates, lifecycle, verification, evidence, audit, authorization.
-- All coordinates below are SYNTHETIC test fixtures near 0,0.
-- They are not real venues and are never shipped as data.

begin;
select plan(139);

insert into auth.users (id, raw_user_meta_data) values
 ('b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"m6b_admin"}'),
 ('b6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"m6b_user"}'),
 ('b6cccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"m6b_mod"}');

update public.profiles set role = 'admin' where id = 'b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.profiles set role = 'moderator' where id = 'b6cccccc-cccc-cccc-cccc-cccccccccccc';

create temp table fx (k text primary key, v jsonb not null);

-- Preserve pre-existing real geometry records.
create temp table m6b_geometry_baseline on commit drop as
select
  (select count(*)::int from public.venue_boundaries) as boundary_count,
  (select count(*)::int from public.track_configurations) as track_count;

grant select on m6b_geometry_baseline to authenticated, anon;
grant select on fx to authenticated, anon;

insert into fx values
 ('boundary', '{"type":"Polygon","coordinates":[[[-0.01,-0.01],[0.01,-0.01],[0.01,0.01],[-0.01,0.01],[-0.01,-0.01]]]}'),
 ('boundary_small', '{"type":"Polygon","coordinates":[[[-0.005,-0.005],[0.006,-0.005],[0.006,0.006],[-0.005,0.006],[-0.005,-0.005]]]}'),
 ('bowtie', '{"type":"Polygon","coordinates":[[[0,0],[0.01,0.01],[0.01,0],[0,0.01],[0,0]]]}'),
 ('tiny', '{"type":"Polygon","coordinates":[[[0,0],[0.0001,0],[0.0001,0.0001],[0,0.0001],[0,0]]]}'),
 ('far', '{"type":"Polygon","coordinates":[[[179.9,0],[181,0],[181,1],[179.9,1],[179.9,0]]]}'),
 ('point', '{"type":"Point","coordinates":[0,0]}'),
 ('crs', '{"type":"Polygon","crs":{"type":"name","properties":{"name":"EPSG:3857"}},"coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}'),
 ('unclosed', '{"type":"Polygon","coordinates":[[[0,0],[0.01,0],[0.01,0.01],[0,0.01]]]}'),
 ('empty', '{"type":"Polygon","coordinates":[]}'),
 ('ccw', '{"type":"LineString","coordinates":[[0,0],[0.005,0],[0.005,0.003],[0,0.003],[0,0]]}'),
 ('cw', '{"type":"LineString","coordinates":[[0,0],[0,0.003],[0.005,0.003],[0.005,0],[0,0]]}'),
 ('open_ring', '{"type":"LineString","coordinates":[[0,0],[0.005,0],[0.005,0.003],[0,0.003]]}'),
 ('short', '{"type":"LineString","coordinates":[[0,0.005],[0.0002,0.005],[0.0004,0.005],[0.0005,0.005]]}'),
 ('gate', '{"type":"LineString","coordinates":[[0.0025,-0.0002],[0.0025,0.0002]]}'),
 ('gate_miss', '{"type":"LineString","coordinates":[[0.0025,0.001],[0.0025,0.0015]]}'),
 ('gate_long', '{"type":"LineString","coordinates":[[0.0025,-0.001],[0.0025,0.001]]}'),
 ('gate_3pt', '{"type":"LineString","coordinates":[[0.0025,-0.0002],[0.0025,0],[0.0025,0.0002]]}'),
 ('out_ring', '{"type":"LineString","coordinates":[[0.005,0],[0.02,0],[0.02,0.003],[0.005,0.003],[0.005,0]]}'),
 ('out_gate', '{"type":"LineString","coordinates":[[0.0125,-0.0002],[0.0125,0.0002]]}'),
 ('p2p', '{"type":"LineString","coordinates":[[0,0.005],[0.004,0.005],[0.004,0.0053],[0.008,0.0053]]}'),
 ('p2p_start', '{"type":"LineString","coordinates":[[0.001,0.0048],[0.001,0.0052]]}'),
 ('p2p_start2', '{"type":"LineString","coordinates":[[0.002,0.0048],[0.002,0.0052]]}'),
 ('p2p_finish', '{"type":"LineString","coordinates":[[0.007,0.0051],[0.007,0.0055]]}');

-- ----------------------------------------------------------------
-- Nothing is seeded
select is(
  (select count(*)::int from public.venue_boundaries)
    + (select count(*)::int from public.track_configurations),
  (select boundary_count + track_count from m6b_geometry_baseline),
  'existing geometry records are preserved before fixtures are created'
);
select is((select count(*)::int from public.venues where created_by is null), 19, 'the 19 M6-A candidates are untouched');
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'venues' and column_name ~ 'boundary|geometry|polygon|track|length'), 0, 'venues still carry no geometry columns (boundary and layout are separate tables)');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.venue_boundaries'::regclass, 'public.venue_boundary_links'::regclass, 'public.track_configurations'::regclass, 'public.track_configuration_links'::regclass, 'public.venue_geometry_audit'::regclass)), 'RLS is enabled on all five new tables');
select ok(not has_function_privilege('anon', 'public.admin_create_venue_boundary(uuid, jsonb, text)', 'execute') and has_function_privilege('authenticated', 'public.admin_create_venue_boundary(uuid, jsonb, text)', 'execute'), 'boundary RPCs are for signed-in users only (the body requires an administrator)');
select ok(not has_function_privilege('authenticated', 'public.venue_boundary_problem(extensions.geometry)', 'execute') and not has_function_privilege('authenticated', 'public.track_geometry_problem(extensions.geometry, extensions.geometry, extensions.geometry, public.track_layout_kind, public.track_direction)', 'execute') and not has_function_privilege('authenticated', 'public.venue_boundary_blockers(public.venue_boundaries, text)', 'execute'), 'validators and gates are internal');

-- ----------------------------------------------------------------
-- Anon / user / moderator
set local role anon;
select throws_ok($$select count(*) from public.venue_boundaries$$, '42501', null, 'anon cannot read boundaries');
select throws_ok($$select count(*) from public.track_configurations$$, '42501', null, 'anon cannot read track configurations');
select throws_ok($$select public.admin_get_venue_geometry('00000000-0000-0000-0000-000000000000')$$, '42501', null, 'anon cannot call the read model');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'mandalika'), (select v from fx where k = 'boundary'))$$, '42501', 'administrator only', 'a user cannot create a boundary');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'mandalika'), '{"name":"X"}'::jsonb)$$, '42501', 'administrator only', 'a user cannot create a track configuration');
select throws_ok($$select public.admin_set_track_lifecycle('00000000-0000-0000-0000-000000000000', 'approved')$$, '42501', 'administrator only', 'a user cannot approve a track configuration');
select throws_ok($$select public.admin_set_boundary_verification('00000000-0000-0000-0000-000000000000', 'verified')$$, '42501', 'administrator only', 'a user cannot verify a boundary');
select throws_ok($$select public.admin_add_track_link('00000000-0000-0000-0000-000000000000', 'official', 'https://example.org')$$, '42501', 'administrator only', 'a user cannot add track evidence');
select throws_ok($$select public.admin_get_venue_geometry((select id from public.venues where slug = 'mandalika'))$$, '42501', 'administrator only', 'a user cannot read the admin read model');
select throws_ok($$insert into public.venue_boundaries (venue_id, boundary) select id, extensions.st_multi(extensions.st_geomfromgeojson((select v::text from fx where k = 'boundary'))) from public.venues limit 1$$, '42501', null, 'a user cannot write boundaries directly');
select throws_ok($$delete from public.track_configurations$$, '42501', null, 'a user cannot delete track configurations');

select set_config('request.jwt.claim.sub', 'b6cccccc-cccc-cccc-cccc-cccccccccccc', true);
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'mandalika'), (select v from fx where k = 'boundary'))$$, '42501', 'administrator only', 'a moderator cannot administer boundaries');

-- ----------------------------------------------------------------
-- Administrator: venues for the tests (M6-A RPCs, unchanged)
select set_config('request.jwt.claim.sub', 'b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select lives_ok($$select public.admin_create_venue('{"name":"M6B Venue A","country":"ID"}'::jsonb)$$, 'venue A is created');
select lives_ok($$select public.admin_create_venue('{"name":"M6B Venue B"}'::jsonb)$$, 'venue B is created');
select is(
  (select count(*)::int from public.venue_boundaries),
  (select boundary_count from m6b_geometry_baseline),
  'creating venues creates no boundary'
);

-- ----------------------------------------------------------------
-- Boundary validation
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'bowtie'))$$, '23514', null, 'a self-intersecting polygon is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'tiny'))$$, '23514', null, 'a boundary under 1,000 m2 is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'far'))$$, '23514', null, 'out-of-range longitude is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'point'))$$, '23514', 'invalid geometry: expected POLYGON or MULTIPOLYGON', 'a point is not a boundary');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'crs'))$$, '23514', null, 'GeoJSON with a foreign CRS is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'unclosed'))$$, '23514', null, 'an unclosed ring is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'empty'))$$, '23514', null, 'an empty polygon is rejected');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), null)$$, '23514', 'geometry is required', 'geometry is required');
select throws_ok($$select public.admin_create_venue_boundary('00000000-0000-0000-0000-000000000000', (select v from fx where k = 'boundary'))$$, 'P0002', 'venue not found', 'the venue must exist');

select is(
  (select count(*)::int from public.venue_boundaries),
  (select boundary_count from m6b_geometry_baseline),
  'rejected boundaries left nothing behind'
);

-- ----------------------------------------------------------------
-- Boundary creation
select lives_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'boundary'), '  traced from the owner survey ')$$, 'a valid boundary is created');
select is((select lifecycle_status::text || '/' || verification_status::text from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'draft/unverified', 'a new boundary is DRAFT + UNVERIFIED');
select is((select extensions.geometrytype(boundary) from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'MULTIPOLYGON', 'the boundary is stored as a multipolygon in SRID 4326');
select ok((select area_m2 between 4.4e6 and 5.0e6 from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'the area is derived from the geometry (about 4.9 km2)');
select is((select notes from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'traced from the owner survey', 'notes are trimmed');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-a'), (select v from fx where k = 'boundary'))$$, '23505', null, 'a venue has one boundary');
select throws_ok($$insert into public.venue_boundaries (venue_id, boundary) values ((select id from public.venues where slug = 'm6b-venue-b'), extensions.st_multi(extensions.st_geomfromgeojson((select v::text from fx where k = 'bowtie'))))$$, '42501', null, 'even an administrator cannot write the table directly');
select is((select count(*)::int from public.venue_geometry_audit where subject = 'boundary' and action = 'created' and actor_id = 'b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 1, 'the boundary creation is audited with its actor');

-- ----------------------------------------------------------------
-- Boundary evidence + lifecycle gates
select throws_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'under_review')$$, '23514', 'a verification source link is required', 'review needs evidence');
select throws_ok($$select public.admin_set_boundary_verification((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verified')$$, '23514', 'verification needs at least one verification source', 'verification needs evidence');
select throws_ok($$select public.admin_add_boundary_link((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'official', 'javascript:alert(1)')$$, '23514', null, 'a non-http evidence link is rejected');
select lives_ok($$select public.admin_add_boundary_link((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verification_source', 'https://example.org/survey', 'Survey')$$, 'evidence is attached to the boundary');
select throws_ok($$select public.admin_add_boundary_link((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verification_source', 'https://example.org/survey')$$, '23505', null, 'the same evidence twice is rejected');
select throws_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved')$$, '23514', 'illegal boundary status change draft -> approved', 'a draft boundary cannot be approved');
select lives_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'under_review')$$, 'the boundary goes under review');
select throws_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved')$$, '23514', 'an approved boundary must be verified', 'approval needs verification');
select lives_ok($$select public.admin_set_boundary_verification((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verified', 'matches survey')$$, 'the boundary is verified');
select throws_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved')$$, '23514', 'the venue must be approved first', 'a boundary is not approved before its venue');
select throws_ok($$select public.admin_remove_boundary_link((select id from public.venue_boundary_links where boundary_id = (select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')) limit 1))$$, '23514', 'verification needs at least one verification source', 'the last evidence of a reviewed boundary cannot be removed');
select throws_ok($$select public.admin_update_venue_boundary((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), (select v from fx where k = 'boundary_small'))$$, '23514', 'the boundary geometry can only be edited while draft or rejected', 'geometry is locked while under review');

-- ----------------------------------------------------------------
-- Approve venue A through the unchanged M6-A workflow
select lives_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'm6b-venue-a'), 'verification_source', 'https://example.org/venue-a')$$, 'venue A gets evidence (M6-A)');
select lives_ok($$select public.admin_set_venue_verification((select id from public.venues where slug = 'm6b-venue-a'), 'verified')$$, 'venue A is verified (M6-A)');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'm6b-venue-a'), 'under_review')$$, 'venue A goes under review (M6-A)');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'm6b-venue-a'), 'approved')$$, 'venue A is approved (M6-A)');
select lives_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved', 'checked')$$, 'the verified boundary of an approved venue is approved');
select throws_ok($$select public.admin_update_venue_boundary((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), (select v from fx where k = 'boundary_small'))$$, '23514', 'the boundary geometry can only be edited while draft or rejected', 'an approved boundary cannot be redrawn');
select throws_ok($$select public.admin_set_boundary_verification((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'unverified')$$, '23514', 'an approved boundary must be verified', 'an approved boundary cannot be downgraded');

-- ----------------------------------------------------------------
-- Track configurations: validation
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), '{"description":"no name"}'::jsonb)$$, '23514', 'name is required', 'a name is required');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','clockwise'))$$, '23514', 'geometry is required', 'a layout is required');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'point')))$$, '23514', 'invalid geometry: expected LINESTRING', 'a point is not a layout');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'open_ring')))$$, '23514', 'a closed circuit must end where it starts', 'a closed circuit must be closed');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'ccw')))$$, '23514', 'the declared direction contradicts the order of the layout points', 'the declared direction must match the drawn order');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','forward','layout',(select v from fx where k = 'ccw')))$$, '23514', 'a closed circuit runs clockwise or counterclockwise', 'a circuit cannot run "forward"');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'short')))$$, '23514', 'layout must be between 100 m and 100 km long', 'a short line is not a circuit either');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','point_to_point','direction','forward','layout',(select v from fx where k = 'short')))$$, '23514', 'layout must be between 100 m and 100 km long', 'a 55 m layout is rejected');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','point_to_point','direction','forward','layout',(select v from fx where k = 'ccw')))$$, '23514', 'a point-to-point layout must not be closed', 'a closed line is not point-to-point');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','point_to_point','direction','clockwise','layout',(select v from fx where k = 'p2p')))$$, '23514', null, 'point-to-point runs forward');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw'),'start_finish_line',(select v from fx where k = 'gate_miss')))$$, '23514', 'start/finish line: a gate must cross the track layout exactly once', 'a gate that does not cross the layout is rejected');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw'),'start_finish_line',(select v from fx where k = 'gate_long')))$$, '23514', 'start/finish line: a gate must be between 2 m and 100 m long', 'an overlong gate is rejected');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw'),'start_finish_line',(select v from fx where k = 'gate_3pt')))$$, '23514', 'start/finish line: a gate must be a straight line of exactly two points', 'a gate has exactly two points');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw'),'start_finish_line',(select v from fx where k = 'gate'),'finish_line',(select v from fx where k = 'gate')))$$, '23514', 'a closed circuit has one start/finish line and no separate finish line', 'a circuit takes no separate finish line');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','T','layout_kind','point_to_point','direction','forward','layout',(select v from fx where k = 'p2p'),'start_finish_line',(select v from fx where k = 'p2p_finish'),'finish_line',(select v from fx where k = 'p2p_start')))$$, '23514', 'the finish line must come after the start line in the direction of travel', 'the finish line must follow the start line');
select throws_ok($$select public.admin_create_track_configuration('00000000-0000-0000-0000-000000000000', '{"name":"T"}'::jsonb)$$, 'P0002', 'venue not found', 'the parent venue must exist');

select is(
  (select count(*)::int from public.track_configurations),
  (select track_count from m6b_geometry_baseline),
  'rejected configurations left nothing behind'
);

-- ----------------------------------------------------------------
-- Track configurations: creation, several per venue, ownership
select lives_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','  Full   Circuit ','description','main layout','discipline','road_racing','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw'),'start_finish_line',(select v from fx where k = 'gate')))$$, 'a counterclockwise circuit is created');
select lives_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','Clockwise Circuit','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'cw'),'start_finish_line',(select v from fx where k = 'gate')))$$, 'a second configuration of the same venue (clockwise) is created');
select lives_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','Sprint Run','layout_kind','point_to_point','direction','forward','layout',(select v from fx where k = 'p2p'),'start_finish_line',(select v from fx where k = 'p2p_start'),'finish_line',(select v from fx where k = 'p2p_finish')))$$, 'a point-to-point configuration is created');
select lives_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','Outside Circuit','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'out_ring'),'start_finish_line',(select v from fx where k = 'out_gate')))$$, 'a layout may be drawn before it is checked against the boundary');
select lives_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-b'), jsonb_build_object('name','Full Circuit','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw')))$$, 'another venue may reuse a configuration name');
select is((select count(*)::int from public.track_configurations where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 4, 'venue A has several configurations');
select is((select name from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'Full Circuit', 'the name is trimmed and collapsed');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-a'), jsonb_build_object('name','FULL CIRCUIT','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw')))$$, '23505', null, 'a duplicate name within the venue is rejected');
select ok((select layout_length_m between 1500 and 1900 from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'the length is derived from the geometry (about 1.8 km)');
select is((select lifecycle_status::text || '/' || verification_status::text from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'draft/unverified', 'a new configuration is DRAFT + UNVERIFIED');
select throws_ok($$update public.track_configurations set venue_id = (select id from public.venues where slug = 'm6b-venue-b') where slug = 'sprint-run'$$, '42501', null, 'a configuration cannot be rewritten directly');
select throws_ok($$select public.admin_update_track_configuration((select id from public.track_configurations where slug = 'sprint-run'), jsonb_build_object('name','Sprint Run','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'p2p')))$$, '23514', 'a closed circuit must end where it starts', 'an edit is validated like a creation');

-- ----------------------------------------------------------------
-- Review gate: completeness + evidence
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-b')), 'under_review')$$, '23514', 'a start/finish line is required; a verification source link is required', 'review needs a start/finish line and evidence');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'under_review')$$, '23514', 'a verification source link is required', 'review needs evidence');
select throws_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verified')$$, '23514', 'verification needs at least one verification source', 'verification needs evidence');
select lives_ok($$select public.admin_add_track_link((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verification_source', 'https://example.org/lap-data', 'Lap data')$$, 'evidence is attached to the configuration');
select lives_ok($$select public.admin_add_track_link((select id from public.track_configurations where slug = 'outside-circuit'), 'verification_source', 'https://example.org/outside')$$, 'evidence is attached to the outside configuration');
select lives_ok($$select public.admin_add_track_link((select id from public.track_configurations where slug = 'sprint-run'), 'verification_source', 'https://example.org/sprint')$$, 'evidence is attached to the sprint configuration');

-- Geometry change resets verification
select lives_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'sprint-run'), 'partially_verified')$$, 'the sprint layout is partially verified');
select lives_ok($$select public.admin_update_track_configuration((select id from public.track_configurations where slug = 'sprint-run'), jsonb_build_object('name','Sprint Run','layout_kind','point_to_point','direction','forward','layout',(select v from fx where k = 'p2p'),'start_finish_line',(select v from fx where k = 'p2p_start2'),'finish_line',(select v from fx where k = 'p2p_finish')))$$, 'a draft configuration can be redrawn');
select is((select verification_status::text from public.track_configurations where slug = 'sprint-run'), 'unverified', 'redrawing resets verification (evidence belonged to the old drawing)');
select ok((select verified_by is null and verified_at is null from public.track_configurations where slug = 'sprint-run'), 'the verification stamp is cleared with it');
select ok((select changes ? 'start_finish_line' and changes ? 'verification_status' from public.venue_geometry_audit where track_configuration_id = (select id from public.track_configurations where slug = 'sprint-run') and action in ('updated', 'verification_changed') order by id desc limit 1), 'the geometry change is audited with before/after');

-- ----------------------------------------------------------------
-- Approval needs an approved boundary, containment, verification
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'under_review')$$, 'the circuit goes under review');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved')$$, '23514', 'an approved track configuration must be verified', 'approval needs verification');
select throws_ok($$select public.admin_update_track_configuration((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), jsonb_build_object('name','Full Circuit','layout_kind','closed_circuit','direction','clockwise','layout',(select v from fx where k = 'cw'),'start_finish_line',(select v from fx where k = 'gate')))$$, '23514', 'the track geometry can only be edited while draft or rejected', 'geometry is locked while under review');
select lives_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'verified', 'lap data matches')$$, 'the circuit is verified');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'outside-circuit'), 'under_review')$$, 'the outside layout goes under review (containment is an approval rule)');
select lives_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'outside-circuit'), 'verified')$$, 'the outside layout is verified');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'outside-circuit'), 'approved')$$, '23514', 'the layout and its gates must lie inside the approved venue boundary', 'a layout outside the approved boundary cannot be approved');
select is((select (public.admin_get_venue_geometry((select id from public.venues where slug = 'm6b-venue-a')) -> 'track_configurations' -> 0 -> 'approval_blockers')::text) is not null, true, 'the read model lists approval blockers');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'approved', 'inside boundary, verified')$$, 'a verified layout inside the approved boundary is approved');
select throws_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'unverified')$$, '23514', 'an approved track configuration must be verified', 'an approved configuration cannot be downgraded');
select throws_ok($$select public.admin_remove_track_link((select id from public.track_configuration_links where url = 'https://example.org/lap-data'))$$, '23514', 'verification needs at least one verification source', 'the last evidence of an approved configuration cannot be removed');
select throws_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'suspended', 'redraw')$$, '23514', 'suspend or archive the approved track configurations of this venue first', 'the boundary cannot be withdrawn under an approved configuration');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'suspended', 'layout under review')$$, 'the configuration is suspended with a reason');
select lives_ok($$select public.admin_set_boundary_lifecycle((select id from public.venue_boundaries where venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 'suspended', 'redraw')$$, 'the boundary can then be suspended');

-- A suspended boundary no longer supports approval of other configurations
select lives_ok($$select public.admin_set_track_verification((select id from public.track_configurations where slug = 'sprint-run'), 'verified')$$, 'the sprint layout is verified');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'under_review')$$, 'the sprint layout goes under review');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'approved')$$, '23514', 'an approved and verified venue boundary is required', 'without an approved boundary no configuration is approved');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'rejected')$$, '23514', 'a reason is required', 'rejection needs a reason');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'rejected', 'no approved boundary')$$, 'the sprint layout is rejected with a reason');
select lives_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'draft')$$, 'a rejected configuration returns to draft');
select throws_ok($$select public.admin_set_track_lifecycle((select id from public.track_configurations where slug = 'sprint-run'), 'approved')$$, '23514', 'illegal track configuration status change draft -> approved', 'a draft cannot be approved');

-- ----------------------------------------------------------------
-- Read model
select is((public.admin_get_venue_geometry((select id from public.venues where slug = 'm6b-venue-a')) -> 'boundary' -> 'geometry' ->> 'type'), 'MultiPolygon', 'the read model returns GeoJSON for the boundary');
select is(jsonb_array_length(public.admin_get_venue_geometry((select id from public.venues where slug = 'm6b-venue-a')) -> 'track_configurations'), 4, 'the read model lists every configuration of the venue');
select is(jsonb_array_length(public.admin_get_venue_geometry((select id from public.venues where slug = 'm6b-venue-b')) -> 'track_configurations'), 1, 'and only the configurations of that venue');
select is(public.admin_get_venue_geometry((select id from public.venues where slug = 'm6b-venue-b')) -> 'boundary', 'null'::jsonb, 'a venue without a boundary has none (nothing is invented)');
select throws_ok($$select public.admin_get_venue_geometry('00000000-0000-0000-0000-000000000000')$$, 'P0002', 'venue not found', 'the read model rejects an unknown venue');

-- ----------------------------------------------------------------
-- Audit history
select is(
  (
    select string_agg(to_lifecycle::text, '>' order by id)
    from public.venue_geometry_audit
    where action = 'lifecycle_changed'
      and boundary_id = (
        select id from public.venue_boundaries
        where venue_id = (select id from public.venues where slug = 'm6b-venue-a')
      )
  ),
  'under_review>approved>suspended',
  'the boundary lifecycle is fully audited'
);
select is(
  (
    select note
    from public.venue_geometry_audit
    where action = 'lifecycle_changed'
      and to_lifecycle = 'suspended'
      and boundary_id = (
        select id from public.venue_boundaries
        where venue_id = (select id from public.venues where slug = 'm6b-venue-a')
      )
  ),
  'redraw',
  'the reason is stored on the audit row'
);
select is((select count(*)::int from public.venue_geometry_audit where subject = 'boundary' and action = 'link_added' and venue_id = (select id from public.venues where slug = 'm6b-venue-a')), 1, 'boundary evidence is audited');
select ok((select count(*) >= 4 from public.venue_geometry_audit where subject = 'track_configuration' and track_configuration_id = (select id from public.track_configurations where slug = 'full-circuit' and venue_id = (select id from public.venues where slug = 'm6b-venue-a'))), 'the configuration history has creation, evidence, review, verification, approval and suspension');
select is((select count(*)::int from public.venue_geometry_audit where actor_id is distinct from 'b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid and venue_id in (select id from public.venues where slug like 'm6b-venue-%')), 0, 'every administrative change is attributed to the administrator');
select is((select count(*)::int from public.venue_audit where venue_id = (select id from public.venues where slug = 'm6b-venue-b')), 1, 'M6-A venue audit is unaffected by geometry work (creation only)');

reset role;
select throws_ok($$update public.venue_geometry_audit set note = 'tampered'$$, '23514', 'venue geometry audit history is append-only', 'geometry audit rows cannot be updated');
select throws_ok($$delete from public.venue_geometry_audit$$, '23514', 'venue geometry audit history is append-only', 'geometry audit rows cannot be deleted');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select throws_ok($$insert into public.venue_geometry_audit (venue_id, subject, action) select id, 'boundary', 'updated' from public.venues limit 1$$, '42501', null, 'an administrator cannot write audit rows directly');

-- ----------------------------------------------------------------
-- Archived venue freezes everything under it
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'm6b-venue-b'), 'archived', 'test cleanup')$$, 'venue B is archived (M6-A)');
select throws_ok($$select public.admin_create_venue_boundary((select id from public.venues where slug = 'm6b-venue-b'), (select v from fx where k = 'boundary'))$$, '23514', 'archived venues cannot be changed', 'an archived venue takes no boundary');
select throws_ok($$select public.admin_create_track_configuration((select id from public.venues where slug = 'm6b-venue-b'), jsonb_build_object('name','Late','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw')))$$, '23514', 'archived venues cannot be changed', 'an archived venue takes no new configuration');
select throws_ok($$select public.admin_update_track_configuration((select id from public.track_configurations where venue_id = (select id from public.venues where slug = 'm6b-venue-b')), jsonb_build_object('name','Changed','layout_kind','closed_circuit','direction','counterclockwise','layout',(select v from fx where k = 'ccw')))$$, '23514', 'archived venues cannot be changed', 'configurations of an archived venue are frozen');
select throws_ok($$select public.admin_add_track_link((select id from public.track_configurations where venue_id = (select id from public.venues where slug = 'm6b-venue-b')), 'official', 'https://example.org/late')$$, '23514', 'archived venues cannot be changed', 'evidence of an archived venue is frozen');
select is((select count(*)::int from public.approved_venues where name like 'M6B%'), 0, 'the M1 approved_venues table that sessions use is untouched');

select * from finish();
rollback;
