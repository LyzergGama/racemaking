-- Phase 4: owner-owned routes. Independent of sessions: session_id is a plain nullable column.
-- Phase 5 adds the foreign key to sessions and the category rule (routes only for convoy/touring).
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  session_id uuid, -- intentionally no FK until sessions exist (Phase 5)
  title text not null,
  description text,
  geometry extensions.geography(LineString, 4326) not null,
  start_point extensions.geography(Point, 4326) not null,
  end_point extensions.geography(Point, 4326) not null,
  waypoints jsonb not null,
  distance_m integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint routes_title_length check (char_length(title) between 1 and 80),
  constraint routes_description_length check (description is null or char_length(description) <= 500),
  constraint routes_waypoints_array check (jsonb_typeof(waypoints) = 'array'),
  constraint routes_waypoint_count check (jsonb_array_length(waypoints) between 2 and 100),
  constraint routes_vertices_match check (extensions.st_npoints(geometry::extensions.geometry) = jsonb_array_length(waypoints)),
  constraint routes_max_length check (extensions.st_length(geometry) <= 2000000),
  -- Approximate bounding box of Indonesia (it also covers parts of neighboring land and sea).
  constraint routes_in_indonesia check (extensions.st_within(geometry::extensions.geometry, extensions.st_makeenvelope(94.5, -11.5, 141.5, 6.5, 4326)))
);
create index routes_owner_idx on public.routes (owner_id);
create index routes_geometry_gix on public.routes using gist (geometry);
create index routes_start_gix on public.routes using gist (start_point);
create index routes_end_gix on public.routes using gist (end_point);

-- Distance and endpoints are always derived from the geometry, never trusted from a client.
create function public.routes_derive() returns trigger language plpgsql set search_path = '' as $$
declare g extensions.geometry := new.geometry::extensions.geometry;
begin
  new.start_point := extensions.st_startpoint(g)::extensions.geography;
  new.end_point := extensions.st_endpoint(g)::extensions.geography;
  new.distance_m := round(extensions.st_length(new.geometry));
  return new;
end $$;
create trigger routes_derive_ins before insert on public.routes for each row execute function public.routes_derive();
create trigger routes_set_updated_at before update on public.routes for each row execute function public.set_updated_at();

create function public.enforce_route_limit() returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.routes where owner_id = new.owner_id) >= 50 then
    raise exception 'route limit reached' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger routes_limit before insert on public.routes for each row execute function public.enforce_route_limit();

alter table public.routes enable row level security;
revoke all on public.routes from anon, authenticated;
grant select, delete on public.routes to authenticated;
grant insert (title, description, geometry, waypoints) on public.routes to authenticated;
grant update (title, description) on public.routes to authenticated;
create policy routes_select_own on public.routes for select to authenticated using (owner_id = auth.uid());
create policy routes_insert_own on public.routes for insert to authenticated with check (owner_id = auth.uid());
create policy routes_update_own on public.routes for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy routes_delete_own on public.routes for delete to authenticated using (owner_id = auth.uid());

-- RPCs run with the caller's rights, so RLS applies. GeoJSON in, GeoJSON out.
create function public.create_route(p_title text, p_description text, p_geometry jsonb, p_waypoints jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare rid uuid;
begin
  insert into public.routes (title, description, geometry, waypoints)
  values (p_title, p_description,
          extensions.st_setsrid(extensions.st_geomfromgeojson(p_geometry::text), 4326)::extensions.geography,
          p_waypoints)
  returning id into rid;
  return rid;
end $$;
create function public.get_route(p_id uuid) returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'title', r.title, 'description', r.description, 'distance_m', r.distance_m,
    'waypoints', r.waypoints, 'geometry', extensions.st_asgeojson(r.geometry)::jsonb, 'created_at', r.created_at)
  from public.routes r where r.id = p_id;
$$;
revoke all on function public.create_route(text, text, jsonb, jsonb), public.get_route(uuid) from public, anon;
grant execute on function public.create_route(text, text, jsonb, jsonb), public.get_route(uuid) to authenticated;
