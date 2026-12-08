-- Phase 5 / M6-B: venue geographic boundaries and track configurations. Forward-only; no committed migration is edited.
-- A boundary is the land the venue occupies. A track configuration is ONE drivable layout inside it. They are different things and live in different tables.
-- Both reuse the M6-A lifecycle (venue_lifecycle + venue_transition_allowed) and the independent verification level.
-- Nothing is seeded: no boundary and no configuration exists for any venue until an administrator enters real, evidenced geometry.
-- NOT in scope: route-to-track matching, session integration and race authorization (M6-C). Nothing here makes a venue usable by a session.
-- Rule kept for M6-C: a configuration is only usable when its venue is APPROVED, its boundary is APPROVED + VERIFIED and the configuration itself is APPROVED + VERIFIED.
-- Approval is checked at the moment it happens; M6-B does not cascade a later venue/boundary suspension onto configurations (M6-C re-checks all three).

create type public.track_layout_kind as enum ('closed_circuit', 'point_to_point');
create type public.track_direction as enum ('clockwise', 'counterclockwise', 'forward');

-- ------------------------------------------------------------------ geometry validation (pure, no repair, no guessing)
-- GeoJSON in, SRID 4326 geometry out. Anything unreadable or of the wrong type is rejected; geometry is never "fixed" automatically.
create function public.venue_geom_from_geojson(p jsonb, p_allowed text[]) returns extensions.geometry language plpgsql immutable set search_path = '' as $$
declare g extensions.geometry;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'geometry is required' using errcode = '23514'; end if;
  if p ? 'crs' then raise exception 'invalid geometry: only plain WGS84 GeoJSON is accepted' using errcode = '23514'; end if;
  begin
    g := extensions.st_force2d(extensions.st_setsrid(extensions.st_geomfromgeojson(p::text), 4326));
  exception when others then
    raise exception 'invalid geometry: unreadable GeoJSON' using errcode = '23514';
  end;
  if g is null or not (extensions.geometrytype(g) = any (p_allowed)) then
    raise exception 'invalid geometry: expected %', array_to_string(p_allowed, ' or ') using errcode = '23514';
  end if;
  return g;
end $$;

-- Returns NULL when the boundary is acceptable, otherwise the reason. Used by a CHECK, so an invalid polygon can never be stored.
create function public.venue_boundary_problem(g extensions.geometry) returns text language sql immutable set search_path = '' as $$
  select case
    when g is null then 'boundary geometry is required'
    when extensions.st_srid(g) <> 4326 then 'boundary must use WGS84 (SRID 4326)'
    when extensions.geometrytype(g) <> 'MULTIPOLYGON' then 'boundary must be a polygon'
    when extensions.st_isempty(g) then 'boundary is empty'
    when extensions.st_xmin(g) < -180 or extensions.st_xmax(g) > 180 or extensions.st_ymin(g) < -90 or extensions.st_ymax(g) > 90 then 'boundary coordinates are out of range'
    when extensions.st_npoints(g) > 5000 then 'boundary has too many vertices (max 5000)'
    when not extensions.st_isvalid(g) then 'invalid polygon: ' || extensions.st_isvalidreason(g)
    when extensions.st_area(g::extensions.geography) < 1000 then 'boundary is too small (under 1,000 m2)'
    when extensions.st_area(g::extensions.geography) > 500000000 then 'boundary is too large (over 500 km2)'
  end
$$;

-- A start/finish (or finish) gate: a straight two-point line across the track. Returns the reason or NULL.
create function public.track_gate_problem(gate extensions.geometry, layout extensions.geometry) returns text language sql immutable set search_path = '' as $$
  select case
    when gate is null then null
    when extensions.st_srid(gate) <> 4326 then 'gate must use WGS84 (SRID 4326)'
    when extensions.geometrytype(gate) <> 'LINESTRING' or extensions.st_npoints(gate) <> 2 then 'a gate must be a straight line of exactly two points'
    when extensions.st_xmin(gate) < -180 or extensions.st_xmax(gate) > 180 or extensions.st_ymin(gate) < -90 or extensions.st_ymax(gate) > 90 then 'gate coordinates are out of range'
    when not extensions.st_isvalid(gate) then 'gate is invalid (its two points are identical)'
    when extensions.st_length(gate::extensions.geography) < 2 or extensions.st_length(gate::extensions.geography) > 100 then 'a gate must be between 2 m and 100 m long'
    when not extensions.st_crosses(gate, layout) or extensions.geometrytype(extensions.st_intersection(gate, layout)) <> 'POINT' then 'a gate must cross the track layout exactly once'
  end
$$;

-- Layout + gates + declared kind/direction. Checks whatever is present; completeness is a separate (review-time) rule.
create function public.track_geometry_problem(layout extensions.geometry, sf extensions.geometry, fin extensions.geometry, kind public.track_layout_kind, dir public.track_direction)
returns text language plpgsql immutable set search_path = '' as $$
declare v_len double precision; v_problem text; v_ccw boolean;
begin
  if layout is null then return 'track layout is required'; end if;
  if extensions.st_srid(layout) <> 4326 then return 'layout must use WGS84 (SRID 4326)'; end if;
  if extensions.geometrytype(layout) <> 'LINESTRING' then return 'layout must be a single line'; end if;
  if extensions.st_isempty(layout) then return 'layout is empty'; end if;
  if extensions.st_xmin(layout) < -180 or extensions.st_xmax(layout) > 180 or extensions.st_ymin(layout) < -90 or extensions.st_ymax(layout) > 90 then return 'layout coordinates are out of range'; end if;
  if extensions.st_npoints(layout) < 4 or extensions.st_npoints(layout) > 20000 then return 'layout needs between 4 and 20000 vertices'; end if;
  if not extensions.st_isvalid(layout) then return 'invalid layout: ' || extensions.st_isvalidreason(layout); end if;
  v_len := extensions.st_length(layout::extensions.geography);
  if v_len < 100 or v_len > 100000 then return 'layout must be between 100 m and 100 km long'; end if;
  if kind = 'closed_circuit' then
    if not extensions.st_isclosed(layout) then return 'a closed circuit must end where it starts'; end if;
    if dir not in ('clockwise', 'counterclockwise') then return 'a closed circuit runs clockwise or counterclockwise'; end if;
    if fin is not null then return 'a closed circuit has one start/finish line and no separate finish line'; end if;
    -- Orientation can only be trusted for a layout that does not cross itself (figure-eight / bridge circuits skip this check).
    if extensions.st_issimple(layout) then
      v_ccw := extensions.st_ispolygonccw(extensions.st_makepolygon(layout));
      if v_ccw <> (dir = 'counterclockwise') then return 'the declared direction contradicts the order of the layout points'; end if;
    end if;
  else
    if extensions.st_isclosed(layout) then return 'a point-to-point layout must not be closed'; end if;
    if dir <> 'forward' then return 'a point-to-point layout runs forward (start to end of the drawn line)'; end if;
  end if;
  v_problem := public.track_gate_problem(sf, layout);
  if v_problem is not null then return 'start/finish line: ' || v_problem; end if;
  v_problem := public.track_gate_problem(fin, layout);
  if v_problem is not null then return 'finish line: ' || v_problem; end if;
  if kind = 'point_to_point' and sf is not null and fin is not null
     and extensions.st_linelocatepoint(layout, extensions.st_intersection(sf, layout)) >= extensions.st_linelocatepoint(layout, extensions.st_intersection(fin, layout)) then
    return 'the finish line must come after the start line in the direction of travel';
  end if;
  return null;
end $$;

-- ------------------------------------------------------------------ venue boundaries (one per venue)
create table public.venue_boundaries (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete restrict,
  boundary extensions.geometry(MultiPolygon, 4326) not null,
  area_m2 double precision,
  notes text,
  lifecycle_status public.venue_lifecycle not null default 'draft',
  verification_status public.venue_verification_level not null default 'unverified',
  verified_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint venue_boundaries_one_per_venue unique (venue_id),
  constraint venue_boundaries_valid check (public.venue_boundary_problem(boundary) is null),
  constraint venue_boundaries_notes_length check (char_length(notes) <= 1000),
  constraint venue_boundaries_verified_stamp check (verification_status = 'unverified' or verified_at is not null)
);
create index venue_boundaries_geom_idx on public.venue_boundaries using gist (boundary);
create trigger venue_boundaries_set_updated_at before update on public.venue_boundaries for each row execute function public.set_updated_at();

create table public.venue_boundary_links (
  id uuid primary key default gen_random_uuid(),
  boundary_id uuid not null references public.venue_boundaries (id) on delete restrict,
  kind public.venue_link_kind not null,
  url text not null,
  label text,
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint venue_boundary_links_url_format check (url ~* '^https?://[^[:space:]]+$' and char_length(url) <= 2048),
  constraint venue_boundary_links_text_length check (char_length(label) <= 120 and char_length(note) <= 500),
  constraint venue_boundary_links_unique unique (boundary_id, kind, url)
);

-- ------------------------------------------------------------------ track configurations (many per venue)
create table public.track_configurations (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete restrict,
  slug text not null,
  name text not null,
  description text,
  discipline public.motorsport_discipline,
  layout_kind public.track_layout_kind not null,
  direction public.track_direction not null,
  layout extensions.geometry(LineString, 4326) not null,
  start_finish_line extensions.geometry(LineString, 4326),
  finish_line extensions.geometry(LineString, 4326),
  layout_length_m double precision,
  lifecycle_status public.venue_lifecycle not null default 'draft',
  verification_status public.venue_verification_level not null default 'unverified',
  verified_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint track_configurations_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  constraint track_configurations_name_length check (char_length(name) between 1 and 120 and name = btrim(name)),
  constraint track_configurations_description_length check (char_length(description) <= 2000),
  constraint track_configurations_geometry_valid check (public.track_geometry_problem(layout, start_finish_line, finish_line, layout_kind, direction) is null),
  constraint track_configurations_verified_stamp check (verification_status = 'unverified' or verified_at is not null),
  constraint track_configurations_slug_per_venue unique (venue_id, slug)
);
create unique index track_configurations_name_live_key on public.track_configurations (venue_id, lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) where lifecycle_status <> 'archived';
create index track_configurations_venue_idx on public.track_configurations (venue_id, lifecycle_status);
create index track_configurations_layout_idx on public.track_configurations using gist (layout);
create trigger track_configurations_set_updated_at before update on public.track_configurations for each row execute function public.set_updated_at();

create table public.track_configuration_links (
  id uuid primary key default gen_random_uuid(),
  track_configuration_id uuid not null references public.track_configurations (id) on delete restrict,
  kind public.venue_link_kind not null,
  url text not null,
  label text,
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint track_configuration_links_url_format check (url ~* '^https?://[^[:space:]]+$' and char_length(url) <= 2048),
  constraint track_configuration_links_text_length check (char_length(label) <= 120 and char_length(note) <= 500),
  constraint track_configuration_links_unique unique (track_configuration_id, kind, url)
);

-- Append-only history for both subjects. No FK to profiles: history must survive account deletion.
create table public.venue_geometry_audit (
  id bigint generated always as identity primary key,
  venue_id uuid not null references public.venues (id) on delete restrict,
  subject text not null,
  boundary_id uuid references public.venue_boundaries (id) on delete restrict,
  track_configuration_id uuid references public.track_configurations (id) on delete restrict,
  action public.venue_audit_action not null,
  actor_id uuid,
  from_lifecycle public.venue_lifecycle,
  to_lifecycle public.venue_lifecycle,
  from_verification public.venue_verification_level,
  to_verification public.venue_verification_level,
  note text,
  changes jsonb not null default '{}',
  created_at timestamptz not null default now(),
  constraint venue_geometry_audit_subject check (
    (subject = 'boundary' and boundary_id is not null and track_configuration_id is null)
    or (subject = 'track_configuration' and track_configuration_id is not null and boundary_id is null))
);
create index venue_geometry_audit_venue_idx on public.venue_geometry_audit (venue_id, id desc);
create function public.venue_geometry_audit_immutable() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'venue geometry audit history is append-only' using errcode = '23514'; end $$;
create trigger venue_geometry_audit_no_change before update or delete on public.venue_geometry_audit for each row execute function public.venue_geometry_audit_immutable();

-- ------------------------------------------------------------------ approval gates (row-based so triggers can call them before the row is written)
create function public.venue_boundary_blockers(b public.venue_boundaries, p_stage text) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare r text[] := '{}'; v_p text;
begin
  v_p := public.venue_boundary_problem(b.boundary);
  if v_p is not null then r := r || v_p; end if;
  if not exists (select 1 from public.venue_boundary_links where boundary_id = b.id and kind = 'verification_source') then r := r || 'a verification source link is required'::text; end if;
  if p_stage = 'approval' then
    if b.verification_status <> 'verified' then r := r || 'the boundary must be verified'::text; end if;
    if not exists (select 1 from public.venues where id = b.venue_id and lifecycle_status = 'approved') then r := r || 'the venue must be approved first'::text; end if;
  end if;
  return r;
end $$;

create function public.track_configuration_blockers(t public.track_configurations, p_stage text) returns text[] language plpgsql stable security definer set search_path = '' as $$
declare r text[] := '{}'; v_p text; v_b public.venue_boundaries;
begin
  v_p := public.track_geometry_problem(t.layout, t.start_finish_line, t.finish_line, t.layout_kind, t.direction);
  if v_p is not null then r := r || v_p; end if;
  if t.start_finish_line is null then r := r || 'a start/finish line is required'::text; end if;
  if t.layout_kind = 'point_to_point' and t.finish_line is null then r := r || 'a point-to-point layout needs a finish line'::text; end if;
  if not exists (select 1 from public.track_configuration_links where track_configuration_id = t.id and kind = 'verification_source') then r := r || 'a verification source link is required'::text; end if;
  if p_stage = 'approval' then
    if t.verification_status <> 'verified' then r := r || 'the track configuration must be verified'::text; end if;
    if not exists (select 1 from public.venues where id = t.venue_id and lifecycle_status = 'approved') then r := r || 'the venue must be approved first'::text; end if;
    select * into v_b from public.venue_boundaries where venue_id = t.venue_id and lifecycle_status = 'approved' and verification_status = 'verified';
    if not found then
      r := r || 'an approved and verified venue boundary is required'::text;
    elsif not extensions.st_coveredby(t.layout, v_b.boundary)
       or (t.start_finish_line is not null and not extensions.st_coveredby(t.start_finish_line, v_b.boundary))
       or (t.finish_line is not null and not extensions.st_coveredby(t.finish_line, v_b.boundary)) then
      r := r || 'the layout and its gates must lie inside the approved venue boundary'::text;
    end if;
  end if;
  return r;
end $$;
revoke all on function public.venue_boundary_blockers(public.venue_boundaries, text), public.track_configuration_blockers(public.track_configurations, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ guards: boundaries
create function public.venue_boundaries_before_write() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_venue public.venues; v_b text[];
begin
  select * into v_venue from public.venues where id = new.venue_id;
  if tg_op = 'INSERT' then
    if new.lifecycle_status <> 'draft' or new.verification_status <> 'unverified' then raise exception 'a new boundary must start as draft and unverified' using errcode = '23514'; end if;
    if v_venue.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
    new.area_m2 := extensions.st_area(new.boundary::extensions.geography);
    return new;
  end if;
  if old.lifecycle_status = 'archived' or v_venue.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if new.venue_id is distinct from old.venue_id or new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by then
    raise exception 'venue and creation details cannot be changed' using errcode = '23514';
  end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and not public.venue_transition_allowed(old.lifecycle_status, new.lifecycle_status) then
    raise exception 'illegal boundary status change % -> %', old.lifecycle_status, new.lifecycle_status using errcode = '23514';
  end if;
  if new.boundary::bytea is distinct from old.boundary::bytea then
    if old.lifecycle_status not in ('draft', 'rejected') or new.lifecycle_status <> old.lifecycle_status then
      raise exception 'the boundary geometry can only be edited while draft or rejected' using errcode = '23514';
    end if;
    new.area_m2 := extensions.st_area(new.boundary::extensions.geography);
    -- Evidence and verification belong to a specific drawing: a changed drawing is unverified again.
    new.verification_status := 'unverified'; new.verified_by := null; new.verified_at := null;
  end if;
  if new.verification_status <> 'unverified' and not exists (select 1 from public.venue_boundary_links where boundary_id = new.id and kind = 'verification_source') then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  if new.lifecycle_status = 'approved' and new.verification_status <> 'verified' then raise exception 'an approved boundary must be verified' using errcode = '23514'; end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and new.lifecycle_status in ('under_review', 'approved') then
    v_b := public.venue_boundary_blockers(new, case new.lifecycle_status when 'approved' then 'approval' else 'review' end);
    if cardinality(v_b) > 0 then raise exception '%', array_to_string(v_b, '; ') using errcode = '23514'; end if;
  end if;
  if old.lifecycle_status = 'approved' and new.lifecycle_status <> 'approved'
     and exists (select 1 from public.track_configurations where venue_id = new.venue_id and lifecycle_status = 'approved') then
    raise exception 'suspend or archive the approved track configurations of this venue first' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger venue_boundaries_guard before insert or update on public.venue_boundaries for each row execute function public.venue_boundaries_before_write();

-- ------------------------------------------------------------------ guards: track configurations
create function public.track_configurations_before_write() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_venue public.venues; v_b text[]; v_geom_changed boolean;
begin
  select * into v_venue from public.venues where id = new.venue_id;
  if tg_op = 'INSERT' then
    if new.lifecycle_status <> 'draft' or new.verification_status <> 'unverified' then raise exception 'a new track configuration must start as draft and unverified' using errcode = '23514'; end if;
    if v_venue.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
    if (select count(*) from public.track_configurations where venue_id = new.venue_id) >= 30 then raise exception 'a venue can have at most 30 track configurations' using errcode = '23514'; end if;
    new.layout_length_m := extensions.st_length(new.layout::extensions.geography);
    return new;
  end if;
  if old.lifecycle_status = 'archived' or v_venue.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if new.venue_id is distinct from old.venue_id or new.slug is distinct from old.slug or new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by then
    raise exception 'venue, slug and creation details cannot be changed' using errcode = '23514';
  end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and not public.venue_transition_allowed(old.lifecycle_status, new.lifecycle_status) then
    raise exception 'illegal track configuration status change % -> %', old.lifecycle_status, new.lifecycle_status using errcode = '23514';
  end if;
  v_geom_changed := new.layout::bytea is distinct from old.layout::bytea
    or new.start_finish_line::bytea is distinct from old.start_finish_line::bytea or new.finish_line::bytea is distinct from old.finish_line::bytea
    or new.layout_kind is distinct from old.layout_kind or new.direction is distinct from old.direction;
  if v_geom_changed then
    if old.lifecycle_status not in ('draft', 'rejected') or new.lifecycle_status <> old.lifecycle_status then
      raise exception 'the track geometry can only be edited while draft or rejected' using errcode = '23514';
    end if;
    new.layout_length_m := extensions.st_length(new.layout::extensions.geography);
    new.verification_status := 'unverified'; new.verified_by := null; new.verified_at := null;
  end if;
  if new.verification_status <> 'unverified' and not exists (select 1 from public.track_configuration_links where track_configuration_id = new.id and kind = 'verification_source') then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  if new.lifecycle_status = 'approved' and new.verification_status <> 'verified' then raise exception 'an approved track configuration must be verified' using errcode = '23514'; end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and new.lifecycle_status in ('under_review', 'approved') then
    v_b := public.track_configuration_blockers(new, case new.lifecycle_status when 'approved' then 'approval' else 'review' end);
    if cardinality(v_b) > 0 then raise exception '%', array_to_string(v_b, '; ') using errcode = '23514'; end if;
  end if;
  return new;
end $$;
create trigger track_configurations_guard before insert or update on public.track_configurations for each row execute function public.track_configurations_before_write();

-- Evidence of an archived venue / archived subject is frozen; the last verification source cannot go while verification is claimed.
create function public.boundary_links_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare b public.venue_boundaries; v public.venues;
begin
  select * into b from public.venue_boundaries where id = coalesce(new.boundary_id, old.boundary_id);
  select * into v from public.venues where id = b.venue_id;
  if b.lifecycle_status = 'archived' or v.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if tg_op = 'DELETE' and old.kind = 'verification_source' and (b.verification_status <> 'unverified' or b.lifecycle_status in ('under_review', 'approved'))
     and not exists (select 1 from public.venue_boundary_links where boundary_id = old.boundary_id and kind = 'verification_source' and id <> old.id) then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  return coalesce(new, old);
end $$;
create trigger venue_boundary_links_guard before insert or delete on public.venue_boundary_links for each row execute function public.boundary_links_guard();

create function public.track_links_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare t public.track_configurations; v public.venues;
begin
  select * into t from public.track_configurations where id = coalesce(new.track_configuration_id, old.track_configuration_id);
  select * into v from public.venues where id = t.venue_id;
  if t.lifecycle_status = 'archived' or v.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if tg_op = 'DELETE' and old.kind = 'verification_source' and (t.verification_status <> 'unverified' or t.lifecycle_status in ('under_review', 'approved'))
     and not exists (select 1 from public.track_configuration_links where track_configuration_id = old.track_configuration_id and kind = 'verification_source' and id <> old.id) then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  return coalesce(new, old);
end $$;
create trigger track_configuration_links_guard before insert or delete on public.track_configuration_links for each row execute function public.track_links_guard();

-- ------------------------------------------------------------------ audit triggers (every change by every writer; RPCs pass the reason via a transaction-local setting)
create function public.venue_geometry_row_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_changes jsonb; v_note text := nullif(current_setting('racemaking.audit_note', true), ''); v_subject text := tg_argv[0]; v_bid uuid; v_tid uuid;
begin
  if v_subject = 'boundary' then v_bid := new.id; else v_tid := new.id; end if;
  if tg_op = 'INSERT' then
    insert into public.venue_geometry_audit (venue_id, subject, boundary_id, track_configuration_id, action, actor_id, to_lifecycle, to_verification, note)
    values (new.venue_id, v_subject, v_bid, v_tid, 'created', auth.uid(), new.lifecycle_status, new.verification_status, v_note);
    return null;
  end if;
  select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb) into v_changes
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o on o.key = n.key
   where n.value is distinct from o.value and n.key not in ('updated_at', 'updated_by', 'area_m2', 'layout_length_m');
  if v_changes = '{}'::jsonb then return null; end if;
  insert into public.venue_geometry_audit (venue_id, subject, boundary_id, track_configuration_id, action, actor_id, from_lifecycle, to_lifecycle, from_verification, to_verification, note, changes) values (
    new.venue_id, v_subject, v_bid, v_tid,
    case when new.lifecycle_status is distinct from old.lifecycle_status then 'lifecycle_changed'::public.venue_audit_action
         when new.verification_status is distinct from old.verification_status then 'verification_changed'::public.venue_audit_action
         else 'updated'::public.venue_audit_action end,
    auth.uid(), old.lifecycle_status, new.lifecycle_status, old.verification_status, new.verification_status, v_note, v_changes);
  return null;
end $$;
create trigger venue_boundaries_audit_ins after insert on public.venue_boundaries for each row execute function public.venue_geometry_row_audit('boundary');
create trigger venue_boundaries_audit_upd after update on public.venue_boundaries for each row execute function public.venue_geometry_row_audit('boundary');
create trigger track_configurations_audit_ins after insert on public.track_configurations for each row execute function public.venue_geometry_row_audit('track_configuration');
create trigger track_configurations_audit_upd after update on public.track_configurations for each row execute function public.venue_geometry_row_audit('track_configuration');

create function public.boundary_links_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.venue_boundary_links := coalesce(new, old); v_venue uuid;
begin
  select venue_id into v_venue from public.venue_boundaries where id = r.boundary_id;
  insert into public.venue_geometry_audit (venue_id, subject, boundary_id, action, actor_id, note, changes)
  values (v_venue, 'boundary', r.boundary_id, case tg_op when 'INSERT' then 'link_added'::public.venue_audit_action else 'link_removed'::public.venue_audit_action end,
          auth.uid(), nullif(current_setting('racemaking.audit_note', true), ''), jsonb_build_object('kind', r.kind, 'url', r.url));
  return null;
end $$;
create trigger venue_boundary_links_audit after insert or delete on public.venue_boundary_links for each row execute function public.boundary_links_audit();

create function public.track_links_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.track_configuration_links := coalesce(new, old); v_venue uuid;
begin
  select venue_id into v_venue from public.track_configurations where id = r.track_configuration_id;
  insert into public.venue_geometry_audit (venue_id, subject, track_configuration_id, action, actor_id, note, changes)
  values (v_venue, 'track_configuration', r.track_configuration_id, case tg_op when 'INSERT' then 'link_added'::public.venue_audit_action else 'link_removed'::public.venue_audit_action end,
          auth.uid(), nullif(current_setting('racemaking.audit_note', true), ''), jsonb_build_object('kind', r.kind, 'url', r.url));
  return null;
end $$;
create trigger track_configuration_links_audit after insert or delete on public.track_configuration_links for each row execute function public.track_links_audit();

-- ------------------------------------------------------------------ access: admin-only reads, no client write path
alter table public.venue_boundaries enable row level security;
alter table public.venue_boundary_links enable row level security;
alter table public.track_configurations enable row level security;
alter table public.track_configuration_links enable row level security;
alter table public.venue_geometry_audit enable row level security;
revoke all on public.venue_boundaries, public.venue_boundary_links, public.track_configurations, public.track_configuration_links, public.venue_geometry_audit from anon, authenticated;
grant select on public.venue_boundaries, public.venue_boundary_links, public.track_configurations, public.track_configuration_links, public.venue_geometry_audit to authenticated;
create policy venue_boundaries_select_admin on public.venue_boundaries for select to authenticated using (public.is_admin());
create policy venue_boundary_links_select_admin on public.venue_boundary_links for select to authenticated using (public.is_admin());
create policy track_configurations_select_admin on public.track_configurations for select to authenticated using (public.is_admin());
create policy track_configuration_links_select_admin on public.track_configuration_links for select to authenticated using (public.is_admin());
create policy venue_geometry_audit_select_admin on public.venue_geometry_audit for select to authenticated using (public.is_admin());

-- ------------------------------------------------------------------ admin RPCs: boundaries
-- Lock order everywhere: venue row first, then boundary / configuration.
create function public.admin_create_venue_boundary(p_venue_id uuid, p_geojson jsonb, p_notes text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_geom extensions.geometry;
begin
  perform public.venue_require_admin();
  perform 1 from public.venues where id = p_venue_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  v_geom := extensions.st_multi(public.venue_geom_from_geojson(p_geojson, array['POLYGON', 'MULTIPOLYGON']));
  if public.venue_boundary_problem(v_geom) is not null then raise exception '%', public.venue_boundary_problem(v_geom) using errcode = '23514'; end if;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.venue_boundaries (venue_id, boundary, notes, created_by, updated_by)
  values (p_venue_id, v_geom, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid(), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create function public.admin_update_venue_boundary(p_id uuid, p_geojson jsonb, p_notes text default null) returns void language plpgsql security definer set search_path = '' as $$
declare v_venue uuid; v_geom extensions.geometry;
begin
  perform public.venue_require_admin();
  select venue_id into v_venue from public.venue_boundaries where id = p_id;
  if not found then raise exception 'boundary not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.venue_boundaries where id = p_id for update;
  v_geom := extensions.st_multi(public.venue_geom_from_geojson(p_geojson, array['POLYGON', 'MULTIPOLYGON']));
  if public.venue_boundary_problem(v_geom) is not null then raise exception '%', public.venue_boundary_problem(v_geom) using errcode = '23514'; end if;
  perform set_config('racemaking.audit_note', '', true);
  update public.venue_boundaries set boundary = v_geom, notes = nullif(btrim(coalesce(p_notes, '')), ''), updated_by = auth.uid() where id = p_id;
end $$;

create function public.admin_set_boundary_lifecycle(p_id uuid, p_to public.venue_lifecycle, p_note text default null) returns public.venue_lifecycle language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_venue uuid;
begin
  perform public.venue_require_admin();
  if p_to in ('rejected', 'suspended', 'archived') and v_note is null then raise exception 'a reason is required' using errcode = '23514'; end if;
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  select venue_id into v_venue from public.venue_boundaries where id = p_id;
  if not found then raise exception 'boundary not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.venue_boundaries where id = p_id for update;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.venue_boundaries set lifecycle_status = p_to, updated_by = auth.uid() where id = p_id;
  return p_to;
end $$;

create function public.admin_set_boundary_verification(p_id uuid, p_level public.venue_verification_level, p_note text default null) returns public.venue_verification_level language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_venue uuid;
begin
  perform public.venue_require_admin();
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  select venue_id into v_venue from public.venue_boundaries where id = p_id;
  if not found then raise exception 'boundary not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.venue_boundaries where id = p_id for update;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.venue_boundaries set verification_status = p_level, updated_by = auth.uid(),
    verified_by = case when p_level = 'unverified' then null else auth.uid() end,
    verified_at = case when p_level = 'unverified' then null else now() end
  where id = p_id;
  return p_level;
end $$;

create function public.admin_add_boundary_link(p_boundary_id uuid, p_kind public.venue_link_kind, p_url text, p_label text default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_venue uuid;
begin
  perform public.venue_require_admin();
  select venue_id into v_venue from public.venue_boundaries where id = p_boundary_id;
  if not found then raise exception 'boundary not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.venue_boundary_links (boundary_id, kind, url, label, note, created_by)
  values (p_boundary_id, p_kind, btrim(p_url), nullif(btrim(coalesce(p_label, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create function public.admin_remove_boundary_link(p_link_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_venue uuid;
begin
  perform public.venue_require_admin();
  select b.venue_id into v_venue from public.venue_boundary_links l join public.venue_boundaries b on b.id = l.boundary_id where l.id = p_link_id;
  if not found then raise exception 'link not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform set_config('racemaking.audit_note', '', true);
  delete from public.venue_boundary_links where id = p_link_id;
end $$;

-- ------------------------------------------------------------------ admin RPCs: track configurations
-- p_data: name, description, discipline, layout_kind, direction, layout, start_finish_line, finish_line (GeoJSON). A missing key means NULL.
create function public.track_config_fields(p_data jsonb, out r_name text, out r_description text, out r_discipline public.motorsport_discipline, out r_kind public.track_layout_kind,
  out r_direction public.track_direction, out r_layout extensions.geometry, out r_sf extensions.geometry, out r_fin extensions.geometry) language plpgsql immutable set search_path = '' as $$
declare v_problem text;
begin
  r_name := public.venue_text(p_data, 'name');
  if r_name is null then raise exception 'name is required' using errcode = '23514'; end if;
  r_description := public.venue_text(p_data, 'description');
  r_discipline := public.venue_text(p_data, 'discipline')::public.motorsport_discipline;
  r_kind := public.venue_text(p_data, 'layout_kind')::public.track_layout_kind;
  r_direction := public.venue_text(p_data, 'direction')::public.track_direction;
  if r_kind is null or r_direction is null then raise exception 'layout kind and direction are required' using errcode = '23514'; end if;
  r_layout := public.venue_geom_from_geojson(p_data -> 'layout', array['LINESTRING']);
  r_sf := case when p_data -> 'start_finish_line' is null or p_data -> 'start_finish_line' = 'null'::jsonb then null else public.venue_geom_from_geojson(p_data -> 'start_finish_line', array['LINESTRING']) end;
  r_fin := case when p_data -> 'finish_line' is null or p_data -> 'finish_line' = 'null'::jsonb then null else public.venue_geom_from_geojson(p_data -> 'finish_line', array['LINESTRING']) end;
  v_problem := public.track_geometry_problem(r_layout, r_sf, r_fin, r_kind, r_direction);
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
end $$;
revoke all on function public.track_config_fields(jsonb) from public, anon, authenticated;

create function public.admin_create_track_configuration(p_venue_id uuid, p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare f record; v_base text; v_slug text; v_n integer := 1; v_id uuid;
begin
  perform public.venue_require_admin();
  perform 1 from public.venues where id = p_venue_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  select * into f from public.track_config_fields(p_data);
  v_base := public.venue_slugify(f.r_name); v_slug := v_base;
  while exists (select 1 from public.track_configurations where venue_id = p_venue_id and slug = v_slug) loop v_n := v_n + 1; v_slug := left(v_base, 70) || '-' || v_n; end loop;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.track_configurations (venue_id, slug, name, description, discipline, layout_kind, direction, layout, start_finish_line, finish_line, created_by, updated_by)
  values (p_venue_id, v_slug, f.r_name, f.r_description, f.r_discipline, f.r_kind, f.r_direction, f.r_layout, f.r_sf, f.r_fin, auth.uid(), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create function public.admin_update_track_configuration(p_id uuid, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare f record; v_venue uuid;
begin
  perform public.venue_require_admin();
  select venue_id into v_venue from public.track_configurations where id = p_id;
  if not found then raise exception 'track configuration not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.track_configurations where id = p_id for update;
  select * into f from public.track_config_fields(p_data);
  perform set_config('racemaking.audit_note', '', true);
  update public.track_configurations set name = f.r_name, description = f.r_description, discipline = f.r_discipline, layout_kind = f.r_kind, direction = f.r_direction,
    layout = f.r_layout, start_finish_line = f.r_sf, finish_line = f.r_fin, updated_by = auth.uid() where id = p_id;
end $$;

create function public.admin_set_track_lifecycle(p_id uuid, p_to public.venue_lifecycle, p_note text default null) returns public.venue_lifecycle language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_venue uuid;
begin
  perform public.venue_require_admin();
  if p_to in ('rejected', 'suspended', 'archived') and v_note is null then raise exception 'a reason is required' using errcode = '23514'; end if;
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  select venue_id into v_venue from public.track_configurations where id = p_id;
  if not found then raise exception 'track configuration not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.track_configurations where id = p_id for update;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.track_configurations set lifecycle_status = p_to, updated_by = auth.uid() where id = p_id;
  return p_to;
end $$;

create function public.admin_set_track_verification(p_id uuid, p_level public.venue_verification_level, p_note text default null) returns public.venue_verification_level language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_venue uuid;
begin
  perform public.venue_require_admin();
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  select venue_id into v_venue from public.track_configurations where id = p_id;
  if not found then raise exception 'track configuration not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform 1 from public.track_configurations where id = p_id for update;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.track_configurations set verification_status = p_level, updated_by = auth.uid(),
    verified_by = case when p_level = 'unverified' then null else auth.uid() end,
    verified_at = case when p_level = 'unverified' then null else now() end
  where id = p_id;
  return p_level;
end $$;

create function public.admin_add_track_link(p_track_id uuid, p_kind public.venue_link_kind, p_url text, p_label text default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_venue uuid;
begin
  perform public.venue_require_admin();
  select venue_id into v_venue from public.track_configurations where id = p_track_id;
  if not found then raise exception 'track configuration not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.track_configuration_links (track_configuration_id, kind, url, label, note, created_by)
  values (p_track_id, p_kind, btrim(p_url), nullif(btrim(coalesce(p_label, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create function public.admin_remove_track_link(p_link_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_venue uuid;
begin
  perform public.venue_require_admin();
  select t.venue_id into v_venue from public.track_configuration_links l join public.track_configurations t on t.id = l.track_configuration_id where l.id = p_link_id;
  if not found then raise exception 'link not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update;
  perform set_config('racemaking.audit_note', '', true);
  delete from public.track_configuration_links where id = p_link_id;
end $$;

-- ------------------------------------------------------------------ admin read model: GeoJSON + readiness for the UI (one round trip)
create function public.admin_get_venue_geometry(p_venue_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_boundary jsonb; v_tracks jsonb;
begin
  perform public.venue_require_admin();
  perform 1 from public.venues where id = p_venue_id;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  select jsonb_build_object(
    'id', b.id, 'venue_id', b.venue_id, 'geometry', extensions.st_asgeojson(b.boundary)::jsonb, 'area_m2', b.area_m2, 'notes', b.notes,
    'lifecycle_status', b.lifecycle_status, 'verification_status', b.verification_status, 'verified_at', b.verified_at, 'verified_by', b.verified_by,
    'created_at', b.created_at, 'updated_at', b.updated_at,
    'review_blockers', to_jsonb(public.venue_boundary_blockers(b, 'review')), 'approval_blockers', to_jsonb(public.venue_boundary_blockers(b, 'approval')),
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'url', l.url, 'label', l.label, 'note', l.note, 'created_at', l.created_at) order by l.created_at) from public.venue_boundary_links l where l.boundary_id = b.id), '[]'::jsonb))
    into v_boundary from public.venue_boundaries b where b.venue_id = p_venue_id;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'venue_id', t.venue_id, 'slug', t.slug, 'name', t.name, 'description', t.description, 'discipline', t.discipline,
    'layout_kind', t.layout_kind, 'direction', t.direction, 'layout', extensions.st_asgeojson(t.layout)::jsonb,
    'start_finish_line', extensions.st_asgeojson(t.start_finish_line)::jsonb, 'finish_line', extensions.st_asgeojson(t.finish_line)::jsonb,
    'layout_length_m', t.layout_length_m, 'lifecycle_status', t.lifecycle_status, 'verification_status', t.verification_status,
    'verified_at', t.verified_at, 'verified_by', t.verified_by, 'created_at', t.created_at, 'updated_at', t.updated_at,
    'review_blockers', to_jsonb(public.track_configuration_blockers(t, 'review')), 'approval_blockers', to_jsonb(public.track_configuration_blockers(t, 'approval')),
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'url', l.url, 'label', l.label, 'note', l.note, 'created_at', l.created_at) order by l.created_at) from public.track_configuration_links l where l.track_configuration_id = t.id), '[]'::jsonb))
    order by t.created_at, t.name), '[]'::jsonb) into v_tracks from public.track_configurations t where t.venue_id = p_venue_id;
  return jsonb_build_object('boundary', v_boundary, 'track_configurations', v_tracks);
end $$;

revoke all on function public.admin_create_venue_boundary(uuid, jsonb, text), public.admin_update_venue_boundary(uuid, jsonb, text),
  public.admin_set_boundary_lifecycle(uuid, public.venue_lifecycle, text), public.admin_set_boundary_verification(uuid, public.venue_verification_level, text),
  public.admin_add_boundary_link(uuid, public.venue_link_kind, text, text, text), public.admin_remove_boundary_link(uuid),
  public.admin_create_track_configuration(uuid, jsonb), public.admin_update_track_configuration(uuid, jsonb),
  public.admin_set_track_lifecycle(uuid, public.venue_lifecycle, text), public.admin_set_track_verification(uuid, public.venue_verification_level, text),
  public.admin_add_track_link(uuid, public.venue_link_kind, text, text, text), public.admin_remove_track_link(uuid), public.admin_get_venue_geometry(uuid) from public, anon;
grant execute on function public.admin_create_venue_boundary(uuid, jsonb, text), public.admin_update_venue_boundary(uuid, jsonb, text),
  public.admin_set_boundary_lifecycle(uuid, public.venue_lifecycle, text), public.admin_set_boundary_verification(uuid, public.venue_verification_level, text),
  public.admin_add_boundary_link(uuid, public.venue_link_kind, text, text, text), public.admin_remove_boundary_link(uuid),
  public.admin_create_track_configuration(uuid, jsonb), public.admin_update_track_configuration(uuid, jsonb),
  public.admin_set_track_lifecycle(uuid, public.venue_lifecycle, text), public.admin_set_track_verification(uuid, public.venue_verification_level, text),
  public.admin_add_track_link(uuid, public.venue_link_kind, text, text, text), public.admin_remove_track_link(uuid), public.admin_get_venue_geometry(uuid) to authenticated;
-- Pure validators are internal helpers; clients never call them directly.
revoke all on function public.venue_geom_from_geojson(jsonb, text[]), public.venue_boundary_problem(extensions.geometry), public.track_gate_problem(extensions.geometry, extensions.geometry),
  public.track_geometry_problem(extensions.geometry, extensions.geometry, extensions.geometry, public.track_layout_kind, public.track_direction) from public, anon, authenticated;
