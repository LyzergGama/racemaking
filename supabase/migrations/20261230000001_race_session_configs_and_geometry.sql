-- Phase 8 / M8-1: immutable race session configuration snapshots, participant geometry access during in_progress,
-- and account-deletion-safe snapshot retention (ADR 0019 §6).
-- Forward-only. No committed migration is edited; no existing RLS policy, trigger or private-access cutoff is weakened.

-- ------------------------------------------------------------------ 1. immutable snapshot table
create table public.race_session_configs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid unique references public.sessions (id) on delete set null,
  approved_venue_id uuid references public.approved_venues (id) on delete set null,
  catalogue_venue_id uuid references public.venues (id) on delete set null,
  track_configuration_id uuid references public.track_configurations (id) on delete set null,
  session_category public.session_category not null,
  session_starts_at timestamptz not null,
  session_ends_at timestamptz not null,
  venue_name text not null,
  venue_province text not null,
  track_name text not null,
  discipline public.motorsport_discipline not null,
  layout_kind public.track_layout_kind not null,
  direction public.track_direction not null,
  layout_length_m double precision not null,
  boundary extensions.geometry(MultiPolygon, 4326) not null,
  layout extensions.geometry(LineString, 4326) not null,
  start_finish_line extensions.geometry(LineString, 4326) not null,
  finish_line extensions.geometry(LineString, 4326),
  geometry_sha256 text not null,
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  constraint race_session_configs_compete_only check (public.session_group(session_category) = 'compete'),
  constraint race_session_configs_schedule_order check (session_ends_at > session_starts_at),
  constraint race_session_configs_closed_after_start check (closed_at is null or closed_at >= started_at),
  constraint race_session_configs_length_positive check (layout_length_m > 0),
  constraint race_session_configs_finish_consistent check (
    (layout_kind = 'closed_circuit' and finish_line is null)
    or (layout_kind = 'point_to_point' and finish_line is not null)
  )
);

create index race_session_configs_track_idx
  on public.race_session_configs (track_configuration_id)
  where track_configuration_id is not null;

alter table public.race_session_configs enable row level security;
revoke all on public.race_session_configs from public, anon, authenticated;

-- ------------------------------------------------------------------ 2. snapshot immutability trigger
-- Blocks DELETE unconditionally and blocks UPDATE on every immutable snapshot column.
-- Allows ONLY:
--   1. single write-once transition of closed_at (NULL -> timestamptz) when the session closes;
--   2. ON DELETE SET NULL cascade (non-null -> NULL) on the four optional parent FK columns so
--      organizer account deletion (auth.users -> profiles -> sessions) never breaks.
create function public.race_session_configs_immutable_guard() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'race session configuration snapshots cannot be deleted' using errcode = '23514';
  end if;

  if new.id is distinct from old.id
     or new.session_category is distinct from old.session_category
     or new.session_starts_at is distinct from old.session_starts_at
     or new.session_ends_at is distinct from old.session_ends_at
     or new.venue_name is distinct from old.venue_name
     or new.venue_province is distinct from old.venue_province
     or new.track_name is distinct from old.track_name
     or new.discipline is distinct from old.discipline
     or new.layout_kind is distinct from old.layout_kind
     or new.direction is distinct from old.direction
     or new.layout_length_m is distinct from old.layout_length_m
     or not extensions.st_equals(new.boundary, old.boundary)
     or not extensions.st_equals(new.layout, old.layout)
     or not extensions.st_equals(new.start_finish_line, old.start_finish_line)
     or (old.finish_line is null) is distinct from (new.finish_line is null)
     or (old.finish_line is not null and not extensions.st_equals(new.finish_line, old.finish_line))
     or new.geometry_sha256 is distinct from old.geometry_sha256
     or new.started_at is distinct from old.started_at then
    raise exception 'race session configuration snapshot geometry and metadata are immutable' using errcode = '23514';
  end if;

  -- Optional parent FK columns may only transition non-null -> NULL (ON DELETE SET NULL). Repointing is forbidden.
  if (new.session_id is distinct from old.session_id and not (old.session_id is not null and new.session_id is null))
     or (new.approved_venue_id is distinct from old.approved_venue_id and not (old.approved_venue_id is not null and new.approved_venue_id is null))
     or (new.catalogue_venue_id is distinct from old.catalogue_venue_id and not (old.catalogue_venue_id is not null and new.catalogue_venue_id is null))
     or (new.track_configuration_id is distinct from old.track_configuration_id and not (old.track_configuration_id is not null and new.track_configuration_id is null)) then
    raise exception 'race session configuration snapshot references cannot be repointed' using errcode = '23514';
  end if;

  -- closed_at is write-once (NULL -> non-null).
  if new.closed_at is distinct from old.closed_at and old.closed_at is not null then
    raise exception 'race session configuration closed_at cannot be changed once set' using errcode = '23514';
  end if;

  return new;
end $$;

revoke all on function public.race_session_configs_immutable_guard() from public, anon, authenticated;

create trigger race_session_configs_immutable
  before update or delete on public.race_session_configs
  for each row execute function public.race_session_configs_immutable_guard();

-- ------------------------------------------------------------------ 3. atomic snapshot creation & closing on session transitions
-- Runs AFTER UPDATE OF status on public.sessions while session_assert_track's FOR SHARE locks
-- on approved_venues, venues, venue_boundaries and track_configurations are still held.
create function public.sessions_race_config_lifecycle() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  av public.approved_venues;
  v public.venues;
  b public.venue_boundaries;
  t public.track_configurations;
  v_digest text;
begin
  if new.status = 'in_progress'
     and old.status is distinct from 'in_progress'
     and public.session_group(new.category) = 'compete' then
    select * into av from public.approved_venues where id = new.venue_id;
    if not found or av.catalogue_venue_id is null then
      raise exception 'cannot snapshot race session: approved venue or catalogue link missing' using errcode = '23514';
    end if;

    select * into v from public.venues where id = av.catalogue_venue_id;
    select * into b from public.venue_boundaries where venue_id = v.id;
    select * into t from public.track_configurations where id = new.track_configuration_id;

    if v.id is null or b.id is null or t.id is null then
      raise exception 'cannot snapshot race session: venue boundary or track configuration missing' using errcode = '23514';
    end if;

    v_digest := pg_catalog.encode(
      pg_catalog.sha256(
        extensions.st_asewkb(b.boundary)
        || extensions.st_asewkb(t.layout)
        || extensions.st_asewkb(t.start_finish_line)
        || coalesce(extensions.st_asewkb(t.finish_line), '\x'::bytea)
        || pg_catalog.convert_to(t.layout_kind::text || ':' || t.direction::text, 'UTF8')
      ),
      'hex'
    );

    insert into public.race_session_configs (
      session_id,
      approved_venue_id,
      catalogue_venue_id,
      track_configuration_id,
      session_category,
      session_starts_at,
      session_ends_at,
      venue_name,
      venue_province,
      track_name,
      discipline,
      layout_kind,
      direction,
      layout_length_m,
      boundary,
      layout,
      start_finish_line,
      finish_line,
      geometry_sha256,
      started_at
    ) values (
      new.id,
      av.id,
      v.id,
      t.id,
      new.category,
      new.starts_at,
      new.ends_at,
      av.name,
      av.province,
      t.name,
      t.discipline,
      t.layout_kind,
      t.direction,
      t.layout_length_m,
      b.boundary,
      t.layout,
      t.start_finish_line,
      t.finish_line,
      v_digest,
      now()
    )
    on conflict (session_id) do nothing;
  end if;

  if old.status = 'in_progress'
     and new.status in ('completed', 'cancelled', 'expired') then
    update public.race_session_configs
       set closed_at = now()
     where session_id = new.id
       and closed_at is null;
  end if;

  return null;
end $$;

revoke all on function public.sessions_race_config_lifecycle() from public, anon, authenticated;

create trigger sessions_zz_race_config_lifecycle
  after update of status on public.sessions
  for each row execute function public.sessions_race_config_lifecycle();

-- ------------------------------------------------------------------ 4. update get_session_venue_geometry
-- Preserves exact public 3-key projection ({venue:{name,province}, boundary, track}) and all existing rules,
-- while granting active participants access to the immutable snapshot during in_progress before ends_at.
create or replace function public.get_session_venue_geometry(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  s public.sessions;
  cfg public.race_session_configs;
  av public.approved_venues;
  v public.venues;
  b public.venue_boundaries;
  t public.track_configurations;
  v_boundary jsonb := null;
  v_track jsonb := null;
  v_is_organizer boolean := false;
  v_is_active_participant boolean := false;
  v_catalogue_public boolean := true;
begin
  if p_session_id is null then
    return null;
  end if;

  select * into s
  from public.sessions
  where id = p_session_id;

  if not found or s.venue_id is null then
    return null;
  end if;

  v_is_organizer := auth.uid() is not null
                    and s.organizer_id = auth.uid();

  if auth.uid() is not null and not v_is_organizer then
    v_is_active_participant := exists (
      select 1
      from public.session_participants p
      where p.session_id = s.id
        and p.user_id = auth.uid()
        and p.status = 'active'
    );
  end if;

  -- Immutable snapshot path for COMPETE sessions that have started.
  if public.session_group(s.category) = 'compete' then
    select * into cfg
    from public.race_session_configs
    where session_id = s.id;

    if found then
      if not (
        v_is_organizer
        or (v_is_active_participant and s.status = 'in_progress' and s.ends_at > now())
      ) then
        return null;
      end if;

      return jsonb_build_object(
        'venue', jsonb_build_object('name', cfg.venue_name, 'province', cfg.venue_province),
        'boundary', extensions.st_asgeojson(cfg.boundary, 6)::jsonb,
        'track', jsonb_build_object(
          'name', cfg.track_name,
          'discipline', cfg.discipline,
          'layout_kind', cfg.layout_kind,
          'direction', cfg.direction,
          'length_m', cfg.layout_length_m,
          'layout', extensions.st_asgeojson(cfg.layout, 6)::jsonb,
          'start_finish_line', extensions.st_asgeojson(cfg.start_finish_line, 6)::jsonb,
          'finish_line',
            case
              when cfg.finish_line is null then null
              else extensions.st_asgeojson(cfg.finish_line, 6)::jsonb
            end
        )
      );
    end if;
  end if;

  -- Pre-start sessions, RIDE sessions, or COMPETE sessions without a snapshot.
  if not (
    v_is_organizer
    or (
      s.status in ('published', 'open', 'full')
      and public.session_venue_listable(
        s.venue_id,
        s.category,
        s.track_configuration_id
      )
    )
    or (
      v_is_active_participant
      and s.status = 'in_progress'
      and s.ends_at > now()
      and public.session_venue_listable(
        s.venue_id,
        s.category,
        s.track_configuration_id
      )
    )
  ) then
    return null;
  end if;

  select * into av
  from public.approved_venues
  where id = s.venue_id;

  if not found then
    return null;
  end if;

  if av.catalogue_venue_id is not null then
    select * into v
    from public.venues
    where id = av.catalogue_venue_id;

    if found
       and v.lifecycle_status = 'approved'
       and v.verification_status = 'verified' then

      select * into b
      from public.venue_boundaries
      where venue_id = v.id;

      if found
         and b.lifecycle_status = 'approved'
         and b.verification_status = 'verified'
         and public.venue_boundary_problem(b.boundary) is null then
        v_boundary := extensions.st_asgeojson(b.boundary, 6)::jsonb;
      end if;
    else
      v_catalogue_public := false;
    end if;
  end if;

  -- A linked but unapproved/unverified catalogue venue is hidden
  -- from everyone except the session organizer.
  if not v_is_organizer and not v_catalogue_public then
    return null;
  end if;

  -- Track layout remains subject to the existing competitive-session rules.
  if public.session_group(s.category) = 'compete'
     and s.track_configuration_id is not null
     and public.track_session_problem(
       s.venue_id,
       s.track_configuration_id,
       s.category
     ) is null then

    select * into t
    from public.track_configurations
    where id = s.track_configuration_id;

    v_track := jsonb_build_object(
      'name', t.name,
      'discipline', t.discipline,
      'layout_kind', t.layout_kind,
      'direction', t.direction,
      'length_m', t.layout_length_m,
      'layout', extensions.st_asgeojson(t.layout, 6)::jsonb,
      'start_finish_line', extensions.st_asgeojson(t.start_finish_line, 6)::jsonb,
      'finish_line',
        case
          when t.finish_line is null then null
          else extensions.st_asgeojson(t.finish_line, 6)::jsonb
        end
    );
  end if;

  return jsonb_build_object(
    'venue', jsonb_build_object('name', av.name, 'province', av.province),
    'boundary', v_boundary,
    'track', v_track
  );
end
$function$;

-- ------------------------------------------------------------------ 5. dedicated timing-snapshot read RPC
-- Authenticated only. Returns the immutable snapshot (including config_id, track_configuration_id,
-- geometry_sha256, started_at, closed_at and high-precision gate coordinates) for:
--   - organizer of the session (any status once started);
--   - active participant ONLY while in_progress and strictly before ends_at.
create function public.get_race_session_config(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.sessions;
  cfg public.race_session_configs;
  v_is_organizer boolean := false;
  v_is_active_participant boolean := false;
begin
  if auth.uid() is null or p_session_id is null then
    return null;
  end if;

  select * into s from public.sessions where id = p_session_id;
  if not found or public.session_group(s.category) <> 'compete' then
    return null;
  end if;

  v_is_organizer := s.organizer_id = auth.uid();
  if not v_is_organizer then
    v_is_active_participant := exists (
      select 1
      from public.session_participants p
      where p.session_id = s.id
        and p.user_id = auth.uid()
        and p.status = 'active'
    );
  end if;

  if not (
    v_is_organizer
    or (v_is_active_participant and s.status = 'in_progress' and s.ends_at > now())
  ) then
    return null;
  end if;

  select * into cfg from public.race_session_configs where session_id = s.id;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'config_id', cfg.id,
    'session_id', cfg.session_id,
    'track_configuration_id', cfg.track_configuration_id,
    'session_category', cfg.session_category,
    'session_status', s.status,
    'session_starts_at', cfg.session_starts_at,
    'session_ends_at', cfg.session_ends_at,
    'venue_name', cfg.venue_name,
    'venue_province', cfg.venue_province,
    'track_name', cfg.track_name,
    'discipline', cfg.discipline,
    'layout_kind', cfg.layout_kind,
    'direction', cfg.direction,
    'layout_length_m', cfg.layout_length_m,
    'geometry_sha256', cfg.geometry_sha256,
    'started_at', cfg.started_at,
    'closed_at', cfg.closed_at,
    'boundary', extensions.st_asgeojson(cfg.boundary, 9)::jsonb,
    'layout', extensions.st_asgeojson(cfg.layout, 9)::jsonb,
    'start_finish_line', extensions.st_asgeojson(cfg.start_finish_line, 9)::jsonb,
    'finish_line',
      case
        when cfg.finish_line is null then null
        else extensions.st_asgeojson(cfg.finish_line, 9)::jsonb
      end
  );
end $$;

revoke all on function public.get_race_session_config(uuid) from public, anon;
grant execute on function public.get_race_session_config(uuid) to authenticated;
