-- Phase 5 / M2 follow-up (audit finding L-A): make the unlink_route status rule an explicit allow-list that fails closed.
-- Forward-only. 20261203000003 is not edited; this replaces the function again.
-- 20261203000003 blocked only one status (in_progress). That fails OPEN: a session status added to the enum later would be unlinkable
-- by default. The rule is now the reverse: unlinking is allowed ONLY for the seven statuses listed below, so in_progress and any status
-- that does not exist yet are rejected until someone adds them here on purpose.
-- Allowed:  draft, published, open, full (as in 20261202000003) and completed, cancelled, expired (owner instruction, 3 Dec 2026).
-- Rejected: in_progress, any future status, and a missing session row (null status).
-- Behavior for every existing status is identical to 20261203000003. Everything else is unchanged from 20261202000003: ownership checks
-- (route matched on owner_id = auth.uid(), P0002 'route not found' for anyone else), lock order (session FOR SHARE, then route FOR UPDATE,
-- re-check and retry up to 3 times), SECURITY DEFINER, empty search_path, the error code and message, and no column grant on routes.session_id.
-- Linking (link_route_to_session and the routes_session_link trigger) is not touched: it is still limited to draft, published, open and full.
create or replace function public.unlink_route(p_route_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_seen uuid; v_locked uuid; v_status public.session_status; v_try integer;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  for v_try in 1..3 loop
    select session_id into v_seen from public.routes where id = p_route_id and owner_id = auth.uid();
    if not found then raise exception 'route not found' using errcode = 'P0002'; end if;
    if v_seen is null then return; end if; -- not linked: nothing to do
    select status into v_status from public.sessions where id = v_seen for share;
    select session_id into v_locked from public.routes where id = p_route_id and owner_id = auth.uid() for update;
    if not found then raise exception 'route not found' using errcode = 'P0002'; end if;
    if v_locked is null then return; end if; -- unlinked (or its session deleted) in the meantime
    if v_locked is distinct from v_seen then continue; end if; -- relinked in the meantime: try again with the new session
    -- Explicit allow-list (fails closed). A null status (missing row) and every status not listed are rejected.
    if v_status is null or v_status not in ('draft', 'published', 'open', 'full', 'completed', 'cancelled', 'expired') then
      raise exception 'session status does not allow unlinking a route' using errcode = '23514';
    end if;
    update public.routes set session_id = null where id = p_route_id;
    return;
  end loop;
  raise exception 'route link changed concurrently; try again' using errcode = '40001';
end $$;

-- Explicit grants (restated; CREATE OR REPLACE keeps them).
revoke all on function public.unlink_route(uuid) from public, anon;
grant execute on function public.unlink_route(uuid) to authenticated;
