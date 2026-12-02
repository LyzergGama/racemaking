-- Phase 5 / M1 hardening (security review findings H1, M1, M2, M3, L1). Replaces behavior from 20261202000001; that file is not edited.

-- H1: exact public disclosure is only allowed for admin-approved venues, never for client-supplied coordinates.
-- Defensive backfill: re-derive the public location for any legacy exact, non-venue row.
update public.sessions set location_visibility = 'coarse', public_location = public.snap_to_grid(meeting_point, public.coarse_grid_deg(category))
  where location_visibility = 'exact' and venue_id is null;
alter table public.sessions add constraint sessions_exact_needs_venue check (location_visibility = 'coarse' or venue_id is not null);

-- M1: a precise meeting point always needs the residential confirmation, venue or not.
alter table public.sessions drop constraint sessions_residential_confirmed;
alter table public.sessions add constraint sessions_residential_confirmed check (residential_confirmed or meeting_point is null);

create or replace function public.sessions_before_insert() returns trigger language plpgsql set search_path = '' as $$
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
    -- M1: a precise point on a venue session must be at the venue (2 km), so a venue cannot front for another place
    if new.meeting_point is not null and not extensions.st_dwithin(new.meeting_point, v_loc, 2000) then
      raise exception 'meeting point must be within 2 km of the venue' using errcode = '23514';
    end if;
    new.public_location := v_loc;
  elsif public.session_group(new.category) = 'compete' then
    raise exception 'this category requires an approved, verified venue' using errcode = '23514';
  else -- H1: client-supplied coordinates are never published exactly
    new.public_location := public.snap_to_grid(new.meeting_point, public.coarse_grid_deg(new.category));
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.organizer_id::text, 0)); -- serialize the cap check per organizer
  if (select count(*) from public.sessions where organizer_id = new.organizer_id and status in ('draft', 'published', 'open', 'full', 'in_progress')) >= 10 then
    raise exception 'active session limit reached' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.sessions_before_update() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if not public.session_transition_allowed(old.status, new.status) then
      raise exception 'illegal status change % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'published' and new.starts_at <= now() then raise exception 'cannot publish a session that already started' using errcode = '23514'; end if;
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

-- M3: the verifier is validated only when verification data changes, so unrelated venue edits keep working after an admin is demoted.
create or replace function public.venues_verifier_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.verification_status = 'verified'
     and (tg_op = 'INSERT' or new.verification_status is distinct from old.verification_status or new.verified_by is distinct from old.verified_by)
     and not exists (select 1 from public.profiles where id = new.verified_by and role = 'admin') then
    raise exception 'venue verification must be attributed to an administrator' using errcode = '23514';
  end if;
  return new;
end $$;
-- M3: an account that verified venues cannot be deleted silently. Operational step before deleting an admin:
--   update public.approved_venues set verified_by = '<another admin id>' where verified_by = '<admin to remove>';  (service role)
alter table public.approved_venues drop constraint approved_venues_verified_by_fkey;
alter table public.approved_venues add constraint approved_venues_verified_by_fkey foreign key (verified_by) references public.profiles (id) on delete restrict;
