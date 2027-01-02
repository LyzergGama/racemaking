-- Milestone: Session System Revamp + Garage Vehicle Integration (ADR 0022).
-- Forward-only migration: preserves all legacy session records, venue/track validation,
-- Phase 6 join/arrival gates, Phase 7 nearby discovery, and Phase 8 RACE timing.

-- ============================================================================
-- 1. NEW SESSION TAXONOMY (public.session_kind)
-- ============================================================================
create type public.session_kind as enum (
  -- RIDE
  'meet_up',
  'group_ride',
  'community_event',
  'touring',
  'premium_event',
  -- RACE
  'track_day_solo',
  'track_day_multiplayer',
  'drag_race_solo',
  'drag_race_multiplayer'
);

create function public.session_kind_group(k public.session_kind)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when k in ('track_day_solo', 'track_day_multiplayer', 'drag_race_solo', 'drag_race_multiplayer') then 'race'
    else 'ride'
  end
$$;

create function public.session_kind_to_legacy_category(k public.session_kind)
returns public.session_category
language sql
immutable
set search_path = ''
as $$
  select case k
    when 'meet_up' then 'meet_up'::public.session_category
    when 'group_ride' then 'convoy'::public.session_category
    when 'community_event' then 'community_event'::public.session_category
    when 'touring' then 'convoy'::public.session_category
    when 'premium_event' then 'community_event'::public.session_category
    when 'track_day_solo' then 'track_day'::public.session_category
    when 'track_day_multiplayer' then 'track_day'::public.session_category
    when 'drag_race_solo' then 'drag_event'::public.session_category
    when 'drag_race_multiplayer' then 'drag_event'::public.session_category
  end
$$;

create function public.legacy_category_to_session_kind(c public.session_category)
returns public.session_kind
language sql
immutable
set search_path = ''
as $$
  select case c
    when 'meet_up' then 'meet_up'::public.session_kind
    when 'convoy' then 'group_ride'::public.session_kind
    when 'community_event' then 'community_event'::public.session_kind
    when 'track_day' then 'track_day_multiplayer'::public.session_kind
    when 'track_session' then 'track_day_multiplayer'::public.session_kind
    when 'drag_event' then 'drag_race_multiplayer'::public.session_kind
  end
$$;

-- ============================================================================
-- 2. EXTEND public.sessions SAFELY (BACKFILL LEGACY ROWS WITHOUT DATA LOSS)
-- ============================================================================
alter table public.sessions
  add column session_kind public.session_kind,
  add column touring_checkpoints jsonb,
  add column drag_config jsonb,
  add column track_route_mode text not null default 'preset_circuit',
  add column custom_venue_route_id uuid references public.routes (id) on delete set null,
  add column payment_status text;

-- Safe deterministic backfill of every existing historical session record
update public.sessions
   set session_kind = public.legacy_category_to_session_kind(category),
       drag_config = case
         when category = 'drag_event' then jsonb_build_object('distance_m', 402, 'timing_mode', 'standing_start')
         else null
       end
 where session_kind is null;

-- Allow capacity = 1 for SOLO race sessions while preserving capacity 2..500 for all other sessions
alter table public.sessions drop constraint sessions_capacity_range;
alter table public.sessions add constraint sessions_capacity_range check (
  (coalesce(session_kind, public.legacy_category_to_session_kind(category)) in ('track_day_solo', 'drag_race_solo') and capacity between 1 and 500)
  or (coalesce(session_kind, public.legacy_category_to_session_kind(category)) not in ('track_day_solo', 'drag_race_solo') and capacity between 2 and 500)
);

-- Product rule constraints
alter table public.sessions add constraint sessions_track_route_mode_values check (
  track_route_mode in ('preset_circuit', 'custom_venue_route')
);
alter table public.sessions add constraint sessions_custom_venue_route_consistent check (
  (track_route_mode = 'preset_circuit' and custom_venue_route_id is null)
  or (
    track_route_mode = 'custom_venue_route'
    and coalesce(session_kind, public.legacy_category_to_session_kind(category)) in ('track_day_solo', 'track_day_multiplayer')
    and venue_id is not null
  )
);
alter table public.sessions add constraint sessions_touring_checkpoints_only_touring check (
  touring_checkpoints is null or session_kind = 'touring'
);
alter table public.sessions add constraint sessions_drag_config_only_drag check (
  drag_config is null or coalesce(session_kind, public.legacy_category_to_session_kind(category)) in ('drag_race_solo', 'drag_race_multiplayer')
);
-- Payment functionality strictly disabled / coming soon for Premium Events until implemented
alter table public.sessions add constraint sessions_payment_status_coming_soon check (
  (session_kind = 'premium_event' and payment_status = 'coming_soon')
  or (coalesce(session_kind, public.legacy_category_to_session_kind(category)) <> 'premium_event' and payment_status is null)
);

create index sessions_premium_global_idx
  on public.sessions (starts_at asc, id)
  where session_kind = 'premium_event' and status in ('published', 'open', 'full');

-- Validators for touring_checkpoints, drag_config, and custom venue-bound routes
create function public.validate_touring_checkpoints(p_checkpoints jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_len integer;
  v_item jsonb;
  v_name text;
  v_lat double precision;
  v_lng double precision;
  v_note text;
  v_i integer;
begin
  if p_checkpoints is null or pg_catalog.jsonb_typeof(p_checkpoints) <> 'array' then
    raise exception 'touring sessions require at least one checkpoint' using errcode = '23514';
  end if;
  v_len := pg_catalog.jsonb_array_length(p_checkpoints);
  if v_len < 1 or v_len > 20 then
    raise exception 'touring sessions must have between 1 and 20 checkpoints' using errcode = '23514';
  end if;
  for v_i in 0..(v_len - 1) loop
    v_item := p_checkpoints -> v_i;
    if pg_catalog.jsonb_typeof(v_item) <> 'object' then
      raise exception 'invalid touring checkpoint entry' using errcode = '23514';
    end if;
    v_name := pg_catalog.btrim(coalesce(v_item ->> 'name', ''));
    if pg_catalog.char_length(v_name) < 1 or pg_catalog.char_length(v_name) > 80 then
      raise exception 'each touring checkpoint needs a name (1-80 characters)' using errcode = '23514';
    end if;
    if pg_catalog.jsonb_typeof(v_item -> 'lat') <> 'number' or pg_catalog.jsonb_typeof(v_item -> 'lng') <> 'number' then
      raise exception 'each touring checkpoint requires numeric coordinates' using errcode = '23514';
    end if;
    v_lat := (v_item ->> 'lat')::double precision;
    v_lng := (v_item ->> 'lng')::double precision;
    if not (v_lat between -11.5 and 6.5 and v_lng between 94.5 and 141.5) then
      raise exception 'touring checkpoint coordinates must lie within Indonesia' using errcode = '23514';
    end if;
    v_note := v_item ->> 'note';
    if v_note is not null and pg_catalog.char_length(v_note) > 200 then
      raise exception 'touring checkpoint note must be at most 200 characters' using errcode = '23514';
    end if;
  end loop;
end $$;

create function public.validate_drag_config(p_config jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_dist integer;
  v_mode text;
  v_tree text;
begin
  if p_config is null or pg_catalog.jsonb_typeof(p_config) <> 'object' then
    raise exception 'drag race sessions require distance and timing configuration' using errcode = '23514';
  end if;
  if pg_catalog.jsonb_typeof(p_config -> 'distance_m') <> 'number' then
    raise exception 'drag distance must be a supported distance in metres' using errcode = '23514';
  end if;
  v_dist := (p_config ->> 'distance_m')::integer;
  if v_dist not in (201, 402, 500, 800, 1000) then
    raise exception 'drag distance must be one of 201, 402, 500, 800 or 1000 metres' using errcode = '23514';
  end if;
  v_mode := p_config ->> 'timing_mode';
  if v_mode not in ('standing_start', 'rolling_start') then
    raise exception 'drag timing mode must be standing_start or rolling_start' using errcode = '23514';
  end if;
  v_tree := p_config ->> 'tree_mode';
  if v_tree is not null and v_tree not in ('pro', 'sportsman') then
    raise exception 'drag tree mode must be pro or sportsman' using errcode = '23514';
  end if;
end $$;

-- Strictly validates that a custom venue-bound Track Day route is owned by organizer
-- AND lies completely inside the approved, verified venue boundary (never weakens venue validation).
create function public.session_assert_custom_venue_route(
  p_organizer_id uuid,
  p_approved_venue_id uuid,
  p_route_id uuid
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cat_id uuid;
  v_boundary extensions.geometry;
  v_route_geom extensions.geography;
begin
  if p_route_id is null then
    raise exception 'custom venue route requires a saved route' using errcode = '23514';
  end if;
  select catalogue_venue_id into v_cat_id
    from public.approved_venues
   where id = p_approved_venue_id and verification_status = 'verified' and is_closed_course = true;
  if not found or v_cat_id is null then
    raise exception 'venue is not linked to an approved closed-course boundary' using errcode = '23514';
  end if;
  select boundary into v_boundary
    from public.venue_boundaries
   where venue_id = v_cat_id and lifecycle_status = 'approved' and verification_status = 'verified';
  if not found or v_boundary is null then
    raise exception 'the venue boundary is not approved and verified' using errcode = '23514';
  end if;
  select geometry into v_route_geom
    from public.routes
   where id = p_route_id and owner_id = p_organizer_id;
  if not found or v_route_geom is null then
    raise exception 'custom venue route not found' using errcode = 'P0002';
  end if;
  if not extensions.st_coveredby(v_route_geom::extensions.geometry, v_boundary) then
    raise exception 'custom venue route must lie completely inside the approved venue boundary' using errcode = '23514';
  end if;
end $$;

revoke all on function
  public.validate_touring_checkpoints(jsonb),
  public.validate_drag_config(jsonb),
  public.session_assert_custom_venue_route(uuid, uuid, uuid)
from public, anon, authenticated;
grant execute on function
  public.validate_touring_checkpoints(jsonb),
  public.validate_drag_config(jsonb),
  public.session_assert_custom_venue_route(uuid, uuid, uuid)
to authenticated;

-- Update sessions_before_insert to auto-sync session_kind <-> category and enforce new product rules
-- while preserving 100% of existing venue, track, Indonesia bbox, and active-session cap guards.
create or replace function public.sessions_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_closed boolean;
  v_types public.session_category[];
  v_loc extensions.geography;
  v_expected_cat public.session_category;
begin
  -- Synchronize session_kind <-> legacy category safely
  if new.session_kind is null then
    if new.category is null then
      raise exception 'session kind or category is required' using errcode = '23514';
    end if;
    new.session_kind := public.legacy_category_to_session_kind(new.category);
  elsif new.category is null then
    new.category := public.session_kind_to_legacy_category(new.session_kind);
  else
    v_expected_cat := public.session_kind_to_legacy_category(new.session_kind);
    -- Allow legacy track_session category paired with track_day_multiplayer
    if new.category <> v_expected_cat and not (new.category = 'track_session' and new.session_kind = 'track_day_multiplayer') then
      raise exception 'session kind does not match category' using errcode = '23514';
    end if;
  end if;

  -- Enforce Premium Event payment disabled / coming soon
  if new.session_kind = 'premium_event' then
    new.payment_status := 'coming_soon';
  else
    new.payment_status := null;
  end if;

  -- Enforce Touring checkpoints
  if new.session_kind = 'touring' then
    perform public.validate_touring_checkpoints(new.touring_checkpoints);
  else
    new.touring_checkpoints := null;
  end if;

  -- Enforce Drag Race configuration (legacy category-only inserts receive safe default)
  if new.session_kind in ('drag_race_solo', 'drag_race_multiplayer') then
    if new.drag_config is null then
      new.drag_config := pg_catalog.jsonb_build_object('distance_m', 402, 'timing_mode', 'standing_start');
    end if;
    perform public.validate_drag_config(new.drag_config);
  else
    new.drag_config := null;
  end if;

  if new.starts_at <= now() then raise exception 'session must start in the future' using errcode = '23514'; end if;
  if new.venue_id is not null then
    select is_closed_course, permitted_event_types, location into v_closed, v_types, v_loc
      from public.approved_venues where id = new.venue_id and verification_status = 'verified';
    if not found then raise exception 'venue is not verified' using errcode = '23514'; end if;
    if public.session_group(new.category) = 'compete' and not (v_closed and new.category = any (v_types)) then
      raise exception 'venue is not an approved closed course for this category' using errcode = '23514';
    end if;
    if new.meeting_point is not null and not extensions.st_dwithin(new.meeting_point, v_loc, 2000) then
      raise exception 'meeting point must be within 2 km of the venue' using errcode = '23514';
    end if;
    new.public_location := v_loc;
    perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category); -- M6-C preserved
    if new.track_route_mode = 'custom_venue_route' then
      perform public.session_assert_custom_venue_route(new.organizer_id, new.venue_id, new.custom_venue_route_id);
    end if;
  elsif public.session_group(new.category) = 'compete' then
    raise exception 'this category requires an approved, verified venue' using errcode = '23514';
  else
    new.public_location := public.snap_to_grid(new.meeting_point, public.coarse_grid_deg(new.category));
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.organizer_id::text, 0));
  if (select count(*) from public.sessions where organizer_id = new.organizer_id and status in ('draft', 'published', 'open', 'full', 'in_progress')) >= 10 then
    raise exception 'active session limit reached' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.sessions_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if not public.session_transition_allowed(old.status, new.status) then
      raise exception 'illegal status change % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'published' and new.starts_at <= now() then raise exception 'cannot publish a session that already started' using errcode = '23514'; end if;
    if new.status = 'published' and (new.category = 'convoy' or new.session_kind in ('group_ride', 'touring')) and not public.session_has_route(new.id) then
      raise exception 'a convoy needs a route before it can be published' using errcode = '23514';
    end if;
    if new.status = 'published' and new.session_kind = 'touring' then
      perform public.validate_touring_checkpoints(new.touring_checkpoints);
    end if;
    if new.status = 'in_progress' and now() < new.starts_at - interval '2 hours' then
      raise exception 'a session can start at most 2 hours before its start time' using errcode = '23514';
    end if;
    if new.status in ('published', 'open', 'in_progress') and new.venue_id is not null then
      perform 1 from public.approved_venues where id = new.venue_id and verification_status = 'verified'
        and (public.session_group(new.category) <> 'compete' or (is_closed_course and new.category = any (permitted_event_types)));
      if not found then raise exception 'venue is no longer approved for this session' using errcode = '23514'; end if;
      if public.session_group(new.category) = 'compete' then
        perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category);
      end if;
      if new.track_route_mode = 'custom_venue_route' then
        perform public.session_assert_custom_venue_route(new.organizer_id, new.venue_id, new.custom_venue_route_id);
      end if;
    end if;
  end if;

  if new.touring_checkpoints is distinct from old.touring_checkpoints and new.session_kind = 'touring' then
    perform public.validate_touring_checkpoints(new.touring_checkpoints);
  end if;
  if new.drag_config is distinct from old.drag_config and new.session_kind in ('drag_race_solo', 'drag_race_multiplayer') then
    perform public.validate_drag_config(new.drag_config);
  end if;

  if new.track_configuration_id is distinct from old.track_configuration_id then
    if current_user in ('authenticated', 'anon') then
      raise exception 'identity, category and location cannot be changed; delete the draft and create a new one' using errcode = '23514';
    end if;
    perform public.session_assert_track(new.venue_id, new.track_configuration_id, new.category);
  end if;

  if current_user in ('authenticated', 'anon') then
    if new.organizer_id is distinct from old.organizer_id or new.category is distinct from old.category
       or new.session_kind is distinct from old.session_kind or new.venue_id is distinct from old.venue_id
       or new.meeting_point is distinct from old.meeting_point or new.public_location is distinct from old.public_location
       or new.location_visibility is distinct from old.location_visibility or new.residential_confirmed is distinct from old.residential_confirmed
       or new.track_route_mode is distinct from old.track_route_mode or new.custom_venue_route_id is distinct from old.custom_venue_route_id
       or new.payment_status is distinct from old.payment_status then
      raise exception 'identity, category and location cannot be changed; delete the draft and create a new one' using errcode = '23514';
    end if;
    if old.status <> 'draft' and (
      new.vehicle_kind is distinct from old.vehicle_kind or new.starts_at is distinct from old.starts_at
      or new.ends_at is distinct from old.ends_at or new.capacity is distinct from old.capacity
      or new.area_label is distinct from old.area_label or new.destination_label is distinct from old.destination_label
      or new.touring_checkpoints is distinct from old.touring_checkpoints or new.drag_config is distinct from old.drag_config
    ) then
      raise exception 'only the wording can change after a session leaves draft' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

-- Explicit column grants on public.sessions (keeps meeting_point, public_location, touring_checkpoints excluded from table-wide SELECT)
grant select (session_kind, drag_config, track_route_mode, payment_status) on public.sessions to authenticated;
grant insert (session_kind, touring_checkpoints, drag_config, track_route_mode, custom_venue_route_id) on public.sessions to authenticated;
grant update (touring_checkpoints, drag_config) on public.sessions to authenticated;

-- Extended owner/participant metadata RPC (keeps get_my_session / get_joined_session exact legacy projections intact)
create function public.get_session_revamp_meta(p_session_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select pg_catalog.jsonb_build_object(
    'session_kind', s.session_kind,
    'touring_checkpoints', s.touring_checkpoints,
    'drag_config', s.drag_config,
    'track_route_mode', s.track_route_mode,
    'custom_venue_route_id', s.custom_venue_route_id,
    'payment_status', s.payment_status
  )
  from public.sessions s
  where s.id = p_session_id
    and auth.uid() is not null
    and (
      s.organizer_id = auth.uid()
      or (
        s.status in ('open', 'full', 'in_progress')
        and s.ends_at > now()
        and exists (
          select 1 from public.session_participants sp
          where sp.session_id = s.id and sp.user_id = auth.uid() and sp.status = 'active'
        )
      )
    )
$$;

revoke all on function public.get_session_revamp_meta(uuid) from public, anon;
grant execute on function public.get_session_revamp_meta(uuid) to authenticated;

-- ============================================================================
-- 3. GLOBAL PREMIUM EVENTS DISCOVERY (BEYOND 100 KM RADIUS, PUBLIC-SAFE)
-- ============================================================================
create function public.sessions_global_premium(
  p_lat double precision default null,
  p_lng double precision default null,
  p_vehicle_kind public.vehicle_kind default null,
  p_within text default null,
  p_sort text default 'starts_at'
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_cap constant integer := 200;
  v_origin extensions.geography := null;
  v_within interval;
  v_sort text;
  v_features jsonb;
  v_truncated boolean;
begin
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'both lat and lng are required when supplying coordinates' using errcode = '22023';
  end if;
  if p_lat is not null then
    if not (p_lat between -90 and 90 and p_lng between -180 and 180) then
      raise exception 'coordinates out of range' using errcode = '22023';
    end if;
    v_origin := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  end if;
  if p_within is null then
    v_within := null;
  elsif p_within = '24h' then
    v_within := interval '24 hours';
  elsif p_within = '7d' then
    v_within := interval '7 days';
  elsif p_within = '30d' then
    v_within := interval '30 days';
  else
    raise exception 'unknown time window' using errcode = '22023';
  end if;
  v_sort := coalesce(p_sort, 'starts_at');
  if v_sort not in ('starts_at', 'distance') then
    raise exception 'unknown sort order' using errcode = '22023';
  end if;

  with candidates as (
    select
      s.id,
      s.category,
      s.session_kind,
      s.vehicle_kind,
      s.status,
      s.starts_at,
      s.ends_at,
      s.capacity,
      s.venue_id,
      v.name as venue_name,
      s.payment_status,
      extensions.st_x(s.public_location::extensions.geometry) as x,
      extensions.st_y(s.public_location::extensions.geometry) as y,
      case when v_origin is not null then extensions.st_distance(s.public_location, v_origin) else null end as dist_exact_m,
      (
        s.status = 'open'
        and s.ends_at > now()
        and not exists (select 1 from public.session_checkins c where c.session_id = s.id)
      ) as accepts_requests
    from public.sessions s
    left join public.approved_venues v on v.id = s.venue_id
    where s.session_kind = 'premium_event'
      and s.status in ('published', 'open', 'full')
      and s.ends_at > now()
      and (s.venue_id is null or public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id))
      and (p_vehicle_kind is null or s.vehicle_kind is null or s.vehicle_kind = p_vehicle_kind)
      and (v_within is null or (s.starts_at >= now() and s.starts_at < now() + v_within))
  ), ordered as (
    select
      c.*,
      case when c.dist_exact_m is not null then greatest(0, round(c.dist_exact_m)::integer) else null end as distance_m
    from candidates c
    order by
      case when v_sort = 'distance' and c.dist_exact_m is not null then c.dist_exact_m else null end asc nulls last,
      c.starts_at asc,
      c.id asc
    limit c_cap + 1
  ), numbered as (
    select
      ordered.*,
      row_number() over (
        order by
          case when v_sort = 'distance' and dist_exact_m is not null then dist_exact_m else null end asc nulls last,
          starts_at asc,
          id asc
      ) as rn
    from ordered
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'type', 'Feature',
          'geometry', jsonb_build_object(
            'type', 'Point',
            'coordinates', jsonb_build_array(
              trim_scale(round(x::numeric, 6)),
              trim_scale(round(y::numeric, 6))
            )
          ),
          'properties', jsonb_build_object(
            'id', id,
            'category', category,
            'session_kind', session_kind,
            'vehicle_kind', vehicle_kind,
            'status', status,
            'starts_at', starts_at,
            'ends_at', ends_at,
            'capacity', capacity,
            'venue_id', venue_id,
            'venue_name', venue_name,
            'distance_m', distance_m,
            'accepts_requests', accepts_requests,
            'payment_status', payment_status
          )
        )
        order by rn
      ) filter (where rn <= c_cap),
      '[]'::jsonb
    ),
    coalesce(bool_or(rn > c_cap), false)
  into v_features, v_truncated
  from numbered;

  return jsonb_build_object(
    'type', 'FeatureCollection',
    'scope', 'global_premium',
    'sort', v_sort,
    'truncated', v_truncated,
    'features', v_features
  );
end $$;

revoke all on function public.sessions_global_premium(double precision, double precision, public.vehicle_kind, text, text) from public;
grant execute on function public.sessions_global_premium(double precision, double precision, public.vehicle_kind, text, text) to anon, authenticated;

-- ============================================================================
-- 4. GARAGE DEFAULT VEHICLE + PARTICIPATION VEHICLE SELECTION & SNAPSHOTS
-- ============================================================================
alter table public.vehicles
  add column is_default boolean not null default false;

create unique index vehicles_one_default_per_owner
  on public.vehicles (owner_id)
  where is_default = true;

-- Atomic owner-only RPC to set a default Garage vehicle
create function public.set_default_vehicle(p_vehicle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('default_vehicle:' || auth.uid()::text, 0));
  perform 1 from public.vehicles where id = p_vehicle_id and owner_id = auth.uid() for update;
  if not found then raise exception 'vehicle not found' using errcode = 'P0002'; end if;
  update public.vehicles set is_default = false where owner_id = auth.uid() and is_default = true and id <> p_vehicle_id;
  update public.vehicles set is_default = true where id = p_vehicle_id and owner_id = auth.uid();
end $$;

revoke all on function public.set_default_vehicle(uuid) from public, anon;
grant execute on function public.set_default_vehicle(uuid) to authenticated;

-- Helper: build immutable vehicle snapshot JSONB server-side from public.vehicles
create function public.build_vehicle_snapshot(p_vehicle public.vehicles)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', p_vehicle.id,
    'kind', p_vehicle.kind,
    'make', p_vehicle.make,
    'model', p_vehicle.model,
    'year', p_vehicle.year,
    'label', p_vehicle.make || ' ' || p_vehicle.model || ' (' || p_vehicle.year::text || ')',
    'cover_photo_path', p_vehicle.cover_photo_path,
    'spec_source', p_vehicle.spec_source
  )
$$;
revoke all on function public.build_vehicle_snapshot(public.vehicles) from public, anon, authenticated;

-- Persist selected vehicle + immutable historical snapshot on join requests & participants
alter table public.session_join_requests
  add column vehicle_id uuid references public.vehicles (id) on delete set null,
  add column vehicle_snapshot jsonb;

alter table public.session_participants
  add column vehicle_id uuid references public.vehicles (id) on delete set null,
  add column vehicle_snapshot jsonb;

grant select (vehicle_id, vehicle_snapshot) on public.session_join_requests to authenticated;
grant select (vehicle_id, vehicle_snapshot) on public.session_participants to authenticated;

-- Allow active participant to update ONLY their own vehicle_id + vehicle_snapshot while active (via RPC below);
-- ended memberships and identity columns remain strictly frozen.
create or replace function public.session_participants_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare s record; r record;
begin
  if tg_op = 'INSERT' then
    select organizer_id, status, capacity into s from public.sessions where id = new.session_id for update;
    if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
    if new.status <> 'active' then raise exception 'a participant starts as active' using errcode = '23514'; end if;
    if s.status not in ('open', 'full') then raise exception 'session is not accepting participants' using errcode = '23514'; end if;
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

  -- UPDATE: ended memberships are permanently frozen (except FK ON DELETE SET NULL on vehicle_id)
  if old.status <> 'active' then
    if new.status is not distinct from old.status
       and new.session_id is not distinct from old.session_id
       and new.user_id is not distinct from old.user_id
       and new.request_id is not distinct from old.request_id
       and new.joined_at is not distinct from old.joined_at
       and new.ended_at is not distinct from old.ended_at
       and new.vehicle_snapshot is not distinct from old.vehicle_snapshot
       and old.vehicle_id is not null and new.vehicle_id is null then
      return new; -- allow ON DELETE SET NULL when historical vehicle is deleted from garage; snapshot remains intact!
    end if;
    raise exception 'ended membership cannot be changed' using errcode = '23514';
  end if;

  if new.session_id is distinct from old.session_id or new.user_id is distinct from old.user_id or new.request_id is distinct from old.request_id or new.joined_at is distinct from old.joined_at then
    raise exception 'membership identity cannot be changed' using errcode = '23514';
  end if;

  if new.status = 'active' then
    -- Permit active participant vehicle update (or ON DELETE SET NULL on vehicle_id) while preserving snapshot
    if (new.vehicle_id is distinct from old.vehicle_id or new.vehicle_snapshot is distinct from old.vehicle_snapshot)
       and new.ended_at is not distinct from old.ended_at then
      return new;
    end if;
    raise exception 'an active membership can only end' using errcode = '23514';
  end if;
  return new;
end $$;

-- Preserve ON DELETE SET NULL on resolved session_join_requests.vehicle_id without breaking frozen request history
create or replace function public.join_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then raise exception 'a request starts as pending' using errcode = '23514'; end if;
    if exists (select 1 from public.sessions where id = new.session_id and organizer_id = new.requester_id) then
      raise exception 'organizers cannot join their own session' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.status <> 'pending' then
    if new.status is not distinct from old.status
       and new.session_id is not distinct from old.session_id
       and new.requester_id is not distinct from old.requester_id
       and new.resolved_at is not distinct from old.resolved_at
       and new.created_at is not distinct from old.created_at
       and new.vehicle_snapshot is not distinct from old.vehicle_snapshot
       and old.vehicle_id is not null and new.vehicle_id is null then
      return new; -- allow ON DELETE SET NULL when vehicle is deleted from garage; snapshot stays preserved
    end if;
    raise exception 'a resolved request cannot be changed' using errcode = '23514';
  end if;
  if new.session_id is distinct from old.session_id or new.requester_id is distinct from old.requester_id or new.created_at is distinct from old.created_at then
    raise exception 'a request cannot be moved to another session or person' using errcode = '23514';
  end if;
  return new;
end $$;

-- New Garage-enforcing join request RPC:
-- Requires a registered Garage vehicle (uses selected p_vehicle_id, or caller's default/newest vehicle),
-- validates ownership and session vehicle_kind compatibility, and persists an immutable vehicle_snapshot.
create function public.request_to_join_with_vehicle(
  p_session_id uuid,
  p_vehicle_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  v public.vehicles;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select organizer_id, status, ends_at, vehicle_kind into s
    from public.sessions
   where id = p_session_id and status in ('published', 'open', 'full')
   for share;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.organizer_id = auth.uid() then raise exception 'organizers cannot join their own session' using errcode = '23514'; end if;
  if s.status <> 'open' then raise exception 'session is not accepting join requests' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;

  if p_vehicle_id is not null then
    select * into v from public.vehicles where id = p_vehicle_id and owner_id = auth.uid();
    if not found then
      raise exception 'selected vehicle not found in your garage' using errcode = '23514';
    end if;
  else
    select * into v
      from public.vehicles
     where owner_id = auth.uid()
       and (s.vehicle_kind is null or kind = s.vehicle_kind)
     order by is_default desc, created_at desc
     limit 1;
    if not found then
      if exists (select 1 from public.vehicles where owner_id = auth.uid()) then
        raise exception 'selected vehicle kind does not match session requirement' using errcode = '23514';
      end if;
      raise exception 'vehicle registration required in garage before joining' using errcode = '23514';
    end if;
  end if;

  if s.vehicle_kind is not null and v.kind <> s.vehicle_kind then
    raise exception 'selected vehicle kind does not match session requirement' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('join_requests:' || auth.uid()::text, 0));
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active') then
    raise exception 'you are already a participant' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_join_requests where session_id = p_session_id and requester_id = auth.uid() and status = 'rejected') then
    raise exception 'your request to join this session was declined' using errcode = '23514';
  end if;
  if exists (select 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'removed') then
    raise exception 'you were removed from this session' using errcode = '23514';
  end if;
  if (select count(*) from public.session_join_requests where requester_id = auth.uid() and status = 'pending') >= 20 then
    raise exception 'too many pending join requests' using errcode = '23514';
  end if;

  begin
    insert into public.session_join_requests (session_id, requester_id, vehicle_id, vehicle_snapshot)
    values (p_session_id, auth.uid(), v.id, public.build_vehicle_snapshot(v))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'a join request is already pending' using errcode = '23505';
  end;
  return v_id;
end $$;

-- Update approve_join_request so approved participation rows inherit the requester's vehicle_id & vehicle_snapshot
create or replace function public.approve_join_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_sid uuid; s record; r record; v_taken integer; v_pid uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_join_requests where id = p_request_id;
  select organizer_id, status, capacity, ends_at into s from public.sessions where id = v_sid and organizer_id = auth.uid() for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  select id, requester_id, status, vehicle_id, vehicle_snapshot into r from public.session_join_requests where id = p_request_id for update;
  if r.status <> 'pending' then raise exception 'request is not pending' using errcode = '23514'; end if;
  if s.status not in ('open', 'full') then raise exception 'session is not accepting approvals' using errcode = '23514'; end if;
  if s.ends_at <= now() then raise exception 'session has ended' using errcode = '23514'; end if;
  select count(*) into v_taken from public.session_participants where session_id = v_sid and status = 'active';
  if v_taken >= s.capacity then raise exception 'session is full' using errcode = '23514'; end if;
  update public.session_join_requests set status = 'approved', resolved_at = now() where id = p_request_id;
  insert into public.session_participants (session_id, user_id, request_id, vehicle_id, vehicle_snapshot)
  values (v_sid, r.requester_id, p_request_id, r.vehicle_id, r.vehicle_snapshot)
  returning id into v_pid;
  perform public.session_sync_seat_status(v_sid);
  return v_pid;
end $$;

-- Strictly owner-only RPC allowing an active participant to switch THEIR OWN selected vehicle before session end.
-- Organizers and other participants cannot change another user's selected vehicle.
create function public.update_my_participant_vehicle(
  p_session_id uuid,
  p_vehicle_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s record;
  p_id uuid;
  v public.vehicles;
  v_snap jsonb;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select status, ends_at, vehicle_kind into s from public.sessions where id = p_session_id for share;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  select id into p_id
    from public.session_participants
   where session_id = p_session_id and user_id = auth.uid() and status = 'active'
   for update;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  if s.status not in ('open', 'full', 'in_progress') or s.ends_at <= now() then
    raise exception 'session is no longer active' using errcode = '23514';
  end if;
  select * into v from public.vehicles where id = p_vehicle_id and owner_id = auth.uid();
  if not found then
    raise exception 'selected vehicle not found in your garage' using errcode = '23514';
  end if;
  if s.vehicle_kind is not null and v.kind <> s.vehicle_kind then
    raise exception 'selected vehicle kind does not match session requirement' using errcode = '23514';
  end if;
  v_snap := public.build_vehicle_snapshot(v);
  update public.session_participants
     set vehicle_id = v.id,
         vehicle_snapshot = v_snap
   where id = p_id;
  return v_snap;
end $$;

revoke all on function
  public.request_to_join_with_vehicle(uuid, uuid),
  public.update_my_participant_vehicle(uuid, uuid)
from public, anon;
grant execute on function
  public.request_to_join_with_vehicle(uuid, uuid),
  public.update_my_participant_vehicle(uuid, uuid)
to authenticated;
