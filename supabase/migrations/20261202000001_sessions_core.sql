-- Phase 5 / M1: database core for sessions and approved venues.
-- Public read RPCs, route linkage and expiry arrive in M2. Join requests (Phase 6) are out of scope.
create type public.session_category as enum ('track_session', 'drag_event', 'meet_up', 'convoy', 'track_day', 'community_event');
create type public.session_status as enum ('draft', 'published', 'open', 'full', 'in_progress', 'completed', 'cancelled', 'expired');
create type public.venue_verification as enum ('pending', 'verified', 'suspended');

-- RIDE / COMPETE is a derived grouping, not stored.
create function public.session_group(c public.session_category) returns text language sql immutable set search_path = '' as $$
  select case when c in ('track_session', 'drag_event', 'track_day') then 'compete' else 'ride' end
$$;
-- Public-location grid per category, in degrees (0.05 is about 5.5 km). Reviewed here; changed by migration.
create function public.coarse_grid_deg(c public.session_category) returns double precision language sql immutable set search_path = '' as $$
  select 0.05::double precision
$$;
-- Snaps a point to the CENTER of its grid cell. Deterministic, so repeated queries cannot be averaged back to the real point.
create function public.snap_to_grid(p extensions.geography, step double precision) returns extensions.geography language sql immutable set search_path = '' as $$
  select extensions.st_setsrid(extensions.st_makepoint(
    floor(extensions.st_x(p::extensions.geometry) / step) * step + step / 2,
    floor(extensions.st_y(p::extensions.geometry) / step) * step + step / 2), 4326)::extensions.geography
$$;

-- ------------------------------------------------------------------ approved venues
-- Created and verified only by administrators (service role or the admin-only functions below). No client write path exists.
create table public.approved_venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  operator_name text not null,
  operator_contact text,
  location extensions.geography(Point, 4326) not null,
  province text not null,
  permitted_event_types public.session_category[] not null default '{}',
  is_closed_course boolean not null default false,
  authorization_evidence_path text,
  verification_status public.venue_verification not null default 'pending',
  last_verified_at timestamptz,
  verified_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint venues_name_length check (char_length(name) between 1 and 120),
  constraint venues_operator_length check (char_length(operator_name) between 1 and 120),
  -- competition categories can only be permitted at a closed course
  constraint venues_compete_needs_closed_course check (is_closed_course or not (permitted_event_types && array['track_session', 'drag_event', 'track_day']::public.session_category[])),
  -- a verified venue carries evidence, a date and a named verifier
  constraint venues_verified_is_documented check (verification_status <> 'verified' or (authorization_evidence_path is not null and last_verified_at is not null and verified_by is not null))
);
create index venues_location_gix on public.approved_venues using gist (location);
create trigger venues_set_updated_at before update on public.approved_venues for each row execute function public.set_updated_at();

-- Verification must be attributed to an administrator profile; the verifier is never client-supplied.
create function public.venues_verifier_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.verification_status = 'verified' and not exists (select 1 from public.profiles where id = new.verified_by and role = 'admin') then
    raise exception 'venue verification must be attributed to an administrator' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger venues_verifier before insert or update on public.approved_venues for each row execute function public.venues_verifier_guard();

alter table public.approved_venues enable row level security;
revoke all on public.approved_venues from anon, authenticated;
grant select (id, name, province, location, permitted_event_types, is_closed_course, verification_status) on public.approved_venues to anon, authenticated; -- no operator contact, no evidence path
create policy venues_select_verified on public.approved_venues for select to anon, authenticated using (verification_status = 'verified');
insert into storage.buckets (id, name, public) values ('venue-evidence', 'venue-evidence', false) on conflict (id) do nothing; -- no policies: service role only

create function public.verify_venue(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then raise exception 'administrator only' using errcode = '42501'; end if;
  update public.approved_venues set verification_status = 'verified', verified_by = auth.uid(), last_verified_at = now() where id = p_id;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
end $$;
create function public.suspend_venue(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then raise exception 'administrator only' using errcode = '42501'; end if;
  update public.approved_venues set verification_status = 'suspended' where id = p_id;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
end $$;
revoke all on function public.verify_venue(uuid), public.suspend_venue(uuid) from public, anon;
grant execute on function public.verify_venue(uuid), public.suspend_venue(uuid) to authenticated;

-- ------------------------------------------------------------------ sessions
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null,
  description text,
  category public.session_category not null,
  vehicle_kind public.vehicle_kind, -- null means any
  status public.session_status not null default 'draft',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  capacity integer not null,
  requirements text,
  venue_id uuid references public.approved_venues (id),
  meeting_point extensions.geography(Point, 4326), -- precise: never exposed publicly
  public_location extensions.geography(Point, 4326) not null, -- derived by trigger, never client-supplied
  location_visibility text not null default 'coarse',
  area_label text,
  destination_label text,
  residential_confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sessions_title_length check (char_length(title) between 1 and 80),
  constraint sessions_description_length check (description is null or char_length(description) <= 2000),
  constraint sessions_requirements_length check (requirements is null or char_length(requirements) <= 500),
  constraint sessions_capacity_range check (capacity between 2 and 500),
  constraint sessions_time_order check (ends_at > starts_at),
  constraint sessions_max_duration check (ends_at - starts_at <= interval '14 days'),
  constraint sessions_label_lengths check ((area_label is null or char_length(area_label) <= 60) and (destination_label is null or char_length(destination_label) <= 60)),
  constraint sessions_visibility_values check (location_visibility in ('coarse', 'exact')),
  constraint sessions_exact_only_community check (location_visibility = 'coarse' or category = 'community_event'),
  constraint sessions_destination_only_convoy check (destination_label is null or category = 'convoy'),
  constraint sessions_location_present check (venue_id is not null or meeting_point is not null),
  constraint sessions_residential_confirmed check (venue_id is not null or residential_confirmed),
  constraint sessions_meeting_point_in_indonesia check (meeting_point is null or extensions.st_within(meeting_point::extensions.geometry, extensions.st_makeenvelope(94.5, -11.5, 141.5, 6.5, 4326)))
);
create index sessions_organizer_idx on public.sessions (organizer_id);
create index sessions_public_location_gix on public.sessions using gist (public_location);
create index sessions_status_starts_idx on public.sessions (status, starts_at);
create trigger sessions_set_updated_at before update on public.sessions for each row execute function public.set_updated_at();

-- The state machine's single source of truth (the UI mirrors it).
create function public.session_transition_allowed(f public.session_status, t public.session_status) returns boolean language sql immutable set search_path = '' as $$
  select case
    when f in ('completed', 'cancelled', 'expired') then false
    when t in ('cancelled', 'expired') then true
    else (f, t) in (('draft', 'published'), ('published', 'open'), ('published', 'in_progress'), ('open', 'full'), ('full', 'open'), ('open', 'in_progress'), ('full', 'in_progress'), ('in_progress', 'completed'))
  end
$$;

create function public.sessions_before_insert() returns trigger language plpgsql set search_path = '' as $$
declare v_closed boolean; v_types public.session_category[]; v_loc extensions.geography;
begin
  if new.starts_at <= now() then raise exception 'session must start in the future' using errcode = '23514'; end if;
  if new.venue_id is not null then
    select is_closed_course, permitted_event_types, location into v_closed, v_types, v_loc
      from public.approved_venues where id = new.venue_id and verification_status = 'verified';
    if not found then raise exception 'venue is not verified' using errcode = '23514'; end if;
    if public.session_group(new.category) = 'compete' and not (v_closed and new.category = any (v_types)) then
      raise exception 'venue is not an approved closed course for this category' using errcode = '23514';
    end if;
    new.public_location := v_loc;
  elsif public.session_group(new.category) = 'compete' then
    raise exception 'this category requires an approved, verified venue' using errcode = '23514';
  elsif new.location_visibility = 'exact' then
    new.public_location := new.meeting_point;
  else
    new.public_location := public.snap_to_grid(new.meeting_point, public.coarse_grid_deg(new.category));
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.organizer_id::text, 0)); -- serialize the cap check per organizer
  if (select count(*) from public.sessions where organizer_id = new.organizer_id and status in ('draft', 'published', 'open', 'full', 'in_progress')) >= 10 then
    raise exception 'active session limit reached' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger sessions_ins before insert on public.sessions for each row execute function public.sessions_before_insert();

create function public.sessions_before_update() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if not public.session_transition_allowed(old.status, new.status) then
      raise exception 'illegal status change % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'published' then
      if new.starts_at <= now() then raise exception 'cannot publish a session that already started' using errcode = '23514'; end if;
      if new.venue_id is not null then -- the venue must still be approved at publish time
        perform 1 from public.approved_venues where id = new.venue_id and verification_status = 'verified'
          and (public.session_group(new.category) <> 'compete' or (is_closed_course and new.category = any (permitted_event_types)));
        if not found then raise exception 'venue is no longer approved for this session' using errcode = '23514'; end if;
      end if;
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
create trigger sessions_upd before update on public.sessions for each row execute function public.sessions_before_update();

alter table public.sessions enable row level security;
revoke all on public.sessions from anon, authenticated;
grant select, delete on public.sessions to authenticated;
grant insert (title, description, category, vehicle_kind, starts_at, ends_at, capacity, requirements, venue_id, meeting_point, location_visibility, area_label, destination_label, residential_confirmed) on public.sessions to authenticated;
grant update (title, description, requirements, vehicle_kind, starts_at, ends_at, capacity, area_label, destination_label) on public.sessions to authenticated;
create policy sessions_select_own on public.sessions for select to authenticated using (organizer_id = auth.uid());
create policy sessions_insert_own on public.sessions for insert to authenticated with check (organizer_id = auth.uid());
create policy sessions_update_own on public.sessions for update to authenticated using (organizer_id = auth.uid()) with check (organizer_id = auth.uid());
create policy sessions_delete_own_draft on public.sessions for delete to authenticated using (organizer_id = auth.uid() and status = 'draft');

-- Organizer-driven moves only. open<->full is reserved for the Phase 6 approval logic, expiry for the Phase 9 job.
create function public.transition_session(p_id uuid, p_to public.session_status) returns public.session_status
language plpgsql security definer set search_path = '' as $$
declare s public.sessions;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select * into s from public.sessions where id = p_id and organizer_id = auth.uid() for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if p_to in ('full', 'expired') or (s.status = 'full' and p_to = 'open') then raise exception 'this change is system-only' using errcode = '23514'; end if;
  update public.sessions set status = p_to where id = p_id; -- the trigger enforces the state machine
  return p_to;
end $$;
revoke all on function public.transition_session(uuid, public.session_status) from public, anon;
grant execute on function public.transition_session(uuid, public.session_status) to authenticated;
