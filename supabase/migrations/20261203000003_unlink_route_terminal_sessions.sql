-- Phase 5 / M2 follow-up (review finding M-1): let an owner unlink a route from a session that has ended.
-- Forward-only. No committed migration is edited. Owner instruction of 3 Dec 2026 amends the unlink half of ADR 0009 Q4.
-- Problem: unlink_route (20261202000003) refused every status except draft, published, open and full. A route linked to a session
-- that later became expired (expire_sessions), completed or cancelled could therefore never be unlinked, and could not be linked
-- to anything else (link_route_to_session rejects a route that already has a session). Clients can delete only draft sessions, so
-- the ON DELETE SET NULL path does not help. The owner's only way out was to delete the route.
-- New rule for unlink_route: unlinking is allowed in every status EXCEPT in_progress. The route and all its data are kept.
-- Unchanged on purpose:
--   * link_route_to_session and the routes_session_link trigger: linking is still allowed only while the session is draft,
--     published, open or full, so an unlinked route can never be linked back to a terminal session.
--   * in_progress still blocks unlinking (active-session restriction).
--   * ownership: both functions still match the route on owner_id = auth.uid(); someone else's route gives P0002 'route not found'.
--   * lock order (audit C4): session FOR SHARE first, then route FOR UPDATE, with the same re-check and retry loop.
--   * clients keep no column grant on routes.session_id.
-- Only the status test changes. CREATE OR REPLACE keeps the signature, SECURITY DEFINER and the empty search_path; the grants are restated.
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
    -- Changed from 20261202000003: only an in_progress session blocks unlinking. A missing session row cannot occur here (the foreign key
    -- would have nulled session_id), so a null status is still treated as an error rather than silently allowed.
    if v_status is null or v_status = 'in_progress' then raise exception 'session status does not allow unlinking a route' using errcode = '23514'; end if;
    update public.routes set session_id = null where id = p_route_id;
    return;
  end loop;
  raise exception 'route link changed concurrently; try again' using errcode = '40001';
end $$;

-- Explicit grants (restated; CREATE OR REPLACE keeps them, but default privileges make an explicit statement safer).
revoke all on function public.unlink_route(uuid) from public, anon;
grant execute on function public.unlink_route(uuid) to authenticated;
