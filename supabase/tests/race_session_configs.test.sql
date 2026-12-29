-- Phase 8 / M8-1: immutable race_session_configs snapshots, active participant in_progress geometry access,
-- strict ends_at expiry, get_race_session_config RPC, historical immutability, and organizer account-deletion cascade.
begin;
select plan(44);

insert into auth.users (id, raw_user_meta_data) values
 ('e8000001-0000-0000-0000-000000000001', '{"username":"m81_admin"}'),
 ('e8000001-0000-0000-0000-000000000002', '{"username":"m81_org"}'),
 ('e8000001-0000-0000-0000-000000000003', '{"username":"m81_p1"}'),
 ('e8000001-0000-0000-0000-000000000004', '{"username":"m81_p2"}'),
 ('e8000001-0000-0000-0000-000000000005', '{"username":"m81_p3"}'),
 ('e8000001-0000-0000-0000-000000000006', '{"username":"m81_outsider"}'),
 ('e8000001-0000-0000-0000-000000000007', '{"username":"m81_del_org"}');
update public.profiles set role = 'admin' where id = 'e8000001-0000-0000-0000-000000000001';

-- Build approved catalogue venue, boundary, closed-circuit track, and approved_venues authorization through admin RPCs.
create temp table m81_ids (k text primary key, id uuid not null);
grant select on m81_ids to authenticated, anon;

do $$
declare
  v_admin uuid := 'e8000001-0000-0000-0000-000000000001';
  v_vid uuid;
  v_bid uuid;
  v_tid uuid;
  v_av uuid;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_vid := public.admin_create_venue(jsonb_build_object('name', 'M81 Circuit', 'province', 'Jawa Barat'));
  perform public.admin_add_venue_link(v_vid, 'verification_source', 'https://example.org/m81/venue', 'source');
  perform public.admin_set_venue_verification(v_vid, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v_vid, 'under_review');
  perform public.admin_set_venue_lifecycle(v_vid, 'approved');

  v_bid := public.admin_create_venue_boundary(v_vid, '{"type":"Polygon","coordinates":[[[106.84,-6.54],[106.86,-6.54],[106.86,-6.52],[106.84,-6.52],[106.84,-6.54]]]}'::jsonb);
  perform public.admin_add_boundary_link(v_bid, 'verification_source', 'https://example.org/m81/boundary', 'source');
  perform public.admin_set_boundary_verification(v_bid, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(v_bid, 'under_review');
  perform public.admin_set_boundary_lifecycle(v_bid, 'approved');

  v_tid := public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'M81 Full Circuit',
    'discipline', 'road_racing',
    'layout_kind', 'closed_circuit',
    'direction', 'counterclockwise',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.535],[106.855,-6.535],[106.855,-6.525],[106.845,-6.525],[106.845,-6.535]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.850,-6.5354],[106.850,-6.5346]]}'::jsonb
  ));
  perform public.admin_add_track_link(v_tid, 'verification_source', 'https://example.org/m81/track', 'source');
  perform public.admin_set_track_verification(v_tid, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(v_tid, 'under_review');
  perform public.admin_set_track_lifecycle(v_tid, 'approved');

  v_av := public.admin_create_session_venue(v_vid, 'M81 Operator', 'ev/m81', array['track_session','track_day']::public.session_category[], 'Jawa Barat');
  insert into pg_temp.m81_ids values ('v', v_vid), ('b', v_bid), ('t', v_tid), ('av', v_av);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- 1. Privilege and RLS hygiene
select ok((select relrowsecurity from pg_class where oid = 'public.race_session_configs'::regclass), 'race_session_configs has RLS enabled');
select ok(
  not has_table_privilege('anon', 'public.race_session_configs', 'select')
  and not has_table_privilege('authenticated', 'public.race_session_configs', 'select')
  and not has_table_privilege('authenticated', 'public.race_session_configs', 'insert')
  and not has_table_privilege('authenticated', 'public.race_session_configs', 'update')
  and not has_table_privilege('authenticated', 'public.race_session_configs', 'delete'),
  'no direct client grants exist on race_session_configs'
);
select ok(
  not has_function_privilege('anon', 'public.get_race_session_config(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.get_race_session_config(uuid)', 'execute'),
  'get_race_session_config is authenticated-only'
);
select ok(
  (select prosecdef and proconfig = array['search_path=""'] and provolatile = 's' from pg_proc where oid = 'public.get_race_session_config(uuid)'::regprocedure),
  'get_race_session_config is stable SECURITY DEFINER with empty search_path'
);

-- Create COMPETE session, RIDE venue session, and a second COMPETE session for organizer-deletion test.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  values ('M81 Race', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m81_ids where k='av'), (select id from m81_ids where k='t'));
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id)
  values ('M81 Ride', 'meet_up', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m81_ids where k='av'));
select public.transition_session((select id from public.sessions where title = 'M81 Race'), 'published');
select public.transition_session((select id from public.sessions where title = 'M81 Race'), 'open');
select public.transition_session((select id from public.sessions where title = 'M81 Ride'), 'published');
select public.transition_session((select id from public.sessions where title = 'M81 Ride'), 'open');
reset role;

insert into pg_temp.m81_ids
  select 'race', id from public.sessions where title = 'M81 Race'
  union all
  select 'ride', id from public.sessions where title = 'M81 Ride';

-- Admit p1 (stays active), p2 (leaves during in_progress), p3 (removed during in_progress) to M81 Race; p1 to M81 Ride.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select public.request_to_join((select id from m81_ids where k='race'));
select public.request_to_join((select id from m81_ids where k='ride'));
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000004', true);
select public.request_to_join((select id from m81_ids where k='race'));
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000005', true);
select public.request_to_join((select id from m81_ids where k='race'));

select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
select public.approve_join_request(id) from public.session_join_requests where session_id in ((select id from m81_ids where k='race'), (select id from m81_ids where k='ride'));
select public.open_check_in((select id from m81_ids where k='race'));
select public.open_check_in((select id from m81_ids where k='ride'));
select public.verify_arrival_manual(id) from public.session_participants where session_id in ((select id from m81_ids where k='race'), (select id from m81_ids where k='ride'));
reset role;

select is((select count(*)::int from public.race_session_configs where session_id = (select id from m81_ids where k='race')), 0, 'no snapshot exists before session starts');

-- Start both sessions (and call start twice on COMPETE to verify idempotent duplicate start).
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
select public.transition_session((select id from m81_ids where k='race'), 'in_progress');
select public.transition_session((select id from m81_ids where k='race'), 'in_progress');
select public.transition_session((select id from m81_ids where k='ride'), 'in_progress');
reset role;

-- 2. Snapshot created atomically for COMPETE, never for RIDE
select is((select count(*)::int from public.race_session_configs where session_id = (select id from m81_ids where k='race')), 1, 'exactly one snapshot created on COMPETE start (duplicate start safe)');
select is((select count(*)::int from public.race_session_configs where session_id = (select id from m81_ids where k='ride')), 0, 'no race_session_configs snapshot created for RIDE session');
select ok((select length(geometry_sha256) = 64 and closed_at is null and layout_kind = 'closed_circuit' from public.race_session_configs where session_id = (select id from m81_ids where k='race')), 'snapshot captures digest, layout_kind and null closed_at');

-- Save original digest & track name for immutability check later
create temp table m81_orig as
  select id as config_id, geometry_sha256, track_name, extensions.st_asgeojson(start_finish_line, 6) as sf_json
  from public.race_session_configs where session_id = (select id from m81_ids where k='race');
grant select on m81_orig to authenticated, anon;

-- 3. Active participant access during in_progress (both RPCs)
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select is(jsonb_typeof(public.get_session_venue_geometry((select id from m81_ids where k='race'))), 'object', 'active participant receives venue geometry during in_progress');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_session_venue_geometry((select id from m81_ids where k='race')) -> 'track') k), array['direction','discipline','finish_line','layout','layout_kind','length_m','name','start_finish_line'], 'in_progress participant venue geometry preserves exact 8-key track shape');
select is(public.get_race_session_config((select id from m81_ids where k='race')) ->> 'track_name', 'M81 Full Circuit', 'active participant receives get_race_session_config during in_progress');
select is(public.get_race_session_config((select id from m81_ids where k='race')) ->> 'geometry_sha256', (select geometry_sha256 from m81_orig), 'get_race_session_config returns snapshot geometry_sha256');
select is(public.get_race_session_config((select id from m81_ids where k='ride')), null, 'get_race_session_config returns null for RIDE session');
select is(jsonb_typeof(public.get_session_venue_geometry((select id from m81_ids where k='ride')) -> 'boundary'), 'object', 'active participant in RIDE venue session still sees boundary during in_progress');

-- Outsider and anon are denied during in_progress
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000006', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'non-participant cannot read in_progress geometry');
select is(public.get_race_session_config((select id from m81_ids where k='race')), null, 'non-participant cannot read get_race_session_config');
reset role;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'anon cannot read in_progress geometry');
reset role;

-- 4. Left and removed participants immediately lose geometry access during in_progress
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000004', true);
select public.leave_session((select id from m81_ids where k='race'));
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'participant who left loses in_progress geometry access');
select is(public.get_race_session_config((select id from m81_ids where k='race')), null, 'participant who left loses get_race_session_config access');

select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
select public.remove_participant((select id from public.session_participants where session_id = (select id from m81_ids where k='race') and user_id = 'e8000001-0000-0000-0000-000000000005'));
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000005', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'removed participant loses in_progress geometry access');
select is(public.get_race_session_config((select id from m81_ids where k='race')), null, 'removed participant loses get_race_session_config access');
reset role;

-- 5. Historical immutability when admin suspends, rejects, and edits the live track_configurations row
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000001', true);
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'suspended', 'test edit');
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'under_review', 'recheck');
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'rejected', 'reopen edit');
select public.admin_update_track_configuration((select id from m81_ids where k='t'), jsonb_build_object(
  'name', 'M81 Mutated Track Name',
  'discipline', 'road_racing',
  'layout_kind', 'closed_circuit',
  'direction', 'counterclockwise',
  'layout', '{"type":"LineString","coordinates":[[106.845,-6.535],[106.855,-6.535],[106.855,-6.525],[106.845,-6.525],[106.845,-6.535]]}'::jsonb,
  'start_finish_line', '{"type":"LineString","coordinates":[[106.851,-6.5354],[106.851,-6.5346]]}'::jsonb
));
select set_config('request.jwt.claim.sub', '', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')) #>> '{track,name}', 'M81 Full Circuit', 'active participant still sees immutable original track name after live track edit');
select is(public.get_race_session_config((select id from m81_ids where k='race')) ->> 'geometry_sha256', (select geometry_sha256 from m81_orig), 'snapshot geometry_sha256 is unchanged after live track edit');
reset role;
select is(extensions.st_asgeojson((select start_finish_line from public.race_session_configs where session_id = (select id from m81_ids where k='race')), 6), (select sf_json from m81_orig), 'snapshot start_finish_line geometry is unchanged after live track edit');

-- 6. Strict ends_at private-access expiry while still in_progress
update public.sessions set starts_at = now() - interval '4 hours', ends_at = now() - interval '1 second' where id = (select id from m81_ids where k='race');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'active participant geometry expires strictly at ends_at even while in_progress');
select is(public.get_race_session_config((select id from m81_ids where k='race')), null, 'active participant get_race_session_config expires strictly at ends_at even while in_progress');
select is(public.get_joined_session((select id from m81_ids where k='race')), null, 'existing get_joined_session strict ends_at expiry remains intact');

-- Organizer still sees own session snapshot geometry even past ends_at
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')) #>> '{track,name}', 'M81 Full Circuit', 'organizer still sees snapshot geometry after ends_at');
select is(public.get_race_session_config((select id from m81_ids where k='race')) ->> 'track_name', 'M81 Full Circuit', 'organizer still sees get_race_session_config after ends_at');
reset role;

-- Restore future ends_at briefly to verify completion cuts off participant even before ends_at
update public.sessions set starts_at = now() - interval '1 hour', ends_at = now() + interval '2 hours' where id = (select id from m81_ids where k='race');

-- 7. Organizer completion (in_progress -> completed) sets closed_at once and revokes participant geometry
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select throws_ok(
  $$select public.transition_session((select id from m81_ids where k='race'), 'completed')$$,
  'P0002', null, 'participant cannot complete another organizer session'
);
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000002', true);
select is(public.transition_session((select id from m81_ids where k='race'), 'completed'), 'completed'::public.session_status, 'organizer can complete an in_progress session even after live track suspension');
select ok((public.get_race_session_config((select id from m81_ids where k='race')) ->> 'closed_at') is not null, 'completing session sets race_session_configs.closed_at');
select is(public.get_race_session_config((select id from m81_ids where k='race')) ->> 'session_status', 'completed', 'organizer still reads snapshot after completion');

select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000003', true);
select is(public.get_session_venue_geometry((select id from m81_ids where k='race')), null, 'active participant receives null from get_session_venue_geometry once completed');
select is(public.get_race_session_config((select id from m81_ids where k='race')), null, 'active participant receives null from get_race_session_config once completed');
reset role;

-- 8. Snapshot immutability trigger enforcement (even for privileged writers)
select throws_ok(
  $$update public.race_session_configs set track_name = 'Tampered' where session_id = (select id from m81_ids where k='race')$$,
  '23514', null, 'snapshot metadata cannot be updated'
);
select throws_ok(
  $$update public.race_session_configs set closed_at = now() + interval '1 hour' where session_id = (select id from m81_ids where k='race')$$,
  '23514', null, 'closed_at cannot be modified once set'
);
select throws_ok(
  $$update public.race_session_configs set session_id = (select id from m81_ids where k='ride') where session_id = (select id from m81_ids where k='race')$$,
  '23514', null, 'snapshot session_id cannot be repointed'
);
select throws_ok(
  $$delete from public.race_session_configs where session_id = (select id from m81_ids where k='race')$$,
  '23514', null, 'snapshot rows cannot be deleted'
);

-- 9. Organizer account-deletion cascade safety (ADR 0019 §6)
-- Re-approve track briefly to start a second session owned by m81_del_org, then delete m81_del_org's account.
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000001', true);
select public.admin_set_track_verification((select id from m81_ids where k='t'), 'verified', 'reverify');
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'draft', 'reopen draft');
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'under_review');
select public.admin_set_track_lifecycle((select id from m81_ids where k='t'), 'approved');
select set_config('request.jwt.claim.sub', '', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e8000001-0000-0000-0000-000000000007', true);
insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
  values ('M81 Del Race', 'track_day', now() + interval '1 hour', now() + interval '4 hours', 10, (select id from m81_ids where k='av'), (select id from m81_ids where k='t'));
select public.transition_session((select id from public.sessions where title = 'M81 Del Race'), 'published');
select public.transition_session((select id from public.sessions where title = 'M81 Del Race'), 'in_progress');
reset role;

insert into pg_temp.m81_ids
  select 'del_race', id from public.sessions where title = 'M81 Del Race'
  union all
  select 'del_cfg', id from public.race_session_configs where session_id = (select id from public.sessions where title = 'M81 Del Race');

select lives_ok(
  $$delete from auth.users where id = 'e8000001-0000-0000-0000-000000000007'$$,
  'deleting organizer account cascades sessions cleanly without breaking on race_session_configs FK or immutability trigger'
);
select is((select count(*)::int from public.sessions where id = (select id from m81_ids where k='del_race')), 0, 'deleted organizer session was cascade-deleted');
select is((select session_id from public.race_session_configs where id = (select id from m81_ids where k='del_cfg')), null, 'race_session_configs.session_id was set to NULL on organizer deletion');
select is((select track_name from public.race_session_configs where id = (select id from m81_ids where k='del_cfg')), 'M81 Mutated Track Name', 'immutable snapshot row survives organizer account deletion');
select throws_ok(
  $$update public.race_session_configs set session_id = (select id from m81_ids where k='ride') where id = (select id from m81_ids where k='del_cfg')$$,
  '23514', null, 'nulled session_id on snapshot cannot later be repointed'
);

select * from finish();
rollback;
