create or replace function public.get_session_venue_geometry(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  s public.sessions;
  av public.approved_venues;
  v public.venues;
  b public.venue_boundaries;
  t public.track_configurations;
  v_boundary jsonb := null;
  v_track jsonb := null;
  v_is_organizer boolean := false;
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
