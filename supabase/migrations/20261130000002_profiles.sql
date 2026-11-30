-- Phase 2: profiles. Default deny; public data only through profiles_public.
create type public.verification_level as enum ('unverified', 'verified_account', 'vehicle_verified', 'organizer_verified');
create type public.user_role as enum ('user', 'moderator', 'admin');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username extensions.citext not null unique,
  alias text,
  avatar_path text,
  region_code text,
  verification_level public.verification_level not null default 'unverified',
  role public.user_role not null default 'user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username::text ~ '^[a-z0-9_]{3,20}$'),
  constraint profiles_alias_length check (alias is null or char_length(alias) between 1 and 40),
  constraint profiles_region_format check (region_code is null or region_code ~ '^ID-[A-Z]{2}$')
);

alter table public.profiles enable row level security;

-- Privileges: nothing by default, then only what is needed.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (username, alias, avatar_path, region_code) on public.profiles to authenticated;

create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Public view: safe columns only. Runs with the owner's rights on purpose.
create view public.profiles_public as
  select id, username, alias, avatar_path, region_code, verification_level from public.profiles;
revoke all on public.profiles_public from anon, authenticated;
grant select on public.profiles_public to anon, authenticated;

create function public.set_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Every new auth user gets a profile. Invalid or taken username falls back to a generated one.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare wanted text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
begin
  if wanted !~ '^[a-z0-9_]{3,20}$' or exists (select 1 from public.profiles where username::text = wanted) then
    wanted := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  insert into public.profiles (id, username) values (new.id, wanted);
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.username_available(name text) returns boolean language sql security definer stable set search_path = '' as $$
  select lower(name) ~ '^[a-z0-9_]{3,20}$' and not exists (select 1 from public.profiles where username::text = lower(name));
$$;
revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;
