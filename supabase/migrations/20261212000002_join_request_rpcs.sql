-- Phase 6 / M1, patch 2: join request lifecycle RPCs. Forward-only.
-- Every function is SECURITY DEFINER with search_path = '' and checks auth.uid() itself, because clients have no write grant on the tables.
-- Someone else's row and a missing row raise the SAME P0002 error (as transition_session and the route functions do), so none of these is an existence oracle.
-- LOCK ORDER: session row, then request row, then participant row. Approval, removal and leaving take the session row FOR UPDATE,
-- which is what makes "check capacity, admit, flip open/full" one serialised step per session. Withdrawal and requesting take it FOR SHARE,
-- which holds the status steady and conflicts with approval.

-- Internal: keep sessions.status consistent with the live seat count. Caller already holds the session row lock.
-- open -> full when no seat is left; full -> open when one is free. The reopen goes through sessions_before_update, which re-checks the venue
-- and track; a removal must never fail because a venue lost its approval, so that one failure is swallowed and the session stays 'full'
-- (no approvals happen against a stale 'full' that has no free seat; with a free seat approve_join_request still admits, see below).
create function public.session_sync_seat_status(p_session_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s record; v_taken integer;
begin
  select status, capacity into s from public.sessions where id = p_session_id;
  if not found then return; end if;
  select count(*) into v_taken from public.session_participants where session_id = p_session_id and status = 'active';
  if s.status = 'open' and v_taken >= s.capacity then
    update public.sessions set status = 'full' where id = p_session_id;
  elsif s.status = 'full' and v_taken < s.capacity then
    begin
      update public.sessions set status = 'open' where id = p_session_id;
    exception when check_violation then
      null; -- the venue or track is no longer approved: revocation still succeeds, the session simply stays 'full'
    end;
  end if;
end $$;
revoke all on function public.session_sync_seat_status(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ request to join
-- Only an OPEN session accepts requests. A session that is not publicly visible (draft, started, ended) gives the same error as a missing one.
create function public.request_to_join(p_session_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare s record; v_id uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select organizer_id, status, ends_at into s from public.sessions where id = p_session_id and status in ('published', 'open', 'full') for share;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.organizer_id = auth.uid() then raise exception 'organizers cannot join their own session' using errcode = '23514'; end if;
  if s.status <> 'open' then raise exception 'session is not accepting join requests' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('join_requests:' || auth.uid()::text, 0)); -- serialise the per-person pending cap
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active') then
    raise exception 'you are already a participant' using errcode = '23514';
  end if;
  -- A decision by the organizer stands: no re-asking after a rejection or a removal. Withdrawing or leaving does not block a new request.
  if exists (select 1 from public.session_join_requests where session_id = p_session_id and requester_id = auth.uid() and status = 'rejected') then
    raise exception 'your request to join this session was declined' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'removed') then
    raise exception 'you were removed from this session' using errcode = '23514';
  end if;
  if (select count(*) from public.session_join_requests where requester_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'too many pending join requests' using errcode = '23514';
  end if;
  begin
    insert into public.session_join_requests (session_id, requester_id) values (p_session_id, auth.uid()) returning id into v_id;
  exception when unique_violation then
    raise exception 'a join request is already pending' using errcode = '23505';
  end;
  return v_id;
end $$;

create function public.withdraw_join_request(p_request_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_sid uuid; v_status public.join_request_status;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id and requester_id = auth.uid(); -- session_id never changes (guard trigger)
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  perform 1 from public.sessions where id = v_sid for share; -- conflicts with approval's FOR UPDATE: a withdrawal and an approval cannot both win
  select status into v_status from public.session_join_requests where id = p_request_id and requester_id = auth.uid() for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  if v_status <> 'pending' then raise exception 'only a pending request can be withdrawn' using errcode = '23514'; end if;
  update public.session_join_requests set status = 'withdrawn', resolved_at = now() where id = p_request_id;
end $$;

-- ------------------------------------------------------------------ organizer decisions
-- Approval = capacity check + request update + participant insert + open/full flip, all under the session row lock.
create function public.approve_join_request(p_request_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_sid uuid; s record; r record; v_taken integer; v_pid uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id;
  select organizer_id, status, capacity, ends_at into s from public.sessions where id = v_sid and organizer_id = auth.uid() for update; -- v_sid null or someone else's session: not found
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  select id, requester_id, status into r from public.session_join_requests where id = p_request_id for update;
  if r.status <> 'pending' then raise exception 'request is not pending' using errcode = '23514'; end if;
  if s.status not in ('open', 'full') then raise exception 'session is not accepting approvals' using errcode = '23514'; end if; -- draft, published, in_progress and every terminal status
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;
  select count(*) into v_taken from public.session_participants where session_id = v_sid and status = 'active';
  if v_taken >= s.capacity then raise exception 'session is full' using errcode = '23514'; end if;
  update public.session_join_requests set status = 'approved', resolved_at = now() where id = p_request_id;
  insert into public.session_participants (session_id, user_id, request_id) values (v_sid, r.requester_id, p_request_id) returning id into v_pid; -- the guard trigger re-checks capacity under the same lock
  perform public.session_sync_seat_status(v_sid);
  return v_pid;
end $$;

create function public.reject_join_request(p_request_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_sid uuid; v_status public.join_request_status;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id;
  perform 1 from public.sessions where id = v_sid and organizer_id = auth.uid() for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  select status into v_status from public.session_join_requests where id = p_request_id for update;
  if v_status <> 'pending' then raise exception 'request is not pending' using errcode = '23514'; end if;
  update public.session_join_requests set status = 'rejected', resolved_at = now() where id = p_request_id;
end $$;

-- Revocation by the organizer. Private access ends in this transaction (patch 3 reads the live participant row).
create function public.remove_participant(p_participant_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_sid uuid; s record; v_status public.participant_status;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_participants where id = p_participant_id;
  select status into s from public.sessions where id = v_sid and organizer_id = auth.uid() for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select status into v_status from public.session_participants where id = p_participant_id for update;
  if v_status <> 'active' then raise exception 'participant is not active' using errcode = '23514'; end if;
  if s.status in ('completed', 'cancelled', 'expired') then raise exception 'session has ended' using errcode = '23514'; end if;
  update public.session_participants set status = 'removed', ended_at = now() where id = p_participant_id;
  perform public.session_sync_seat_status(v_sid);
end $$;

-- A participant leaves. Same effect as a removal, except that the person may ask again later.
create function public.leave_session(p_session_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s record; v_pid uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  perform 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active';
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if; -- not a member, or no such session: same error
  select status into s from public.sessions where id = p_session_id for update;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  select id into v_pid from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active' for update;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if; -- removed in the meantime
  if s.status in ('completed', 'cancelled', 'expired') then raise exception 'session has ended' using errcode = '23514'; end if;
  update public.session_participants set status = 'left', ended_at = now() where id = v_pid;
  perform public.session_sync_seat_status(p_session_id);
end $$;

-- ------------------------------------------------------------------ the requester's own history, public-safe fields only
-- title, labels and every private field stay withheld: a pending requester has no private access. No title: it is withheld from discovery too (ADR 0009).
create function public.list_my_join_requests() returns table (
  request_id uuid, session_id uuid, request_status public.join_request_status, requested_at timestamptz, resolved_at timestamptz,
  session_category public.session_category, session_status public.session_status, starts_at timestamptz, ends_at timestamptz, participant_status public.participant_status)
language sql stable security definer set search_path = '' set row_security = off as $$
  select r.id, r.session_id, r.status, r.created_at, r.resolved_at, s.category, s.status, s.starts_at, s.ends_at, p.status
    from public.session_join_requests r
    join public.sessions s on s.id = r.session_id
    left join public.session_participants p on p.request_id = r.id
   where r.requester_id = auth.uid()
   order by r.created_at desc, r.id
   limit 100
$$;

-- Explicit grants: Supabase default privileges would otherwise let anon execute these.
revoke all on function public.request_to_join(uuid), public.withdraw_join_request(uuid), public.approve_join_request(uuid), public.reject_join_request(uuid),
  public.remove_participant(uuid), public.leave_session(uuid), public.list_my_join_requests() from public, anon;
grant execute on function public.request_to_join(uuid), public.withdraw_join_request(uuid), public.approve_join_request(uuid), public.reject_join_request(uuid),
  public.remove_participant(uuid), public.leave_session(uuid), public.list_my_join_requests() to authenticated;
