-- Phase 6 / M4, patch 3: rules that hold for EVERY writer (clients, definer RPCs, service role). ADR 0017.
-- Only new triggers are added; no existing function or trigger is replaced. The "zz" names make existing guards run first.

-- Start gate. An arrival row can only exist if check-in was opened, so "no unverified active participant" covers both.
-- A session with no participants may start.
create function public.sessions_start_gate() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'in_progress' and old.status is distinct from 'in_progress' then
    if now() >= new.ends_at then raise exception 'session has ended' using errcode = '23514'; end if;
    if exists (select 1 from public.session_participants p where p.session_id = new.id and p.status = 'active'
                and not exists (select 1 from public.session_arrivals a where a.participant_id = p.id)) then
      raise exception 'not every participant has arrived' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.sessions_start_gate() from public, anon, authenticated;
create trigger sessions_zz_start_gate before update of status on public.sessions for each row execute function public.sessions_start_gate();

-- The roster is frozen once check-in opens: no new requests and no new participants.
create function public.checkin_roster_freeze() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.session_checkins where session_id = new.session_id) then
    raise exception 'check-in has opened; the participant list is closed' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.checkin_roster_freeze() from public, anon, authenticated;
create trigger join_requests_zz_freeze before insert on public.session_join_requests for each row execute function public.checkin_roster_freeze();
create trigger session_participants_zz_freeze before insert on public.session_participants for each row execute function public.checkin_roster_freeze();

-- During check-in an absent participant can be removed only after the deadline. Verified riders, leaving, and removal at other times are unchanged.
create function public.checkin_removal_gate() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.session_checkins c join public.sessions s on s.id = c.session_id
              where c.session_id = new.session_id and s.status in ('published', 'open', 'full') and now() < c.deadline)
     and not exists (select 1 from public.session_arrivals where participant_id = new.id) then
    raise exception 'an absent participant can be removed only after the arrival deadline' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.checkin_removal_gate() from public, anon, authenticated;
create trigger session_participants_zz_removal_gate before update of status on public.session_participants
  for each row when (old.status = 'active' and new.status = 'removed') execute function public.checkin_removal_gate();

-- Every removal notifies the rider, in the same transaction.
create function public.participant_removed_notify() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.session_notifications (recipient_id, session_id, kind) values (new.user_id, new.session_id, 'participant_removed');
  if exists (select 1 from public.session_checkins where session_id = new.session_id) then
    insert into public.session_checkin_audit (session_id, action, actor_id, participant_id) values (new.session_id, 'removed', auth.uid(), new.id);
  end if;
  return null;
end $$;
revoke all on function public.participant_removed_notify() from public, anon, authenticated;
create trigger session_participants_removed_notify after update of status on public.session_participants
  for each row when (old.status = 'active' and new.status = 'removed') execute function public.participant_removed_notify();
