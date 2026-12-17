#!/usr/bin/env bash
# Phase 6 / M4: multi-connection races for arrival verification and the start gate.
# USAGE:  PGURL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' supabase/tests/concurrency/arrival_race.sh
# COMMITS its own fixtures (ids starting 'ca') and deletes exactly those rows when it ends. Run against a disposable database. Requires psql.
set -u
: "${PGURL:?set PGURL to the database connection string}"
P=(psql "$PGURL" -X -q -At -v ON_ERROR_STOP=1)
ORG='ca000000-0000-0000-0000-0000000000a0'
U() { printf 'ca000000-0000-0000-0000-0000000000%02x' "$1"; }
S() { printf 'ca100000-0000-0000-0000-0000000000%02x' "$1"; }
FAILS=0; N=0
ok() { N=$((N+1)); if [ "$2" = "1" ]; then echo "ok $N - $1"; else echo "not ok $N - $1"; FAILS=$((FAILS+1)); fi; }
q() { "${P[@]}" -c "$1"; }
cleanup() { "${P[@]}" -c "delete from auth.users where id::text like 'ca000000-%'" >/dev/null 2>&1; }
trap cleanup EXIT
cleanup

# Runs one RPC call as <user> after the barrier opens. Output: "OK" or the error text, one line per call.
worker() { # worker <user-uuid> <sql>
  "${P[@]}" -v ON_ERROR_STOP=0 2>&1 <<SQL | tr '\n' ' ' | sed 's/psql:<stdin>:[0-9]*: //g'
select pg_advisory_lock_shared(434343);
set role authenticated;
select set_config('request.jwt.claim.sub', '$1', false);
$2
SQL
  echo
}
# Holds the barrier, starts all workers (each blocks on the shared lock), then releases them together.
race() { # race <outfile> <worker-spec>...   each spec is "uuid|sql"
  local out="$1"; shift; : > "$out"
  ( "${P[@]}" -c "select pg_advisory_lock(434343); select pg_sleep(2); select pg_advisory_unlock(434343)" >/dev/null ) &
  sleep 0.5
  local pids=() spec
  for spec in "$@"; do ( worker "${spec%%|*}" "${spec#*|}" >> "$out" ) & pids+=($!); done
  wait
}


# --------------------------------------------------------------------- fixtures (committed): 8 sessions, 3 riders each
"${P[@]}" >/dev/null <<SQL
insert into auth.users (id, raw_user_meta_data) values ('$ORG', '{"username":"arr_org"}');
insert into auth.users (id, raw_user_meta_data) select ('ca000000-0000-0000-0000-0000000000' || lpad(to_hex(g), 2, '0'))::uuid, jsonb_build_object('username', 'arr_u' || g) from generate_series(1, 4) g;
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
 select ('ca100000-0000-0000-0000-0000000000' || lpad(to_hex(g), 2, '0'))::uuid, '$ORG', 'arrival race ' || g, 'meet_up', 'open',
        now() + interval '1 hour', now() + interval '5 hours', 10, 'SRID=4326;POINT(106.8 -6.2)', true from generate_series(1, 8) g;
do \$\$ declare s int; u int; r uuid; sid uuid; uid uuid; begin
  for s in 1..8 loop for u in 1..3 loop
    r := gen_random_uuid(); sid := ('ca100000-0000-0000-0000-0000000000' || lpad(to_hex(s), 2, '0'))::uuid; uid := ('ca000000-0000-0000-0000-0000000000' || lpad(to_hex(u), 2, '0'))::uuid;
    insert into public.session_join_requests (id, session_id, requester_id) values (r, sid, uid);
    update public.session_join_requests set status='approved', resolved_at=now() where id=r;
    insert into public.session_participants (session_id, user_id, request_id) values (sid, uid, r);
  end loop; end loop;
end \$\$;
SQL
as_org() { "${P[@]}" -c "set role authenticated" -c "select set_config('request.jwt.claim.sub','$ORG',false)" -c "$1" >/dev/null; }
P_() { q "select id from public.session_participants where session_id='$1' and user_id='$(U $2)'"; }
open_checkin() { as_org "select public.open_check_in('$1')"; }
expire_deadline() { q "update public.session_checkins set deadline = now() - interval '1 minute' where session_id='$1'" >/dev/null; }
verify() { as_org "select public.verify_arrival_manual('$(P_ $1 $2)')"; }
unverified_started() { q "select count(*) from public.sessions s join public.session_participants p on p.session_id=s.id and p.status='active' where s.id='$1' and s.status='in_progress' and not exists (select 1 from public.session_arrivals a where a.participant_id=p.id)"; }
yes() { [ "$1" = "$2" ] && echo 1 || echo 0; }
start() { echo "$ORG|select public.transition_session('$1', 'in_progress');"; }

# 1. opening check-in against new join requests
SID=$(S 1)
race /tmp/a1.out "$ORG|select public.open_check_in('$SID');" "$(U 4)|select public.request_to_join('$SID');"
# Transaction start times do not show lock order, so judge by outcome: the request exists exactly when it was not refused by the freeze.
rows=$(q "select count(*) from public.session_join_requests where session_id='$SID' and requester_id='$(U 4)'"); refused=$(grep -c 'participant list is closed' /tmp/a1.out)
ok "open vs request: the request exists if and only if the freeze did not refuse it" $({ [ "$rows" = 1 ] && [ "$refused" = 0 ]; } || { [ "$rows" = 0 ] && [ "$refused" = 1 ]; } && echo 1 || echo 0)
ok "open vs request: check-in opened" $(yes "$(q "select count(*) from public.session_checkins where session_id='$SID'")" 1)

# 2. start against the last manual verification
SID=$(S 2); open_checkin $SID; verify $SID 1; verify $SID 2
race /tmp/a2.out "$(start $SID)" "$ORG|select public.verify_arrival_manual('$(P_ $SID 3)');"
ok "start vs last verification: never started with an unverified rider" $(yes "$(unverified_started $SID)" 0)

# 3. start against removal of the only absent rider
SID=$(S 3); open_checkin $SID; verify $SID 1; verify $SID 2; expire_deadline $SID
race /tmp/a3.out "$(start $SID)" "$ORG|select public.remove_participant('$(P_ $SID 3)');"
ok "start vs removal: the rider is removed" $(yes "$(q "select status from public.session_participants where id='$(P_ $SID 3)'")" removed)
ok "start vs removal: never started with an unverified rider" $(yes "$(unverified_started $SID)" 0)

# 4. five extensions at once with the same expected count
SID=$(S 4); open_checkin $SID
race /tmp/a4.out "$ORG|select public.extend_arrival_deadline('$SID', 0);" "$ORG|select public.extend_arrival_deadline('$SID', 0);" "$ORG|select public.extend_arrival_deadline('$SID', 0);" "$ORG|select public.extend_arrival_deadline('$SID', 0);" "$ORG|select public.extend_arrival_deadline('$SID', 0);"
ok "parallel extensions: exactly one is spent" $(yes "$(q "select extensions_used from public.session_checkins where session_id='$SID'")" 1)
ok "parallel extensions: each absent rider notified once" $(yes "$(q "select count(*) from public.session_notifications where session_id='$SID'")" 3)

# 5. GPS check-in against removal
SID=$(S 5); open_checkin $SID; expire_deadline $SID
race /tmp/a5.out "$(U 1)|select public.check_in_gps('$SID', -6.2, 106.8, 5);" "$ORG|select public.remove_participant('$(P_ $SID 1)');"
st=$(q "select status from public.session_participants where id='$(P_ $SID 1)'"); ar=$(q "select count(*) from public.session_arrivals where participant_id='$(P_ $SID 1)'")
ok "check-in vs removal: one consistent winner (verified and kept or removed, or removed and not verified)" $({ [ "$st" = removed ] || { [ "$st" = active ] && [ "$ar" = 1 ]; }; } && echo 1 || echo 0)

# 6. the same rider checks in four times at once
SID=$(S 6); open_checkin $SID
G="$(U 1)|select public.check_in_gps('$SID', -6.2, 106.8, 5);"
race /tmp/a6.out "$G" "$G" "$G" "$G"
ok "parallel check-in: one arrival and one audit row" $(yes "$(q "select (select count(*) from public.session_arrivals where session_id='$SID') || '/' || (select count(*) from public.session_checkin_audit where session_id='$SID' and action='arrived_gps')")" 1/1)

# 7. double start
SID=$(S 7); open_checkin $SID; verify $SID 1; verify $SID 2; verify $SID 3
race /tmp/a7.out "$(start $SID)" "$(start $SID)"
ok "double start: in progress" $(yes "$(q "select status from public.sessions where id='$SID'")" in_progress)
# transition_session treats in_progress -> in_progress as a no-op (existing behaviour), so the second call is harmless rather than refused.
ok "double start: no error other than a harmless repeat" $(yes "$(grep -c ERROR /tmp/a7.out)" 0)

# 8. extension against removal after the deadline
SID=$(S 8); open_checkin $SID; expire_deadline $SID
race /tmp/a8.out "$ORG|select public.extend_arrival_deadline('$SID', 0);" "$ORG|select public.remove_participant('$(P_ $SID 1)');"
st=$(q "select status from public.session_participants where id='$(P_ $SID 1)'")
ok "extend vs removal: removed only if it ran before the extension" $({ [ "$st" = removed ] || grep -q 'only after the arrival deadline' /tmp/a8.out; } && echo 1 || echo 0)

echo "1..$N"
[ "$FAILS" = "0" ] && echo "# all $N checks passed" || echo "# $FAILS of $N checks FAILED"
exit "$FAILS"
