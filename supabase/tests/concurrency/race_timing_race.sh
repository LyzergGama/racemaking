#!/usr/bin/env bash
# Phase 8 / M8-2: multi-connection races for lap submission idempotency, session completion,
# participant removal, parallel run starts, and atomic start-vs-track-suspension snapshots.
# USAGE:  PGURL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' supabase/tests/concurrency/race_timing_race.sh
# COMMITS its own fixtures (ids starting 'cc80') and deletes them cleanly on exit. Run against a disposable local DB.
set -u
: "${PGURL:?set PGURL to the database connection string}"
P=(psql "$PGURL" -X -q -At -v ON_ERROR_STOP=1)
ADMIN='cc800000-0000-0000-0000-000000000001'
ORG='cc800000-0000-0000-0000-000000000002'
U1='cc800000-0000-0000-0000-000000000003'
U2='cc800000-0000-0000-0000-000000000004'
U3='cc800000-0000-0000-0000-000000000005'
FAILS=0; N=0
ok() { N=$((N+1)); if [ "$2" = "1" ]; then echo "ok $N - $1"; else echo "not ok $N - $1"; FAILS=$((FAILS+1)); fi; }
q() { "${P[@]}" -c "$1"; }
yes() { [ "$1" = "$2" ] && echo 1 || echo 0; }

cleanup() {
  "${P[@]}" >/dev/null 2>&1 <<SQL
delete from public.race_runs where user_id::text like 'cc800000-%';
delete from public.sessions where organizer_id::text like 'cc800000-%';
alter table public.race_lap_audit disable trigger race_lap_audit_append_only;
delete from public.race_lap_audit where config_id in (select id from public.race_session_configs where venue_name = 'CC80 Race Venue');
alter table public.race_lap_audit enable trigger race_lap_audit_append_only;
alter table public.race_session_configs disable trigger race_session_configs_immutable;
delete from public.race_session_configs where venue_name = 'CC80 Race Venue';
alter table public.race_session_configs enable trigger race_session_configs_immutable;
delete from public.approved_venues where operator_name = 'CC80 Operator';
alter table public.venue_geometry_audit disable trigger user;
delete from public.venue_geometry_audit where venue_id in (select id from public.venues where name = 'CC80 Race Venue');
alter table public.venue_geometry_audit enable trigger user;
alter table public.venue_audit disable trigger user;
delete from public.venue_audit where venue_id in (select id from public.venues where name = 'CC80 Race Venue');
alter table public.venue_audit enable trigger user;
alter table public.track_configuration_links disable trigger user;
delete from public.track_configuration_links where track_configuration_id in (select id from public.track_configurations where venue_id in (select id from public.venues where name = 'CC80 Race Venue'));
alter table public.track_configuration_links enable trigger user;
alter table public.venue_boundary_links disable trigger user;
delete from public.venue_boundary_links where boundary_id in (select id from public.venue_boundaries where venue_id in (select id from public.venues where name = 'CC80 Race Venue'));
alter table public.venue_boundary_links enable trigger user;
alter table public.venue_links disable trigger user;
delete from public.venue_links where venue_id in (select id from public.venues where name = 'CC80 Race Venue');
alter table public.venue_links enable trigger user;
delete from public.track_configurations where venue_id in (select id from public.venues where name = 'CC80 Race Venue');
delete from public.venue_boundaries where venue_id in (select id from public.venues where name = 'CC80 Race Venue');
delete from public.venues where name = 'CC80 Race Venue';
delete from auth.users where id::text like 'cc800000-%';
SQL
}
trap cleanup EXIT
cleanup

worker() { # worker <user-uuid> <sql>
  "${P[@]}" -v ON_ERROR_STOP=0 2>&1 <<SQL | tr '\n' ' ' | sed 's/psql:<stdin>:[0-9]*: //g'
select pg_advisory_lock_shared(884422);
set role authenticated;
select set_config('request.jwt.claim.sub', '$1', false);
$2
SQL
  echo
}

race() { # race <outfile> <worker-spec>...
  local out="$1"; shift; : > "$out"
  ( "${P[@]}" -c "select pg_advisory_lock(884422); select pg_sleep(1.5); select pg_advisory_unlock(884422)" >/dev/null ) &
  sleep 0.4
  local pids=() spec
  for spec in "$@"; do ( worker "${spec%%|*}" "${spec#*|}" >> "$out" ) & pids+=($!); done
  wait
}

# Build approved venue + closed-circuit track + 3 sessions
IDS=$("${P[@]}" <<SQL
insert into auth.users (id, raw_user_meta_data) values
  ('$ADMIN', '{"username":"cc80_admin"}'),
  ('$ORG',   '{"username":"cc80_org"}'),
  ('$U1',    '{"username":"cc80_u1"}'),
  ('$U2',    '{"username":"cc80_u2"}'),
  ('$U3',    '{"username":"cc80_u3"}');
update public.profiles set role = 'admin' where id = '$ADMIN';

do \$\$
declare
  v_vid uuid; v_bid uuid; v_tc uuid; v_av uuid;
  s1 uuid; s2 uuid; s3 uuid;
begin
  perform set_config('request.jwt.claim.sub', '$ADMIN', true);
  v_vid := public.admin_create_venue(jsonb_build_object('name', 'CC80 Race Venue', 'province', 'Jawa Barat'));
  perform public.admin_add_venue_link(v_vid, 'verification_source', 'https://example.org/cc80/v', 'src');
  perform public.admin_set_venue_verification(v_vid, 'verified', 'fixture');
  perform public.admin_set_venue_lifecycle(v_vid, 'under_review');
  perform public.admin_set_venue_lifecycle(v_vid, 'approved');

  v_bid := public.admin_create_venue_boundary(v_vid, '{"type":"Polygon","coordinates":[[[106.84,-6.54],[106.86,-6.54],[106.86,-6.52],[106.84,-6.52],[106.84,-6.54]]]}'::jsonb);
  perform public.admin_add_boundary_link(v_bid, 'verification_source', 'https://example.org/cc80/b', 'src');
  perform public.admin_set_boundary_verification(v_bid, 'verified', 'fixture');
  perform public.admin_set_boundary_lifecycle(v_bid, 'under_review');
  perform public.admin_set_boundary_lifecycle(v_bid, 'approved');

  v_tc := public.admin_create_track_configuration(v_vid, jsonb_build_object(
    'name', 'CC80 Circuit',
    'discipline', 'road_racing',
    'layout_kind', 'closed_circuit',
    'direction', 'counterclockwise',
    'layout', '{"type":"LineString","coordinates":[[106.845,-6.535],[106.855,-6.535],[106.855,-6.525],[106.845,-6.525],[106.845,-6.535]]}'::jsonb,
    'start_finish_line', '{"type":"LineString","coordinates":[[106.850,-6.5354],[106.850,-6.5346]]}'::jsonb
  ));
  perform public.admin_add_track_link(v_tc, 'verification_source', 'https://example.org/cc80/t', 'src');
  perform public.admin_set_track_verification(v_tc, 'verified', 'fixture');
  perform public.admin_set_track_lifecycle(v_tc, 'under_review');
  perform public.admin_set_track_lifecycle(v_tc, 'approved');

  v_av := public.admin_create_session_venue(v_vid, 'CC80 Operator', 'ev/cc80', array['track_session']::public.session_category[], 'Jawa Barat');

  perform set_config('request.jwt.claim.sub', '$ORG', true);
  insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
    values ('CC80 S1', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, v_av, v_tc) returning id into s1;
  insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
    values ('CC80 S2', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, v_av, v_tc) returning id into s2;
  insert into public.sessions (title, category, starts_at, ends_at, capacity, venue_id, track_configuration_id)
    values ('CC80 S3', 'track_session', now() + interval '1 hour', now() + interval '4 hours', 10, v_av, v_tc) returning id into s3;

  perform public.transition_session(id, 'published') from public.sessions where id in (s1, s2, s3);
  perform public.transition_session(id, 'open') from public.sessions where id in (s1, s2, s3);

  -- Admit u1, u2, u3 to s1; u1 to s2 & s3
  perform set_config('request.jwt.claim.sub', '$U1', true);
  perform public.request_to_join(s1); perform public.request_to_join(s2); perform public.request_to_join(s3);
  perform set_config('request.jwt.claim.sub', '$U2', true); perform public.request_to_join(s1);
  perform set_config('request.jwt.claim.sub', '$U3', true); perform public.request_to_join(s1);

  perform set_config('request.jwt.claim.sub', '$ORG', true);
  perform public.approve_join_request(id) from public.session_join_requests where session_id in (s1, s2, s3);
  perform public.open_check_in(s1); perform public.open_check_in(s2); perform public.open_check_in(s3);
  perform public.verify_arrival_manual(id) from public.session_participants where session_id in (s1, s2, s3);
  perform public.transition_session(s1, 'in_progress');
  perform public.transition_session(s2, 'in_progress');
  -- Keep s3 in open status for race #5 (start vs admin track suspension)
  perform set_config('request.jwt.claim.sub', '', true);
end \$\$;

select (select id from public.track_configurations where name = 'CC80 Circuit') || '|' ||
       (select id from public.sessions where title = 'CC80 S1') || '|' ||
       (select id from public.sessions where title = 'CC80 S2') || '|' ||
       (select id from public.sessions where title = 'CC80 S3');
SQL
)
IFS='|' read -r TC S1 S2 S3 <<< "$IDS"

# Backdate S1 & S2 snapshots so synthetic laps fall in window
"${P[@]}" >/dev/null <<SQL
alter table public.race_session_configs disable trigger race_session_configs_immutable;
update public.race_session_configs
   set started_at = now() - interval '15 minutes',
       session_starts_at = now() - interval '15 minutes',
       session_ends_at = now() + interval '2 hours'
 where session_id in ('$S1', '$S2');
alter table public.race_session_configs enable trigger race_session_configs_immutable;
SQL

# Start runs for U1, U2, U3 on S1 and backdate armed_at
R1=$(q "set role authenticated; select set_config('request.jwt.claim.sub','$U1',false); select public.start_race_run('$S1', null) ->> 'run_id';" | tail -n 1)
R2=$(q "set role authenticated; select set_config('request.jwt.claim.sub','$U2',false); select public.start_race_run('$S1', null) ->> 'run_id';" | tail -n 1)
R3=$(q "set role authenticated; select set_config('request.jwt.claim.sub','$U3',false); select public.start_race_run('$S1', null) ->> 'run_id';" | tail -n 1)
R2_S2=$(q "set role authenticated; select set_config('request.jwt.claim.sub','$U1',false); select public.start_race_run('$S2', null) ->> 'run_id';" | tail -n 1)
q "update public.race_runs set armed_at = now() - interval '10 minutes' where id in ('$R1','$R2','$R3','$R2_S2');" >/dev/null

make_trace() {
  local base="$1"
  local step="${2:-1000}"
  q "
with cfg as (select layout from public.race_session_configs where session_id = '$S1'),
pts as (
  select k,
         extensions.st_lineinterpolatepoint(cfg.layout,
           case
             when 0.125 - 0.004 + (k::double precision / 120.0) * 1.008 < 0 then 1.125 - 0.004 + (k::double precision / 120.0) * 1.008
             when 0.125 - 0.004 + (k::double precision / 120.0) * 1.008 >= 1 then 0.125 - 0.004 + (k::double precision / 120.0) * 1.008 - 1.0
             else 0.125 - 0.004 + (k::double precision / 120.0) * 1.008
           end
         ) as pt
  from cfg, generate_series(0, 120) as k
)
select jsonb_agg(jsonb_build_object(
  't_mono_ms', $base + k * $step,
  't_gps_ms', 1735000000000 + $base + k * $step,
  'lat', extensions.st_y(pt),
  'lng', extensions.st_x(pt),
  'acc_m', 5
) order by k)::text from pts;
"
}
TRACE=$(make_trace 10000 1000)
TRACE2=$(make_trace 20000 980)
TRACE3=$(make_trace 30000 1020)

# 1. Five parallel submit_lap_attempt calls with identical idempotency_key
IDEMP='d8000001-0000-0000-0000-000000000001'
CMD1="$U1|select public.submit_lap_attempt('$R1', '$IDEMP', '$TRACE'::jsonb) ->> 'validation_status';"
race /tmp/rt1.out "$CMD1" "$CMD1" "$CMD1" "$CMD1" "$CMD1"
ok "5 parallel identical idempotency_key submits insert exactly 1 lap row" $(yes "$(q "select count(*) from public.race_laps where run_id = '$R1' and idempotency_key = '$IDEMP'")" 1)
ok "5 parallel identical submits produce zero SQL errors" $(yes "$(grep -c ERROR /tmp/rt1.out)" 0)
ok "5 parallel identical submits record 1 lap_submitted + 4 lap_idempotent_replay audit rows" $(yes "$(q "select (select count(*) from public.race_lap_audit where run_id='$R1' and action='lap_submitted') || '/' || (select count(*) from public.race_lap_audit where run_id='$R1' and action='lap_idempotent_replay')")" 1/4)

# 2. Concurrent submit_lap_attempt vs organizer session completion (on S2)
race /tmp/rt2.out \
  "$U1|select public.submit_lap_attempt('$R2_S2', 'd8000002-0000-0000-0000-000000000001', '$TRACE'::jsonb) ->> 'validation_status';" \
  "$ORG|select public.transition_session('$S2', 'completed');"
ok "submit vs complete: session ends in completed status" $(yes "$(q "select status from public.sessions where id='$S2'")" completed)
ok "submit vs complete: pre-cutoff lap persisted cleanly without error" $(yes "$(q "select count(*) from public.race_laps where run_id='$R2_S2' and validation_status='valid'")" 1)
ok "submit vs complete: run ends in finished status (never stranded open)" $(yes "$(q "select status from public.race_runs where id='$R2_S2'")" finished)

# 3. Concurrent submit_lap_attempt vs participant removal (U2) and leave_session (U3)
P2=$(q "select id from public.session_participants where session_id='$S1' and user_id='$U2' and status='active'")
race /tmp/rt3.out \
  "$U2|select public.submit_lap_attempt('$R2', 'd8000003-0000-0000-0000-000000000001', '$TRACE2'::jsonb) ->> 'validation_status';" \
  "$ORG|select public.remove_participant('$P2');"
ok "submit vs removal: participant is removed and run is frozen" $(yes "$(q "select (select status from public.session_participants where id='$P2') || '/' || (select (frozen_at is not null)::text from public.race_runs where id='$R2')")" removed/true)
ok "submit vs removal: removed participant never appears in get_session_race_results" $(yes "$(q "set role authenticated; select set_config('request.jwt.claim.sub','$ORG',false); select coalesce(jsonb_array_length(public.get_session_race_results('$S1') -> 'results'), 0);" | tail -n 1)" 1)

race /tmp/rt3b.out \
  "$U3|select public.submit_lap_attempt('$R3', 'd8000004-0000-0000-0000-000000000001', '$TRACE3'::jsonb) ->> 'validation_status';" \
  "$U3|select public.leave_session('$S1');"
ok "submit vs leave: participant is left and run is frozen without SQL error" $({ [ "$(q "select status from public.session_participants where session_id='$S1' and user_id='$U3'")" = left ] && [ "$(q "select (frozen_at is not null)::text from public.race_runs where id='$R3'")" = true ] && [ "$(grep -c ERROR /tmp/rt3b.out)" = 0 ]; } && echo 1 || echo 0)

# 4. Five parallel start_race_run calls by U1 on S1 -> at most 1 open run remains
CMD4="$U1|select public.start_race_run('$S1', null) ->> 'run_id';"
race /tmp/rt4.out "$CMD4" "$CMD4" "$CMD4" "$CMD4" "$CMD4"
ok "5 parallel start_race_run calls leave exactly 1 open run for U1" $(yes "$(q "select count(*) from public.race_runs where session_id='$S1' and user_id='$U1' and status in ('armed','running')")" 1)
ok "5 parallel start_race_run calls create 5 new runs (total 6 including R1)" $(yes "$(q "select count(*) from public.race_runs where session_id='$S1' and user_id='$U1'")" 6)

# 5. Concurrent transition_session(in_progress) vs admin_set_track_lifecycle(suspended) on S3
race /tmp/rt5.out \
  "$ORG|select public.transition_session('$S3', 'in_progress');" \
  "$ADMIN|select public.admin_set_track_lifecycle('$TC', 'suspended', 'race test');"
s3_st=$(q "select status from public.sessions where id='$S3'")
s3_cfg=$(q "select count(*) from public.race_session_configs where session_id='$S3'")
tc_st=$(q "select lifecycle_status from public.track_configurations where id='$TC'")
ok "start vs track suspension: atomic winner (either started with snapshot OR refused without snapshot)" $({ [ "$s3_st" = in_progress ] && [ "$s3_cfg" = 1 ]; } || { [ "$s3_st" = open ] && [ "$s3_cfg" = 0 ] && [ "$tc_st" = suspended ]; } && echo 1 || echo 0)

echo "1..$N"
[ "$FAILS" = "0" ] && echo "# all $N checks passed" || echo "# $FAILS of $N checks FAILED"
exit "$FAILS"
