-- Phase 5 / M5: route and session integration. Forward-only; no committed migration is edited.
-- Category rules: convoy = exactly one route required before publishing; community_event = route optional;
-- every other category = route attachment prohibited.
-- Unchanged: link_route_to_session, unlink_route, their ownership checks, lock order (session first, then route),
-- RLS, the one-route-per-session unique index, and the absence of any client column grant on routes.session_id.

-- 1. Linking is now allowed for convoy AND community_event sessions (everything else stays prohibited, for every writer).
create or replace function public.routes_session_link_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare s_category public.session_category; s_status public.session_status;
begin
  if new.session_id is null then return new; end if; -- unlinking and ON DELETE SET NULL are always allowed here
  if tg_op = 'UPDATE' and new.session_id is not distinct from old.session_id and new.owner_id is not distinct from old.owner_id then
    return new; -- unrelated edits (for example the title) keep working
  end if;
  select category, status into s_category, s_status from public.sessions where id = new.session_id and organizer_id = new.owner_id;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s_category not in ('convoy', 'community_event') then raise exception 'this session category cannot have a route' using errcode = '23514'; end if;
  if s_status not in ('draft', 'published', 'open', 'full') then raise exception 'session status does not allow linking a route' using errcode = '23514'; end if;
  return new;
end $$;

-- A session with a linked route may only change between the two route-capable categories.
create or replace function public.sessions_category_link_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.category is distinct from old.category and new.category not in ('convoy', 'community_event')
     and exists (select 1 from public.routes where session_id = new.id) then
    raise exception 'cannot change category while a route is linked' using errcode = '23514';
  end if;
  return new;
end $$;

-- 2. Publish gate. Definer so the check does not depend on the caller's RLS visibility of routes.
create function public.session_has_route(p_session_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.routes where session_id = p_session_id)
$$;
revoke all on function public.session_has_route(uuid) from public, anon, authenticated;

-- Restates sessions_before_update from 20261202000002 with one addition: a convoy cannot be published without a linked route.
-- The unique index routes_one_per_session already guarantees "at most one", so "exists" means "exactly one".
-- Race safety: unlink_route takes the session lock (FOR SHARE) first, which conflicts with this UPDATE's row lock, so an unlink and a
-- publish serialize; whichever runs second sees the other's committed result.
create or replace function public.sessions_before_update() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if not public.session_transition_allowed(old.status, new.status) then
      raise exception 'illegal status change % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'published' and new.starts_at <= now() then raise exception 'cannot publish a session that already started' using errcode = '23514'; end if;
    if new.status = 'published' and new.category = 'convoy' and not public.session_has_route(new.id) then
      raise exception 'a convoy needs a route before it can be published' using errcode = '23514';
    end if;
    -- L1: a session can only be started shortly before its start time
    if new.status = 'in_progress' and now() < new.starts_at - interval '2 hours' then
      raise exception 'a session can start at most 2 hours before its start time' using errcode = '23514';
    end if;
    -- M2: the venue must still be approved whenever a session is (re)opened, published or started; cancelling and completing stay possible
    if new.status in ('published', 'open', 'in_progress') and new.venue_id is not null then
      perform 1 from public.approved_venues where id = new.venue_id and verification_status = 'verified'
        and (public.session_group(new.category) <> 'compete' or (is_closed_course and new.category = any (permitted_event_types)));
      if not found then raise exception 'venue is no longer approved for this session' using errcode = '23514'; end if;
    end if;
  end if;
  if current_user in ('authenticated', 'anon') then
    if new.organizer_id is distinct from old.organizer_id or new.category is distinct from old.category or new.venue_id is distinct from old.venue_id
       or new.meeting_point is distinct from old.meeting_point or new.public_location is distinct from old.public_location
       or new.location_visibility is distinct from old.location_visibility or new.residential_confirmed is distinct from old.residential_confirmed then
      raise exception 'identity, category and location cannot be changed; delete the draft and create a new one' using errcode = '23514';
    end if;
    if old.status <> 'draft' and (new.vehicle_kind is distinct from old.vehicle_kind or new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
       or new.capacity is distinct from old.capacity or new.area_label is distinct from old.area_label or new.destination_label is distinct from old.destination_label) then
      raise exception 'only the wording can change after a session leaves draft' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
