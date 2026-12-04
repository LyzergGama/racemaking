-- M4: expose only safe session columns through direct authenticated SELECT.
-- Precise meeting_point is available only through the owner-scoped RPC.

revoke select on public.sessions from authenticated;

grant select (
  id,
  organizer_id,
  title,
  category,
  status,
  starts_at,
  ends_at,
  capacity,
  area_label,
  description,
  requirements,
  vehicle_kind,
  destination_label,
  residential_confirmed,
  created_at,
  updated_at,
  venue_id
) on public.sessions to authenticated;

create or replace function public.get_my_session(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
set row_security = off
as $$
  select pg_catalog.jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'description', s.description,
    'category', s.category,
    'status', s.status,
    'starts_at', s.starts_at,
    'ends_at', s.ends_at,
    'capacity', s.capacity,
    'requirements', s.requirements,
    'vehicle_kind', s.vehicle_kind,
    'area_label', s.area_label,
    'destination_label', s.destination_label,
    'residential_confirmed', s.residential_confirmed,
    'created_at', s.created_at,
    'updated_at', s.updated_at,
    'venue_id', s.venue_id,
    'approved_venues',
      case
        when v.id is null then null
        else pg_catalog.jsonb_build_object(
          'name', v.name,
          'province', v.province
        )
      end,
    'meeting_point',
      case
        when s.meeting_point is null then null
        else pg_catalog.jsonb_build_object(
          'lat', extensions.st_y(s.meeting_point::extensions.geometry),
          'lng', extensions.st_x(s.meeting_point::extensions.geometry)
        )
      end
  )
  from public.sessions as s
  left join public.approved_venues as v on v.id = s.venue_id
  where s.id = p_id
    and s.organizer_id = auth.uid();
$$;

alter function public.get_my_session(uuid) owner to postgres;

revoke all on function public.get_my_session(uuid)
  from public, anon, authenticated;

grant execute on function public.get_my_session(uuid)
  to authenticated;
