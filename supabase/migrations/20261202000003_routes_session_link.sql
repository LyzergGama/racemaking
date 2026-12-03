-- Phase 5 / M2, patch 1: route-to-session link (ADR 0009 D4; owner decision Q4, 2 Dec 2026).
-- Forward-only. No committed migration is edited and no M1 behavior changes.
-- Rules: a route links only to a convoy session organized by the route's owner, one route per session,
-- and linking or unlinking is allowed only while the session is draft, published, open or full.
-- Clients keep no column grant on routes.session_id; they use link_route_to_session / unlink_route.

-- Defensive cleanup before the constraints. Clients could never write session_id, so none of this should match anything.
update public.routes r set session_id = null
 where r.session_id is not null
   and not exists (select 1 from public.sessions s where s.id = r.session_id and s.category = 'convoy' and s.organizer_id = r.owner_id);
-- If several routes somehow point at one session, keep the oldest link only.
update public.routes r set session_id = null
 where r.session_id is not null
   and exists (select 1 from public.routes o where o.session_id = r.session_id and (o.created_at, o.id) < (r.created_at, r.id));

-- A user's route survives deletion of a session (ADR 0009 D4, approved).
alter table public.routes add constraint routes_session_id_fkey
  foreign key (session_id) references public.sessions (id) on delete set null;
-- One route per session (Q4). This partial unique index also serves the lookup and the ON DELETE SET NULL scan.
create unique index routes_one_per_session on public.routes (session_id) where session_id is not null;

-- Validation for every writer, including the service role: the session must exist and belong to the route's owner,
-- be a convoy, and be in a status that allows linking. A missing session and someone else's session give the same
-- error, so linking is not an existence oracle. Definer so the check does not depend on the writer's RLS visibility.
create function public.routes_session_link_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare s_category public.session_category; s_status public.session_status;
begin
  if new.session_id is null then return new; end if; -- unlinking and ON DELETE SET NULL are always allowed here
  if tg_op = 'UPDATE' and new.session_id is not distinct from old.session_id and new.owner_id is not distinct from old.owner_id then
    return new; -- unrelated edits (for example the title) keep working
  end if;
  select category, status into s_category, s_status from public.sessions where id = new.session_id and organizer_id = new.owner_id;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s_category <> 'convoy' then raise exception 'only convoy sessions can have a route' using errcode = '23514'; end if;
  if s_status not in ('draft', 'published', 'open', 'full') then raise exception 'session status does not allow linking a route' using errcode = '23514'; end if;
  return new;
end $$;
revoke all on function public.routes_session_link_guard() from public, anon, authenticated;
create trigger routes_session_link before insert or update on public.routes for each row execute function public.routes_session_link_guard();

-- Defensive: a session that has a linked route cannot change away from convoy (clients cannot change category at all;
-- this closes the gap for privileged writers).
create function public.sessions_category_link_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.category is distinct from old.category and new.category <> 'convoy'
     and exists (select 1 from public.routes where session_id = new.id) then
    raise exception 'cannot change category while a route is linked' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.sessions_category_link_guard() from public, anon, authenticated;
create trigger sessions_category_link_guard before update of category on public.sessions for each row execute function public.sessions_category_link_guard();

-- Client entry points. Definer, because clients cannot write routes.session_id; ownership of both rows is checked here
-- against auth.uid(). Someone else's row and a missing row raise the same P0002 error (as transition_session does).
-- LOCK ORDER (audit C4): session first, then route, in every function here. The ON DELETE SET NULL action of a session
-- delete locks the session row first and then updates the routes pointing at it, so taking the route lock first could deadlock.
-- A shared lock on the session also holds its status steady until this transaction ends (a status change needs a conflicting lock).
create function public.link_route_to_session(p_route_id uuid, p_session_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_current uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  perform 1 from public.sessions where id = p_session_id and organizer_id = auth.uid() for share;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  select session_id into v_current from public.routes where id = p_route_id and owner_id = auth.uid() for update;
  if not found then raise exception 'route not found' using errcode = 'P0002'; end if;
  if v_current is not distinct from p_session_id then return; end if; -- already linked to this session: nothing to do
  if v_current is not null then raise exception 'route is already linked to a session; unlink it first' using errcode = '23514'; end if;
  update public.routes set session_id = p_session_id where id = p_route_id; -- the trigger checks category and status; the unique index checks one route per session
end $$;

-- The route's current session is only known after reading the route, so the route is read without a lock, the session is
-- locked, then the route is locked and its link re-checked. If the link changed in between, start again (at most 3 attempts).
create function public.unlink_route(p_route_id uuid) returns void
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
    if v_status is null or v_status not in ('draft', 'published', 'open', 'full') then raise exception 'session status does not allow unlinking a route' using errcode = '23514'; end if;
    update public.routes set session_id = null where id = p_route_id;
    return;
  end loop;
  raise exception 'route link changed concurrently; try again' using errcode = '40001';
end $$;

-- Explicit grants: Supabase default privileges would otherwise let anon execute these.
revoke all on function public.link_route_to_session(uuid, uuid), public.unlink_route(uuid) from public, anon;
grant execute on function public.link_route_to_session(uuid, uuid), public.unlink_route(uuid) to authenticated;
