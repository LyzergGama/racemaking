-- Phase 5 / M2, patch 4: session expiry (ADR 0009 D6; owner decision Q5, 2 Dec 2026).
-- Forward-only. Scheduling is Phase 9; until then an operator can run this by hand with the service role.
--
-- expire_sessions(p_limit) moves sessions to 'expired' and returns how many it changed:
--   draft, published, open, full : ends_at is in the past.
--   in_progress                  : ends_at is more than 24 hours in the past (abandoned). Nothing inside the grace period is touched.
--   completed, cancelled, expired: never touched.
-- Authorization: execute is revoked from public, anon and authenticated and granted to service_role only. Clients still cannot
-- expire a session: transition_session keeps 'expired' system-only (M1, unchanged).
-- The change is an ordinary UPDATE, so the M1 triggers still run (the state machine allows any non-terminal status -> expired).
-- Bounded and consistently locked: at most p_limit rows (1 to 1000, default 500) per call, oldest ends_at first, locked in that
-- fixed order with SKIP LOCKED, so two overlapping runs or a concurrent organizer edit never wait on each other or deadlock.
-- Rows skipped because they were locked are picked up by the next call. Idempotent: a second call finds nothing left.
-- Effect on capacity: expired sessions no longer count toward the 10 active-session limit, so an abandoned in_progress session
-- releases its organizer's slot once it is expired.
create function public.expire_sessions(p_limit integer default 500) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_changed integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'p_limit must be between 1 and 1000' using errcode = '22023';
  end if;
  with picked as (
    select id from public.sessions
     where (status in ('draft', 'published', 'open', 'full') and ends_at < now())
        or (status = 'in_progress' and ends_at < now() - interval '24 hours')
     order by ends_at, id
     limit p_limit
       for update skip locked
  )
  update public.sessions s set status = 'expired' from picked where s.id = picked.id;
  get diagnostics v_changed = row_count;
  return v_changed;
end $$;

-- Explicit grants: Supabase default privileges would otherwise grant execute to every role.
revoke all on function public.expire_sessions(integer) from public, anon, authenticated;
grant execute on function public.expire_sessions(integer) to service_role;
