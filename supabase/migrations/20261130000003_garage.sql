-- Phase 3: vehicle garage. A vehicle cannot exist without an uploaded cover photo.
create type public.vehicle_kind as enum ('car', 'motorcycle');
create type public.spec_source as enum ('manufacturer', 'owner_reported', 'independently_verified');
create type public.mod_category as enum ('engine', 'intake_exhaust', 'forced_induction', 'fuel_tune', 'drivetrain', 'suspension', 'brakes', 'wheels_tires', 'body_aero');

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind public.vehicle_kind not null,
  make text not null,
  model text not null,
  year integer not null,
  displacement_cc integer,
  engine_config text,
  aspiration text,
  transmission text,
  drivetrain text,
  hp integer,
  torque_nm integer,
  weight_kg integer,
  spec_source public.spec_source not null default 'owner_reported',
  cover_photo_path text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vehicles_make_length check (char_length(make) between 1 and 40),
  constraint vehicles_model_length check (char_length(model) between 1 and 60),
  constraint vehicles_year_range check (year between 1900 and 2100),
  constraint vehicles_displacement_range check (displacement_cc is null or displacement_cc between 1 and 10000),
  constraint vehicles_hp_range check (hp is null or hp between 1 and 3000),
  constraint vehicles_torque_range check (torque_nm is null or torque_nm between 1 and 4000),
  constraint vehicles_aspiration_values check (aspiration is null or aspiration in ('na', 'turbo', 'supercharged', 'twin_charged')),
  constraint vehicles_photo_path check (cover_photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$' and split_part(cover_photo_path, '/', 1) = owner_id::text),
  constraint vehicles_kind_fields check (
    case kind
      when 'car' then
        (transmission is null or transmission in ('manual', 'automatic', 'dct', 'cvt', 'sequential'))
        and (drivetrain is null or drivetrain in ('fwd', 'rwd', 'awd', '4wd'))
        and (engine_config is null or engine_config in ('inline_3', 'inline_4', 'inline_5', 'inline_6', 'v6', 'v8', 'v10', 'v12', 'flat_4', 'flat_6', 'rotary', 'electric'))
        and (weight_kg is null or weight_kg between 300 and 5000)
      when 'motorcycle' then
        (transmission is null or transmission in ('manual', 'automatic', 'semi_auto'))
        and (drivetrain is null or drivetrain in ('chain', 'belt', 'shaft'))
        and (engine_config is null or engine_config in ('single', 'parallel_twin', 'v_twin', 'flat_twin', 'inline_3', 'inline_4', 'v4', 'electric'))
        and (weight_kg is null or weight_kg between 50 and 600)
    end)
);
create index vehicles_owner_idx on public.vehicles (owner_id);

create table public.vehicle_modifications (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  category public.mod_category not null,
  title text not null,
  details text,
  spec_source public.spec_source not null default 'owner_reported',
  created_at timestamptz not null default now(),
  constraint mods_title_length check (char_length(title) between 1 and 80),
  constraint mods_details_length check (details is null or char_length(details) <= 500)
);
create index mods_vehicle_idx on public.vehicle_modifications (vehicle_id);

create trigger vehicles_set_updated_at before update on public.vehicles
  for each row execute function public.set_updated_at();

-- Limits: 10 vehicles per user, 50 modifications per vehicle.
create function public.enforce_vehicle_limit() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.vehicles where owner_id = new.owner_id) >= 10 then
    raise exception 'vehicle limit reached' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger vehicles_limit before insert on public.vehicles for each row execute function public.enforce_vehicle_limit();
create function public.enforce_mod_limit() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.vehicle_modifications where vehicle_id = new.vehicle_id) >= 50 then
    raise exception 'modification limit reached' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger mods_limit before insert on public.vehicle_modifications for each row execute function public.enforce_mod_limit();

alter table public.vehicles enable row level security;
alter table public.vehicle_modifications enable row level security;
revoke all on public.vehicles, public.vehicle_modifications from anon, authenticated;
grant select, delete on public.vehicles, public.vehicle_modifications to authenticated;
grant insert (kind, make, model, year, displacement_cc, engine_config, aspiration, transmission, drivetrain, hp, torque_nm, weight_kg, spec_source, cover_photo_path)
  on public.vehicles to authenticated;
grant update (make, model, year, displacement_cc, engine_config, aspiration, transmission, drivetrain, hp, torque_nm, weight_kg, spec_source, cover_photo_path)
  on public.vehicles to authenticated;
grant insert (vehicle_id, category, title, details, spec_source) on public.vehicle_modifications to authenticated;
grant update (category, title, details, spec_source) on public.vehicle_modifications to authenticated;

-- Signed-in users can read vehicles (specs are shown with labeled sources). Owners write.
-- 'independently_verified' can never be set by an owner; only a later reviewed process may set it.
create policy vehicles_select on public.vehicles for select to authenticated using (true);
create policy vehicles_insert on public.vehicles for insert to authenticated with check (
  owner_id = auth.uid()
  and spec_source <> 'independently_verified'
  and exists (select 1 from storage.objects o where o.bucket_id = 'vehicle-photos' and o.name = cover_photo_path)
);
create policy vehicles_update on public.vehicles for update to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and spec_source <> 'independently_verified'
    and exists (select 1 from storage.objects o where o.bucket_id = 'vehicle-photos' and o.name = cover_photo_path));
create policy vehicles_delete on public.vehicles for delete to authenticated using (owner_id = auth.uid());

create policy mods_select on public.vehicle_modifications for select to authenticated using (true);
create policy mods_insert on public.vehicle_modifications for insert to authenticated with check (
  spec_source <> 'independently_verified'
  and exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = auth.uid()));
create policy mods_update on public.vehicle_modifications for update to authenticated
  using (exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = auth.uid()))
  with check (spec_source <> 'independently_verified');
create policy mods_delete on public.vehicle_modifications for delete to authenticated
  using (exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = auth.uid()));

-- Private bucket; objects live under <owner id>/. Signed-in users read; owners write their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('vehicle-photos', 'vehicle-photos', false, 5242880, array['image/webp'])
  on conflict (id) do nothing;
create policy vehicle_photos_read on storage.objects for select to authenticated using (bucket_id = 'vehicle-photos');
create policy vehicle_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy vehicle_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy vehicle_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vehicle-photos' and (storage.foldername(name))[1] = auth.uid()::text);
