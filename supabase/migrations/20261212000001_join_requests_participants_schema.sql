-- Phase 6 / M1, patch 1: join requests and participants (schema, RLS, integrity triggers).
-- Forward-only. No committed migration is edited; no existing table, grant or policy changes.
--
-- LOCKED DECISIONS (owner, Phase 6 M1):
--   * join requests and participants are SEPARATE tables
--   * request history is preserved: a resolved request is frozen and never deleted by a client
--   * a pending request grants no private access (access needs an ACTIVE participant row; patch 3)
--   * approval and capacity reservation are one atomic step under the session row lock (patch 2)
--   * no approvals once a session is in_progress or terminal
--   * membership revocation ends private access immediately (patch 3 reads the live row)
--
-- Clients get SELECT only (RLS-scoped, explicit columns). Every write goes through the definer RPCs of patch 2.
-- LOCK ORDER everywhere: session row first, then request row, then participant row (same order as the route link functions).

create type public.join_request_status as enum ('pending', 'approved', 'rejected', 'withdrawn', 'closed');
create type public.participant_status as enum ('active', 'removed', 'left');

-- ------------------------------------------------------------------ join requests
create table public.session_join_requests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  requester_id uuid not null references public.profiles (id) on delete cascade,
  status public.join_request_status not null default 'pending',
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint join_requests_resolved_consistent check ((status = 'pending') = (resolved_at is null))
);
-- At most one pending request per person and session. History rows (resolved) are unlimited by this index.
create unique index join_requests_one_pending on public.session_join_requests (session_id, requester_id) where status = 'pending';
create index join_requests_session_status_idx on public.session_join_requests (session_id, status);
create index join_requests_requester_idx on public.session_join_requests (requester_id, created_at desc);
create trigger join_requests_set_updated_at before update on public.session_join_requests for each row execute function public.set_updated_at();

-- ------------------------------------------------------------------ participants
create table public.session_participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid not null unique references public.session_join_requests (id), -- one membership per approved request; NO ACTION so a request cannot be deleted from under a member
  status public.participant_status not null default 'active',
  joined_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint participants_ended_consistent check ((status = 'active') = (ended_at is null))
);
-- One ACTIVE membership per person and session. Ended memberships stay as history, so a person can be re-approved later (new request, new row).
create unique index participants_one_active on public.session_participants (session_id, user_id) where status = 'active';
create index participants_session_active_idx on public.session_participants (session_id) where status = 'active';
create index participants_user_idx on public.session_participants (user_id, joined_at desc);

-- ------------------------------------------------------------------ integrity triggers (apply to EVERY writer, including the service role)
-- Requests: a person cannot request their own session, and a resolved request is frozen (history is never rewritten).
create function public.join_requests_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then raise exception 'a request starts as pending' using errcode = '23514'; end if;
    if exists (select 1 from public.sessions where id = new.session_id and organizer_id = new.requester_id) then
      raise exception 'organizers cannot join their own session' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.status <> 'pending' then raise exception 'a resolved request cannot be changed' using errcode = '23514'; end if;
  if new.session_id is distinct from old.session_id or new.requester_id is distinct from old.requester_id or new.created_at is distinct from old.created_at then
    raise exception 'a request cannot be moved to another session or person' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.join_requests_guard() from public, anon, authenticated;
create trigger join_requests_guard before insert or update on public.session_join_requests for each row execute function public.join_requests_guard();

-- Participants. INSERT: the session row is locked FOR UPDATE here too, so even a writer that bypasses the RPCs
-- cannot exceed capacity, approve into a started/ended session, or add the organizer or an unrelated requester.
create function public.session_participants_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare s record; r record;
begin
  if tg_op = 'INSERT' then
    select organizer_id, status, capacity into s from public.sessions where id = new.session_id for update;
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if new.status <> 'active' then raise exception 'a participant starts as active' using errcode = '23514'; end if;
    if s.status not in ('open', 'full') then raise exception 'session is not accepting participants' using errcode = '23514'; end if; -- never in_progress or terminal
    if new.user_id = s.organizer_id then raise exception 'organizers cannot join their own session' using errcode = '23514'; end if;
    select session_id, requester_id, status into r from public.session_join_requests where id = new.request_id;
    if not found or r.status <> 'approved' or r.session_id <> new.session_id or r.requester_id <> new.user_id then
      raise exception 'a participant needs an approved request for this session' using errcode = '23514';
    end if;
    if (select count(*) from public.session_participants where session_id = new.session_id and status = 'active') >= s.capacity then
      raise exception 'session is full' using errcode = '23514';
    end if;
    return new;
  end if;
  -- UPDATE: only active -> removed/left; everything else is frozen history.
  if old.status <> 'active' then raise exception 'ended membership cannot be changed' using errcode = '23514'; end if;
  if new.session_id is distinct from old.session_id or new.user_id is distinct from old.user_id or new.request_id is distinct from old.request_id or new.joined_at is distinct from old.joined_at then
    raise exception 'membership identity cannot be changed' using errcode = '23514';
  end if;
  if new.status = 'active' then raise exception 'an active membership can only end' using errcode = '23514'; end if;
  return new;
end $$;
revoke all on function public.session_participants_guard() from public, anon, authenticated;
create trigger session_participants_guard before insert or update on public.session_participants for each row execute function public.session_participants_guard();

-- Capacity cannot be lowered below the people already admitted (clients cannot change capacity after draft; this closes the gap for privileged writers).
create function public.sessions_capacity_participants_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.capacity < (select count(*) from public.session_participants where session_id = new.id and status = 'active') then
    raise exception 'capacity cannot be lower than the number of participants' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.sessions_capacity_participants_guard() from public, anon, authenticated;
create trigger sessions_capacity_participants_guard before update of capacity on public.sessions for each row execute function public.sessions_capacity_participants_guard();

-- Once a session starts or ends, undecided requests can no longer be approved: close them (history is kept).
-- Runs for every writer of sessions.status, including transition_session, expire_sessions and the approval functions.
create function public.sessions_close_pending_requests() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('in_progress', 'completed', 'cancelled', 'expired') and new.status is distinct from old.status then
    update public.session_join_requests set status = 'closed', resolved_at = now() where session_id = new.id and status = 'pending';
  end if;
  return null;
end $$;
revoke all on function public.sessions_close_pending_requests() from public, anon, authenticated;
create trigger sessions_close_pending_requests after update of status on public.sessions for each row execute function public.sessions_close_pending_requests();

-- ------------------------------------------------------------------ RLS and grants: read-only for clients
alter table public.session_join_requests enable row level security;
alter table public.session_participants enable row level security;
revoke all on public.session_join_requests, public.session_participants from anon, authenticated;
grant select (id, session_id, requester_id, status, resolved_at, created_at) on public.session_join_requests to authenticated;
grant select (id, session_id, user_id, request_id, status, joined_at, ended_at) on public.session_participants to authenticated;
-- A person sees their own rows; the organizer sees the rows of their own sessions (sessions RLS makes the subquery organizer-only).
create policy join_requests_select on public.session_join_requests for select to authenticated
  using (requester_id = auth.uid() or exists (select 1 from public.sessions s where s.id = session_id and s.organizer_id = auth.uid()));
create policy participants_select on public.session_participants for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.sessions s where s.id = session_id and s.organizer_id = auth.uid()));
-- Participants cannot see each other: there is no participant-to-participant read path.
