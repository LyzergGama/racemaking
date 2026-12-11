-- Phase 5 / M6-C: competitive-session eligibility from the venue catalogue and approved track configurations.
-- Forward-only; no committed migration is edited, no table is dropped, no row is deleted or rewritten.
--
-- THE BRIDGE (decision): sessions keep referencing public.approved_venues (M1). approved_venues gains ONE nullable column,
-- catalogue_venue_id -> public.venues(id). The link is explicit (admin-only RPC), unique, permanent once set and audited.
-- There is deliberately NO automatic backfill by name or location: a wrong guess would authorise the wrong venue.
-- Existing sessions keep their venue_id untouched; M1-M5 rules (verified, closed course, permitted category) still run first.
--
-- THE RULE: a COMPETE session (track_session, drag_event, track_day) needs ALL of:
--   approved_venues row verified + closed course + permits the category            (M1, unchanged)
--   linked catalogue venue APPROVED + VERIFIED                                      (M6-A)
--   a track configuration of THAT venue, APPROVED + VERIFIED, discipline fitting the category (M6-B data)
--   an APPROVED + VERIFIED venue boundary                                           (M6-B data)
--   re-validated ACTUAL geometry: valid layout, gates on the layout, layout and gates covered by the boundary.
-- No radius, no reference coordinate and no distance is used to authorise anything. RIDE sessions never carry a track configuration.
-- Enforced by triggers for every writer (clients, definer RPCs, service role). Re-checked on publish, open and start.

-- ------------------------------------------------------------------ 1. bridge column
alter table public.approved_venues add column catalogue_venue_id uuid references public.venues (id) on delete restrict;
create unique index approved_venues_catalogue_venue_key on public.approved_venues (catalogue_venue_id) where catalogue_venue_id is not null;
-- Not added to the client column grant: operator-side linkage stays private like operator_contact.

create function public.approved_venues_bridge_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.catalogue_venue_id is not null and new.catalogue_venue_id is distinct from old.catalogue_venue_id then
    raise exception 'the catalogue link of a venue cannot be changed or removed' using errcode = '23514';
  end if;
  if new.catalogue_venue_id is not null and (tg_op = 'INSERT' or new.catalogue_venue_id is distinct from old.catalogue_venue_id) then
    if not exists (select 1 from public.venues where id = new.catalogue_venue_id and lifecycle_status <> 'archived') then
      raise exception 'the catalogue venue does not exist or is archived' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.approved_venues_bridge_guard() from public, anon, authenticated;
create trigger approved_venues_bridge before insert or update on public.approved_venues for each row execute function public.approved_venues_bridge_guard();

-- Administrators link an existing approved venue to its catalogue venue once. Audited in the append-only venue history.
create function public.admin_link_approved_venue(p_approved_venue_id uuid, p_venue_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_current uuid;
begin
  perform public.venue_require_admin();
  select catalogue_venue_id into v_current from public.approved_venues where id = p_approved_venue_id for update;
  if not found then raise exception 'approved venue not found' using errcode = 'P0002'; end if;
  if v_current is not null then raise exception 'this venue is already linked to the catalogue' using errcode = '23514'; end if;
  perform 1 from public.venues where id = p_venue_id for share;
  if not found then raise exception 'catalogue venue not found' using errcode = 'P0002'; end if;
  update public.approved_venues set catalogue_venue_id = p_venue_id where id = p_approved_venue_id; -- guard rejects archived or duplicate links
  insert into public.venue_audit (venue_id, action, actor_id, note, changes)
    values (p_venue_id, 'updated', auth.uid(), p_note, jsonb_build_object('approved_venue_link', jsonb_build_object('approved_venue_id', p_approved_venue_id)));
end $$;
revoke all on function public.admin_link_approved_venue(uuid, uuid, text) from public, anon;
grant execute on function public.admin_link_approved_venue(uuid, uuid, text) to authenticated;

-- ------------------------------------------------------------------ 2. sessions column
alter table public.sessions add column track_configuration_id uuid references public.track_configurations (id) on delete restrict;
alter table public.sessions add constraint sessions_track_needs_venue check (track_configuration_id is null or venue_id is not null);
alter table public.sessions add constraint sessions_track_only_compete check (track_configuration_id is null or public.session_group(category) = 'compete');
create index sessions_track_configuration_idx on public.sessions (track_configuration_id) where track_configuration_id is not null;
grant insert (track_configuration_id) on public.sessions to authenticated; -- insert only; never updatable by clients (see sessions_before_update)

-- ------------------------------------------------------------------ 3. eligibility (single source of truth)
-- Discipline must fit the category. A drag event needs a drag-racing layout; a track session or track day needs a non-drag layout. NULL never fits.
create function public.track_discipline_fits(p_category public.session_category, p_discipline public.motorsport_discipline) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_discipline is null then false
    when p_category = 'drag_event' then p_discipline = 'drag_racing'
    when p_category in ('track_session', 'track_day') then p_discipline <> 'drag_racing'
    else false end
$$;

-- Returns NULL when eligible, otherwise the first blocking reason. Lock-free and stable; the session triggers take row locks first.
-- It re-reads every fact at call time and re-validates the geometry itself instead of trusting a stored flag.
create function public.track_session_problem(p_approved_venue_id uuid, p_track_id uuid, p_category public.session_category) returns text
language plpgsql stable security definer set search_path = '' as $$
declare av public.approved_venues; v public.venues; b public.venue_boundaries; t public.track_configurations; v_geo text;
begin
  if public.session_group(p_category) <> 'compete' then return 'only competitive sessions use track configurations'; end if;
  if p_approved_venue_id is null then return 'this category requires an approved, verified venue'; end if;
  if p_track_id is null then return 'a competitive session needs an approved track configuration'; end if;
  select * into av from public.approved_venues where id = p_approved_venue_id;
  if not found or av.verification_status <> 'verified' then return 'venue is not verified'; end if;
  if not (av.is_closed_course and p_category = any (av.permitted_event_types)) then return 'venue is not an approved closed course for this category'; end if;
  if av.catalogue_venue_id is null then return 'venue is not linked to the venue catalogue'; end if;
  select * into v from public.venues where id = av.catalogue_venue_id;
  if not found or v.lifecycle_status <> 'approved' or v.verification_status <> 'verified' then return 'the catalogue venue is not approved and verified'; end if;
  select * into t from public.track_configurations where id = p_track_id;
  if not found then return 'track configuration not found'; end if;
  if t.venue_id <> v.id then return 'the track configuration does not belong to this venue'; end if;
  if t.lifecycle_status <> 'approved' or t.verification_status <> 'verified' then return 'the track configuration is not approved and verified'; end if;
  if not public.track_discipline_fits(p_category, t.discipline) then return 'the track configuration discipline does not fit this category'; end if;
  select * into b from public.venue_boundaries where venue_id = v.id;
  if not found or b.lifecycle_status <> 'approved' or b.verification_status <> 'verified' then return 'the venue boundary is not approved and verified'; end if;
  -- Actual geometry, re-validated now.
  v_geo := public.track_geometry_problem(t.layout, t.start_finish_line, t.finish_line, t.layout_kind, t.direction);
  if v_geo is not null then return 'invalid track geometry: ' || v_geo; end if;
  if t.start_finish_line is null or (t.layout_kind = 'point_to_point' and t.finish_line is null) then return 'the track configuration is missing its start or finish line'; end if;
  if public.venue_boundary_problem(b.boundary) is not null then return 'invalid venue boundary geometry'; end if;
  if not extensions.st_coveredby(t.layout, b.boundary)
     or not extensions.st_coveredby(t.start_finish_line, b.boundary)
     or (t.finish_line is not null and not extensions.st_coveredby(t.finish_line, b.boundary)) then
    return 'the track layout and its gates must lie inside the approved venue boundary';
  end if;
  return null;
end $$;
revoke all on function public.track_discipline_fits(public.session_category, public.motorsport_discipline), public.track_session_problem(uuid, uuid, public.session_category) from public, anon, authenticated;

-- Takes share locks on every row the decision rests on, so a concurrent suspension/approval change serialises with the session write.
create function public.track_session_lock(p_approved_venue_id uuid, p_track_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_cat uuid;
begin
  select catalogue_venue_id into v_cat from public.approved_venues where id = p_approved_venue_id for share;
  if v_cat is not null then
    perform 1 from public.venues where id = v_cat for share;
    perform 1 from public.venue_boundaries where venue_id = v_cat for share;
  end if;
  perform 1 from public.track_configurations where id = p_track_id for share;
end $$;
revoke all on function public.track_session_lock(uuid, uuid) from public, anon, authenticated;

-- The one check every session trigger calls. Raises 23514 with the reason.
create function public.session_assert_track(p_venue_id uuid, p_track_id uuid, p_category public.session_category) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_problem text;
begin
  if p_track_id is not null and public.session_group(p_category) <> 'compete' then
    raise exception 'only competitive sessions use track configurations' using errcode = '23514';
  end if;
  if public.session_group(p_category) <> 'compete' then return; end if;
  perform public.track_session_lock(p_venue_id, p_track_id);
  v_problem := public.track_session_problem(p_venue_id, p_track_id, p_category);
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
end $$;
revoke all on function public.session_assert_track(uuid, uuid, public.session_category) from public, anon, authenticated;
-- sessions_before_insert is NOT a definer function, so a direct client INSERT calls this as `authenticated`. It only reads and raises; nothing is returned.
grant execute on function public.session_assert_track(uuid, uuid, public.session_category) to authenticated;

-- Eligible venue/track pairs for the session form. Read-only, authenticated, no geometry and no operator data.
create function public.list_session_track_options(p_category public.session_category)
returns table (o_approved_venue_id uuid, o_venue_name text, o_province text, o_track_id uuid, o_track_name text, o_discipline public.motorsport_discipline, o_layout_kind public.track_layout_kind, o_direction public.track_direction, o_length_m double precision)
language sql stable security definer set search_path = '' as $$
  select av.id, av.name, av.province, t.id, t.name, t.discipline, t.layout_kind, t.direction, t.layout_length_m
    from public.approved_venues av
    join public.track_configurations t on t.venue_id = av.catalogue_venue_id
   where auth.uid() is not null
     and public.session_group(p_category) = 'compete'
     and public.track_session_problem(av.id, t.id, p_category) is null
   order by av.name, t.name
$$;
revoke all on function public.list_session_track_options(public.session_category) from public, anon;
grant execute on function public.list_session_track_options(public.session_category) to authenticated;

-- ------------------------------------------------------------------ 4. session triggers (restated from 20261202000002 and 20261205000001 with one addition each)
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
    -- M1: a precise point on a venue session must be at the venue (2 km), so a venue cannot front for another place. Sanity only; never authorisation.
    if new.meeting_point is not null and not extensions.st_dwithin(new.meeting_point, v_loc, 2000) then
      raise exception 'meeting point must be within 2 km of the venue' using errcode = '23514';
    end if;
    new.public_location := v_loc;
    perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category); -- M6-C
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
      -- M6-C: the catalogue venue, boundary and track configuration must also still be approved and the geometry still valid
      if public.session_group(new.category) = 'compete' then
        perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category);
      end if;
    end if;
  end if;
  if new.track_configuration_id is distinct from old.track_configuration_id then
    if current_user in ('authenticated', 'anon') then
      raise exception 'identity, category and location cannot be changed; delete the draft and create a new one' using errcode = '23514';
    end if;
    perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category); -- privileged re-pointing is validated too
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
