#!/usr/bin/env bash
# Phase 6 / M1: real multi-connection race tests for join approvals. pgTAP runs in ONE transaction, so it cannot prove concurrency;
# this script opens many psql connections that run at the same instant (held back by an advisory-lock barrier) and checks the invariants afterwards.
#
# USAGE:  PGURL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' supabase/tests/concurrency/join_capacity_race.sh
# It COMMITS its own fixture rows (ids starting 'cc'), and deletes exactly those rows when it ends, even on failure.
# It never resets, truncates or drops anything. Run it against a local or test database only. Requires psql.
set -u
: "${PGURL:?set PGURL to the database connection string}"
P=(psql "$PGURL" -X -q -At -v ON_ERROR_STOP=1)
ORG='cc000000-0000-0000-0000-0000000000a0'
U() { printf 'cc000000-0000-0000-0000-0000000000%02x' "$1"; }   # requester number -> uuid
S() { printf 'cc100000-0000-0000-0000-0000000000%02x' "$1"; }   # session number -> uuid
FAILS=0; N=0
ok() { N=$((N+1)); if [ "$2" = "1" ]; then echo "ok $N - $1"; else echo "not ok $N - $1"; FAILS=$((FAILS+1)); fi; }
q() { "${P[@]}" -c "$1"; }
cleanup() { "${P[@]}" -c "delete from auth.users where id::text like 'cc000000-%'" >/dev/null 2>&1; }
trap cleanup EXIT
cleanup

# --------------------------------------------------------------------- fixtures (committed)
"${P[@]}" >/dev/null <<SQL
insert into auth.users (id, raw_user_meta_data) values ('$ORG', '{"username":"race_org"}');
insert into auth.users (id, raw_user_meta_data) select ('cc000000-0000-0000-0000-0000000000' || lpad(to_hex(g), 2, '0'))::uuid, jsonb_build_object('username', 'race_u' || g) from generate_series(1, 12) g;
insert into public.sessions (id, organizer_id, title, category, status, starts_at, ends_at, capacity, meeting_point, residential_confirmed)
 select ('cc100000-0000-0000-0000-0000000000' || lpad(to_hex(g), 2, '0'))::uuid, '$ORG', 'race ' || g, 'meet_up', 'open',
        now() + interval '2 days', now() + interval '2 days 5 hours', case when g = 1 then 2 when g = 5 then 3 else 3 end, 'SRID=4326;POINT(106.8456 -6.2088)', true
   from generate_series(1, 6) g;
SQL

# Runs one RPC call as <user> after the barrier opens. Output: "OK" or the error text, one line per call.
worker() { # worker <user-uuid> <sql>
  "${P[@]}" -v ON_ERROR_STOP=0 2>&1 <<SQL | tr '\n' ' ' | sed 's/psql:<stdin>:[0-9]*: //g'
select pg_advisory_lock_shared(424242);
set role authenticated;
select set_config('request.jwt.claim.sub', '$1', false);
$2
SQL
  echo
}
# Holds the barrier, starts all workers (each blocks on the shared lock), then releases them together.
race() { # race <outfile> <worker-spec>...   each spec is "uuid|sql"
  local out="$1"; shift; : > "$out"
  ( "${P[@]}" -c "select pg_advisory_lock(424242); select pg_sleep(2); select pg_advisory_unlock(424242)" >/dev/null ) &
  sleep 0.5
  local pids=() spec
  for spec in "$@"; do ( worker "${spec%%|*}" "${spec#*|}" >> "$out" ) & pids+=($!); done
  wait
}

# --------------------------------------------------------------------- 1. six concurrent approvals, capacity 2
SID=$(S 1)
for i in 1 2 3 4 5 6; do q "insert into public.session_join_requests (session_id, requester_id) values ('$SID', '$(U $i)')" >/dev/null; done
specs=(); for i in 1 2 3 4 5 6; do R=$(q "select id from public.session_join_requests where session_id='$SID' and requester_id='$(U $i)'"); specs+=("$ORG|select public.approve_join_request('$R');"); done
race /tmp/race1.out "${specs[@]}"
ok "capacity race: exactly 2 of 6 concurrent approvals succeed" $([ "$(q "select count(*) from public.session_participants where session_id='$SID' and status='active'")" = "2" ] && echo 1 || echo 0)
ok "capacity race: the other 4 fail with 'session is full' or 'not accepting approvals'" $([ "$(grep -o -E 'session is full|not accepting approvals' /tmp/race1.out | wc -l | tr -d ' ')" = "4" ] && echo 1 || echo 0)
ok "capacity race: the session is full" $([ "$(q "select status from public.sessions where id='$SID'")" = "full" ] && echo 1 || echo 0)
ok "capacity race: exactly 2 requests approved, 4 still pending" $([ "$(q "select count(*) filter (where status='approved') || '/' || count(*) filter (where status='pending') from public.session_join_requests where session_id='$SID'")" = "2/4" ] && echo 1 || echo 0)

# --------------------------------------------------------------------- 2. the SAME request approved twice at once
SID=$(S 2); q "insert into public.session_join_requests (session_id, requester_id) values ('$SID', '$(U 1)')" >/dev/null
R=$(q "select id from public.session_join_requests where session_id='$SID'")
race /tmp/race2.out "$ORG|select public.approve_join_request('$R');" "$ORG|select public.approve_join_request('$R');" "$ORG|select public.approve_join_request('$R');"
ok "double approval: exactly one membership row" $([ "$(q "select count(*) from public.session_participants where session_id='$SID'")" = "1" ] && echo 1 || echo 0)
ok "double approval: the losers get 'request is not pending'" $([ "$(grep -o 'request is not pending' /tmp/race2.out | wc -l | tr -d ' ')" = "2" ] && echo 1 || echo 0)

# --------------------------------------------------------------------- 3. approval against withdrawal of the same request
ap=0; wd=0; bad=0
SID=$(S 3)
for round in 1 2 3 4 5 6; do
  q "insert into public.session_join_requests (session_id, requester_id) values ('$SID', '$(U $round)')" >/dev/null
  R=$(q "select id from public.session_join_requests where session_id='$SID' and requester_id='$(U $round)' and status='pending'")
  race /tmp/race3.out "$ORG|select public.approve_join_request('$R');" "$(U $round)|select public.withdraw_join_request('$R');"
  st=$(q "select status from public.session_join_requests where id='$R'"); has=$(q "select count(*) from public.session_participants where request_id='$R'")
  if [ "$st" = "approved" ] && [ "$has" = "1" ]; then ap=$((ap+1)); elif [ "$st" = "withdrawn" ] && [ "$has" = "0" ]; then wd=$((wd+1)); else bad=$((bad+1)); fi
  q "update public.session_participants set status='left', ended_at=now() where request_id='$R'" >/dev/null 2>&1   # free the seat for the next round
done
echo "# approve vs withdraw: approved=$ap withdrawn=$wd torn=$bad"
ok "approve vs withdraw (6 rounds): every outcome is consistent (approved+member or withdrawn+no member), none torn" $([ "$bad" = "0" ] && echo 1 || echo 0)

# --------------------------------------------------------------------- 4. organizer starts the session while approvals run
SID=$(S 4)
q "update public.sessions set starts_at = now() + interval '1 hour', ends_at = now() + interval '5 hours' where id='$SID'" >/dev/null
for i in 1 2 3; do q "insert into public.session_join_requests (session_id, requester_id) values ('$SID', '$(U $i)')" >/dev/null; done
specs=("$ORG|select public.transition_session('$SID', 'in_progress');"); for i in 1 2 3; do R=$(q "select id from public.session_join_requests where session_id='$SID' and requester_id='$(U $i)'"); specs+=("$ORG|select public.approve_join_request('$R');"); done
race /tmp/race4.out "${specs[@]}"
# M4 (ADR 0017): an approval that wins the race leaves an unverified rider, so that start is refused. Never started with one unverified:
ok "start vs approvals: never in progress with an unverified participant" $([ "$(q "select count(*) from public.sessions s join public.session_participants p on p.session_id=s.id and p.status='active' where s.id='$SID' and s.status='in_progress' and not exists (select 1 from public.session_arrivals a where a.participant_id=p.id)")" = "0" ] && echo 1 || echo 0)
# If it was refused, the organizer verifies everyone admitted and starts again.
if [ "$(q "select status from public.sessions where id='$SID'")" != "in_progress" ]; then
  q "insert into public.session_arrivals (participant_id, session_id, method, verified_by) select id, session_id, 'manual', '$ORG' from public.session_participants where session_id='$SID' and status='active'" >/dev/null
  "${P[@]}" -c "set role authenticated; select set_config('request.jwt.claim.sub','$ORG',false); select public.transition_session('$SID', 'in_progress');" >/dev/null
fi
ok "start vs approvals: the session is in progress" $([ "$(q "select status from public.sessions where id='$SID'")" = "in_progress" ] && echo 1 || echo 0)
ok "start vs approvals: no request is left pending" $([ "$(q "select count(*) from public.session_join_requests where session_id='$SID' and status='pending'")" = "0" ] && echo 1 || echo 0)
ok "start vs approvals: every membership has an approved request, every approved request has a membership" $([ "$(q "select (select count(*) from public.session_participants p join public.session_join_requests r on r.id = p.request_id where p.session_id='$SID' and r.status <> 'approved') + (select count(*) from public.session_join_requests r where r.session_id='$SID' and r.status='approved' and not exists (select 1 from public.session_participants p where p.request_id = r.id))")" = "0" ] && echo 1 || echo 0)

# --------------------------------------------------------------------- 5. removal and approval at once on a full session (cap 3)
SID=$(S 5)
for i in 1 2 3 4 5 6; do q "insert into public.session_join_requests (session_id, requester_id) values ('$SID', '$(U $i)')" >/dev/null; done
for i in 1 2 3; do R=$(q "select id from public.session_join_requests where session_id='$SID' and requester_id='$(U $i)'"); "${P[@]}" -c "set role authenticated; select set_config('request.jwt.claim.sub','$ORG',false); select public.approve_join_request('$R');" >/dev/null; done
specs=()
P1=$(q "select id from public.session_participants where session_id='$SID' and user_id='$(U 1)'")
for i in 4 5 6; do R=$(q "select id from public.session_join_requests where session_id='$SID' and requester_id='$(U $i)'"); specs+=("$ORG|select public.approve_join_request('$R');"); done
[ -n "$P1" ] && specs+=("$ORG|select public.remove_participant('$P1');")
race /tmp/race5.out "${specs[@]}"
taken=$(q "select count(*) from public.session_participants where session_id='$SID' and status='active'")
ok "removal vs approvals: never more than capacity (3) active participants" $([ "$taken" -le 3 ] && echo 1 || echo 0)
stat=$(q "select status from public.sessions where id='$SID'")
ok "removal vs approvals: status matches the live seat count (full iff 3 taken)" $([ "$([ "$taken" = "3" ] && echo full || echo open)" = "$stat" ] && echo 1 || echo 0)

# --------------------------------------------------------------------- 6. the same person requests five times at once
SID=$(S 6)
race /tmp/race6.out "$(U 7)|select public.request_to_join('$SID');" "$(U 7)|select public.request_to_join('$SID');" "$(U 7)|select public.request_to_join('$SID');" "$(U 7)|select public.request_to_join('$SID');" "$(U 7)|select public.request_to_join('$SID');"
ok "duplicate requests: exactly one pending row" $([ "$(q "select count(*) from public.session_join_requests where session_id='$SID' and requester_id='$(U 7)' and status='pending'")" = "1" ] && echo 1 || echo 0)

echo "1..$N"
[ "$FAILS" = "0" ] && echo "# all $N checks passed" || echo "# $FAILS of $N checks FAILED"
exit "$FAILS"
