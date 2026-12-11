-- Phase 5 / M6-D: read-only public projection of the venue boundary and track layout of ONE session.
-- Forward-only. No table, column, policy, grant or existing function is changed; no row is written. It only ADDS one function.
--
-- WHY: M6-C authorises competitive sessions on approved geometry, but nobody could SEE that geometry: venue_boundaries and
-- track_configurations are administrator-only (RLS), correctly. Session screens and the public map need the geometry that a session actually
-- uses, without opening those tables. This function is that single, narrow window.
--
-- WHAT IT RETURNS (jsonb) -- and nothing else:
--   venue    {name, province}                       from approved_venues (the same two columns clients can already select)
--   boundary GeoJSON (6 decimals) | null            only when the linked catalogue venue AND its boundary are APPROVED + VERIFIED and valid
--   track    {name, discipline, layout_kind, direction, length_m, layout, start_finish_line, finish_line} | null
--            only for a COMPETE session whose track configuration is eligible RIGHT NOW (public.track_session_problem is NULL: venue, boundary and
--            track approved + verified, same venue, discipline fits, geometry valid and inside the boundary)
-- NEVER returned: verification evidence or links, notes, audit rows, reviewer or creator ids, operator contact, draft / rejected / suspended /
-- archived geometry, the session's meeting point or any participant data. Eligibility is re-evaluated on every call, so a suspension hides the geometry.
--
-- WHO MAY ASK (null for everyone else, never an error that leaks existence):
--   * the organizer, for their own session in any status;
--   * anyone (including anon), for a session that public discovery lists: status published/open/full AND the same listability rule
--     discovery uses (session_venue_listable, three-argument form).
-- A RIDE session gets the boundary only, and only when it has a venue; a RIDE session on a free map pin has no venue and returns null.
-- No geometry is authorised, created or altered here. Nothing is inferred from distance or radius.

create function public.get_session_venue_geometry(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.sessions; av public.approved_venues; v public.venues; b public.venue_boundaries; t public.track_configurations;
  v_boundary jsonb := null; v_track jsonb := null;
begin
  if p_session_id is null then return null; end if;
  select * into s from public.sessions where id = p_session_id;
  if not found or s.venue_id is null then return null; end if;
  if not ((auth.uid() is not null and s.organizer_id = auth.uid())
          or (s.status in ('published', 'open', 'full') and public.session_venue_listable(s.venue_id, s.category, s.track_configuration_id))) then
    return null;
  end if;
  select * into av from public.approved_venues where id = s.venue_id;
  if not found then return null; end if;

  if av.catalogue_venue_id is not null then
    select * into v from public.venues where id = av.catalogue_venue_id;
    if not found or v.lifecycle_status <> 'approved' or v.verification_status <> 'verified' then
      -- Public callers must not learn metadata of a non-public catalogue venue.
      -- The organizer may retain the approved_venues label, but never hidden geometry.
      if auth.uid() is null or s.organizer_id <> auth.uid() then return null; end if;
    else
      select * into b from public.venue_boundaries where venue_id = v.id;
      if found and b.lifecycle_status = 'approved' and b.verification_status = 'verified' and public.venue_boundary_problem(b.boundary) is null then
        v_boundary := extensions.st_asgeojson(b.boundary, 6)::jsonb;
      end if;
    end if;
  end if;

  -- The track layout is shown only while the full competitive rule still holds for this very session.
  if public.session_group(s.category) = 'compete' and s.track_configuration_id is not null
     and public.track_session_problem(s.venue_id, s.track_configuration_id, s.category) is null then
    select * into t from public.track_configurations where id = s.track_configuration_id;
    v_track := jsonb_build_object(
      'name', t.name, 'discipline', t.discipline, 'layout_kind', t.layout_kind, 'direction', t.direction, 'length_m', t.layout_length_m,
      'layout', extensions.st_asgeojson(t.layout, 6)::jsonb,
      'start_finish_line', extensions.st_asgeojson(t.start_finish_line, 6)::jsonb,
      'finish_line', case when t.finish_line is null then null else extensions.st_asgeojson(t.finish_line, 6)::jsonb end);
  end if;

  return jsonb_build_object('venue', jsonb_build_object('name', av.name, 'province', av.province), 'boundary', v_boundary, 'track', v_track);
end $$;
revoke all on function public.get_session_venue_geometry(uuid) from public;
grant execute on function public.get_session_venue_geometry(uuid) to anon, authenticated;
