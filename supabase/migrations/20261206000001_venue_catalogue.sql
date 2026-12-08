-- Phase 5 / M6-A: approved venue administration (catalogue). Forward-only; no committed migration is edited.
-- Scope: venue catalogue, lifecycle + verification (two independent fields), links, audit history, admin-only RPCs, 19 seed candidates.
-- NOT in scope: boundaries and track configurations (M6-B), route-to-track validation and RACE SESSION enforcement (M6-C).
-- This catalogue is separate from public.approved_venues (M1), which sessions still use unchanged. Nothing here makes a venue usable by a session.
-- Future rule (M6-C, not implemented here): no APPROVED venue with a matching APPROVED track configuration = no RACE SESSION.

create type public.venue_lifecycle as enum ('draft', 'under_review', 'approved', 'rejected', 'suspended', 'archived');
create type public.venue_verification_level as enum ('unverified', 'partially_verified', 'verified');
create type public.venue_type as enum ('circuit', 'karting_track', 'drag_strip', 'off_road_track', 'multi_use', 'other');
create type public.motorsport_discipline as enum ('road_racing', 'karting', 'drag_racing', 'drifting', 'motocross', 'supermoto', 'rally', 'autocross', 'time_attack', 'off_road', 'other');
create type public.venue_link_kind as enum ('official', 'verification_source');
create type public.venue_audit_action as enum ('created', 'updated', 'lifecycle_changed', 'verification_changed', 'link_added', 'link_removed');

-- Admin check used by RLS and the RPCs. Definer so it does not depend on the caller's own RLS on profiles.
create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ------------------------------------------------------------------ venues
-- Everything the owner has not supplied stays NULL. Coordinates are a REFERENCE point only (never a boundary, never used for authorization).
create table public.venues (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  alternative_names text[] not null default '{}',
  description text,
  venue_type public.venue_type,
  country text,
  province text,
  city text,
  address text,
  reference_lat double precision,
  reference_lng double precision,
  disciplines public.motorsport_discipline[] not null default '{}',
  lifecycle_status public.venue_lifecycle not null default 'draft',
  verification_status public.venue_verification_level not null default 'unverified',
  verified_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint venues_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  constraint venues_name_length check (char_length(name) between 1 and 120 and name = btrim(name)),
  constraint venues_alt_names_limit check (cardinality(alternative_names) <= 10 and char_length(array_to_string(alternative_names, '|')) <= 1200),
  constraint venues_description_length check (char_length(description) <= 2000),
  constraint venues_country_format check (country ~ '^[A-Z]{2}$'),
  constraint venues_place_length check (char_length(province) <= 80 and char_length(city) <= 80 and char_length(address) <= 300),
  constraint venues_reference_pair check ((reference_lat is null) = (reference_lng is null)),
  constraint venues_reference_range check (reference_lat between -90 and 90 and reference_lng between -180 and 180),
  constraint venues_disciplines_limit check (cardinality(disciplines) <= 11),
  constraint venues_verified_stamp check (verification_status = 'unverified' or verified_at is not null)
);
create unique index venues_slug_key on public.venues (slug);
-- Duplicate handling: one live venue per normalised name (case and repeated spaces ignored). An archived venue frees its name.
create unique index venues_name_live_key on public.venues (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) where lifecycle_status <> 'archived';
create index venues_lifecycle_idx on public.venues (lifecycle_status, verification_status);
create trigger venues_set_updated_at before update on public.venues for each row execute function public.set_updated_at();

create table public.venue_links (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete restrict,
  kind public.venue_link_kind not null,
  url text not null,
  label text,
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint venue_links_url_format check (url ~* '^https?://[^[:space:]]+$' and char_length(url) <= 2048),
  constraint venue_links_text_length check (char_length(label) <= 120 and char_length(note) <= 500),
  constraint venue_links_unique unique (venue_id, kind, url)
);
create index venue_links_venue_idx on public.venue_links (venue_id);

-- Append-only history. No FK to profiles on purpose: history must survive account deletion and can never be updated by a cascade.
create table public.venue_audit (
  id bigint generated always as identity primary key,
  venue_id uuid not null references public.venues (id) on delete restrict,
  action public.venue_audit_action not null,
  actor_id uuid, -- null for seeds and other privileged database work
  from_lifecycle public.venue_lifecycle,
  to_lifecycle public.venue_lifecycle,
  from_verification public.venue_verification_level,
  to_verification public.venue_verification_level,
  note text,
  changes jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index venue_audit_venue_idx on public.venue_audit (venue_id, id desc);
create function public.venue_audit_immutable() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'venue audit history is append-only' using errcode = '23514'; end $$;
create trigger venue_audit_no_change before update or delete on public.venue_audit for each row execute function public.venue_audit_immutable();

-- ------------------------------------------------------------------ guards
create function public.venue_transition_allowed(f public.venue_lifecycle, t public.venue_lifecycle) returns boolean language sql immutable set search_path = '' as $$
  select (f, t) in (
    ('draft', 'under_review'), ('draft', 'archived'),
    ('under_review', 'approved'), ('under_review', 'rejected'), ('under_review', 'draft'), ('under_review', 'archived'),
    ('approved', 'suspended'), ('approved', 'archived'),
    ('rejected', 'draft'), ('rejected', 'archived'),
    ('suspended', 'under_review'), ('suspended', 'archived'))
$$;

create function public.venues_before_insert() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.lifecycle_status <> 'draft' or new.verification_status <> 'unverified' then
    raise exception 'a new venue must start as draft and unverified' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger venues_ins before insert on public.venues for each row execute function public.venues_before_insert();

-- Applies to every writer, including the service role.
create function public.venues_before_update() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if new.slug is distinct from old.slug or new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by then
    raise exception 'slug and creation details cannot be changed' using errcode = '23514';
  end if;
  if new.lifecycle_status is distinct from old.lifecycle_status and not public.venue_transition_allowed(old.lifecycle_status, new.lifecycle_status) then
    raise exception 'illegal venue status change % -> %', old.lifecycle_status, new.lifecycle_status using errcode = '23514';
  end if;
  -- Any claim of verification needs at least one supporting source on record.
  if new.verification_status <> 'unverified' and not exists (select 1 from public.venue_links where venue_id = new.id and kind = 'verification_source') then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  -- Approval needs full verification, and an approved venue cannot be downgraded without suspending it first.
  if new.lifecycle_status = 'approved' and new.verification_status <> 'verified' then
    raise exception 'an approved venue must be verified' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger venues_upd before update on public.venues for each row execute function public.venues_before_update();

-- Links of an archived venue are frozen; the last verification source cannot be removed while the venue claims verification.
create function public.venue_links_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare v public.venues;
begin
  select * into v from public.venues where id = coalesce(new.venue_id, old.venue_id);
  if v.lifecycle_status = 'archived' then raise exception 'archived venues cannot be changed' using errcode = '23514'; end if;
  if tg_op = 'DELETE' and old.kind = 'verification_source' and v.verification_status <> 'unverified'
     and not exists (select 1 from public.venue_links where venue_id = old.venue_id and kind = 'verification_source' and id <> old.id) then
    raise exception 'verification needs at least one verification source' using errcode = '23514';
  end if;
  return coalesce(new, old);
end $$;
create trigger venue_links_guard before insert or delete on public.venue_links for each row execute function public.venue_links_guard();

-- ------------------------------------------------------------------ audit trigger
-- Every change by any writer is recorded. The RPCs pass a reason through a transaction-local setting.
create function public.venues_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_changes jsonb; v_note text := nullif(current_setting('racemaking.audit_note', true), '');
begin
  if tg_op = 'INSERT' then
    insert into public.venue_audit (venue_id, action, actor_id, to_lifecycle, to_verification, note) values (new.id, 'created', auth.uid(), new.lifecycle_status, new.verification_status, v_note);
    return null;
  end if;
  select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb) into v_changes
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o on o.key = n.key
   where n.value is distinct from o.value and n.key not in ('updated_at', 'updated_by');
  if v_changes = '{}'::jsonb then return null; end if;
  insert into public.venue_audit (venue_id, action, actor_id, from_lifecycle, to_lifecycle, from_verification, to_verification, note, changes) values (
    new.id,
    case when new.lifecycle_status is distinct from old.lifecycle_status then 'lifecycle_changed'::public.venue_audit_action
         when new.verification_status is distinct from old.verification_status then 'verification_changed'::public.venue_audit_action
         else 'updated'::public.venue_audit_action end,
    auth.uid(), old.lifecycle_status, new.lifecycle_status, old.verification_status, new.verification_status, v_note, v_changes);
  return null;
end $$;
create trigger venues_audit_ins after insert on public.venues for each row execute function public.venues_audit();
create trigger venues_audit_upd after update on public.venues for each row execute function public.venues_audit();

create function public.venue_links_audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.venue_links := coalesce(new, old);
begin
  insert into public.venue_audit (venue_id, action, actor_id, note, changes)
  values (r.venue_id, case tg_op when 'INSERT' then 'link_added'::public.venue_audit_action else 'link_removed'::public.venue_audit_action end,
          auth.uid(), nullif(current_setting('racemaking.audit_note', true), ''), jsonb_build_object('kind', r.kind, 'url', r.url));
  return null;
end $$;
create trigger venue_links_audit after insert or delete on public.venue_links for each row execute function public.venue_links_audit();

-- ------------------------------------------------------------------ access
-- No client write path: only the admin RPCs below. Reads are admin-only (this catalogue is not public in M6-A).
alter table public.venues enable row level security;
alter table public.venue_links enable row level security;
alter table public.venue_audit enable row level security;
revoke all on public.venues, public.venue_links, public.venue_audit from anon, authenticated;
grant select on public.venues, public.venue_links, public.venue_audit to authenticated;
create policy venues_select_admin on public.venues for select to authenticated using (public.is_admin());
create policy venue_links_select_admin on public.venue_links for select to authenticated using (public.is_admin());
create policy venue_audit_select_admin on public.venue_audit for select to authenticated using (public.is_admin());

-- ------------------------------------------------------------------ admin RPCs
create function public.venue_text(p jsonb, k text) returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(btrim(p ->> k), '\s+', ' ', 'g'), '')
$$;
create function public.venue_slugify(p text) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(trim(both '-' from regexp_replace(lower(p), '[^a-z0-9]+', '-', 'g')), 60), ''), 'venue')
$$;
create function public.venue_require_admin() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'administrator only' using errcode = '42501'; end if;
end $$;
revoke all on function public.venue_text(jsonb, text), public.venue_slugify(text), public.venue_require_admin() from public, anon, authenticated;

-- p_data holds the editable fields: name, alternative_names[], description, venue_type, country, province, city, address, reference_lat, reference_lng, disciplines[].
-- A missing key means NULL / empty. Bad values raise the underlying cast or CHECK error.
create function public.admin_create_venue(p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_name text := public.venue_text(p_data, 'name'); v_base text; v_slug text; v_n integer := 1; v_id uuid;
begin
  perform public.venue_require_admin();
  if v_name is null then raise exception 'name is required' using errcode = '23514'; end if;
  v_base := public.venue_slugify(v_name); v_slug := v_base;
  while exists (select 1 from public.venues where slug = v_slug) loop v_n := v_n + 1; v_slug := left(v_base, 70) || '-' || v_n; end loop;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.venues (slug, name, alternative_names, description, venue_type, country, province, city, address, reference_lat, reference_lng, disciplines, created_by, updated_by)
  values (v_slug, v_name,
    coalesce(array(select public.venue_text(jsonb_build_object('x', e), 'x') from jsonb_array_elements_text(coalesce(p_data -> 'alternative_names', '[]'::jsonb)) e where public.venue_text(jsonb_build_object('x', e), 'x') is not null), '{}'),
    public.venue_text(p_data, 'description'), public.venue_text(p_data, 'venue_type')::public.venue_type, upper(public.venue_text(p_data, 'country')),
    public.venue_text(p_data, 'province'), public.venue_text(p_data, 'city'), public.venue_text(p_data, 'address'),
    public.venue_text(p_data, 'reference_lat')::double precision, public.venue_text(p_data, 'reference_lng')::double precision,
    coalesce(array(select distinct e::public.motorsport_discipline from jsonb_array_elements_text(coalesce(p_data -> 'disciplines', '[]'::jsonb)) e), '{}'),
    auth.uid(), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.admin_update_venue(p_id uuid, p_data jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := public.venue_text(p_data, 'name');
begin
  perform public.venue_require_admin();
  if v_name is null then raise exception 'name is required' using errcode = '23514'; end if;
  perform 1 from public.venues where id = p_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  perform set_config('racemaking.audit_note', '', true);
  update public.venues set name = v_name,
    alternative_names = coalesce(array(select public.venue_text(jsonb_build_object('x', e), 'x') from jsonb_array_elements_text(coalesce(p_data -> 'alternative_names', '[]'::jsonb)) e where public.venue_text(jsonb_build_object('x', e), 'x') is not null), '{}'),
    description = public.venue_text(p_data, 'description'), venue_type = public.venue_text(p_data, 'venue_type')::public.venue_type, country = upper(public.venue_text(p_data, 'country')),
    province = public.venue_text(p_data, 'province'), city = public.venue_text(p_data, 'city'), address = public.venue_text(p_data, 'address'),
    reference_lat = public.venue_text(p_data, 'reference_lat')::double precision, reference_lng = public.venue_text(p_data, 'reference_lng')::double precision,
    disciplines = coalesce(array(select distinct e::public.motorsport_discipline from jsonb_array_elements_text(coalesce(p_data -> 'disciplines', '[]'::jsonb)) e), '{}'),
    updated_by = auth.uid()
  where id = p_id;
end $$;

-- Review, approve, reject, suspend, archive, return to draft: one entry point; the trigger holds the state machine and approval gate.
-- A reason is mandatory when the venue is rejected, suspended or archived.
create function public.admin_set_venue_lifecycle(p_id uuid, p_to public.venue_lifecycle, p_note text default null) returns public.venue_lifecycle language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform public.venue_require_admin();
  if p_to in ('rejected', 'suspended', 'archived') and v_note is null then raise exception 'a reason is required' using errcode = '23514'; end if;
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  perform 1 from public.venues where id = p_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.venues set lifecycle_status = p_to, updated_by = auth.uid() where id = p_id;
  return p_to;
end $$;

create function public.admin_set_venue_verification(p_id uuid, p_level public.venue_verification_level, p_note text default null) returns public.venue_verification_level language plpgsql security definer set search_path = '' as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform public.venue_require_admin();
  if char_length(v_note) > 500 then raise exception 'reason is too long' using errcode = '23514'; end if;
  perform 1 from public.venues where id = p_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  perform set_config('racemaking.audit_note', coalesce(v_note, ''), true);
  update public.venues set verification_status = p_level, updated_by = auth.uid(),
    verified_by = case when p_level = 'unverified' then null else auth.uid() end,
    verified_at = case when p_level = 'unverified' then null else now() end
  where id = p_id;
  return p_level;
end $$;

create function public.admin_add_venue_link(p_venue_id uuid, p_kind public.venue_link_kind, p_url text, p_label text default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform public.venue_require_admin();
  perform 1 from public.venues where id = p_venue_id for update;
  if not found then raise exception 'venue not found' using errcode = 'P0002'; end if;
  perform set_config('racemaking.audit_note', '', true);
  insert into public.venue_links (venue_id, kind, url, label, note, created_by)
  values (p_venue_id, p_kind, btrim(p_url), nullif(btrim(coalesce(p_label, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.admin_remove_venue_link(p_link_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_venue uuid;
begin
  perform public.venue_require_admin();
  select venue_id into v_venue from public.venue_links where id = p_link_id;
  if not found then raise exception 'link not found' using errcode = 'P0002'; end if;
  perform 1 from public.venues where id = v_venue for update; -- same lock order as the other RPCs: venue first
  perform set_config('racemaking.audit_note', '', true);
  delete from public.venue_links where id = p_link_id;
end $$;

revoke all on function public.admin_create_venue(jsonb), public.admin_update_venue(uuid, jsonb), public.admin_set_venue_lifecycle(uuid, public.venue_lifecycle, text),
  public.admin_set_venue_verification(uuid, public.venue_verification_level, text), public.admin_add_venue_link(uuid, public.venue_link_kind, text, text, text),
  public.admin_remove_venue_link(uuid) from public, anon;
grant execute on function public.admin_create_venue(jsonb), public.admin_update_venue(uuid, jsonb), public.admin_set_venue_lifecycle(uuid, public.venue_lifecycle, text),
  public.admin_set_venue_verification(uuid, public.venue_verification_level, text), public.admin_add_venue_link(uuid, public.venue_link_kind, text, text, text),
  public.admin_remove_venue_link(uuid) to authenticated;

-- ------------------------------------------------------------------ seed: 19 candidates (idempotent)
-- Only the names supplied by the project owner. Everything else is NULL and the status is DRAFT + UNVERIFIED: no coordinates, no type,
-- no disciplines, no sources. Sentul's three facilities are three separate rows. Safe to run any number of times: a row that already exists
-- (same slug, or same live name) is skipped and never overwritten, and no audit row is written for a skipped venue.
create function public.seed_venue_candidates() returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  perform set_config('racemaking.audit_note', 'Candidate seeded by M6-A (name only; nothing verified)', true);
  insert into public.venues (slug, name) values
    ('mandalika', 'Mandalika'), ('sentul-besar', 'Sentul Besar'), ('sentul-karting', 'Sentul Karting'), ('mijen', 'Mijen'), ('boyolali', 'Boyolali'),
    ('gelora-bung-tomo', 'Gelora Bung Tomo'), ('gery-mang', 'Gery Mang'), ('bukit-peusar', 'Bukit Peusar'), ('cibatu', 'Cibatu'), ('manggul', 'Manggul'),
    ('zabaq', 'Zabaq'), ('skyland', 'Skyland'), ('balipat', 'Balipat'), ('marido', 'Marido'), ('taman-pasir-panjang-indah', 'Taman Pasir Panjang Indah'),
    ('kalan', 'Kalan'), ('puncak-mario', 'Puncak Mario'), ('fregeb-waninggap-sai-gau-tak', 'Fregeb Waninggap Sai Gau Tak'), ('sentul-drag', 'Sentul Drag')
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.seed_venue_candidates() from public, anon, authenticated;
select public.seed_venue_candidates();
