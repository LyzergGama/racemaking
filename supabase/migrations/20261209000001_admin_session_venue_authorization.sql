-- Phase 5 / M6-C repair: the missing administrator workflow that joins the venue catalogue (M6-A/B) to session authorization (M1).
-- Forward-only. No committed migration is edited; no table, column, policy, grant or existing function is changed; no row is
-- inserted, updated, deleted, promoted or downgraded by this file. It only ADDS two admin-only functions.
--
-- WHY: ADR 0012 added approved_venues.catalogue_venue_id and admin_link_approved_venue(), which links an EXISTING approved_venues row.
-- Nothing could CREATE that row: approved_venues has no client write grants and no admin function inserted into it. A catalogue venue that
-- is approved, verified, bounded and tracked (e.g. Sentul Kecil) therefore never reached list_session_track_options(), which starts from
-- approved_venues. This file adds the creation step, so the M1 session authorization is created (and linked) by one explicit, audited,
-- administrator-only action.
--
-- SEPARATION OF CONCERNS (unchanged): catalogue approval (venues / boundary / track configurations) says "this place and layout are real
-- and verified"; the approved_venues row says "competitive sessions may be organised here". They stay two separate records. Approving a
-- catalogue venue still authorizes nothing; this function is the only place the second decision is made, by a named administrator, with
-- evidence. It READS the catalogue and never writes to it. It cannot create, overwrite, promote or downgrade a venue, boundary or track.
--
-- WHAT IT REFUSES (all checked inside the function, in the same transaction as the insert):
--   * caller is not an administrator                                            (42501)
--   * catalogue venue missing                                                   (P0002)
--   * catalogue venue not APPROVED + VERIFIED                                   (23514)
--   * catalogue venue already has a session authorization                       (23505)
--   * no APPROVED + VERIFIED boundary, or the location is not inside it         (23514)
--   * a permitted category with no APPROVED + VERIFIED track configuration whose discipline fits it (23514)
--   * evidence reference or operator name missing                               (23514)
--   * any non-competitive category (RIDE categories never use venues here)      (23514)
-- Finally it proves the result: for every permitted category, public.track_session_problem (the single source of truth that the
-- session triggers and list_session_track_options use) must return NULL for at least one track, or the whole call rolls back.
-- The archived or draft tracks of a venue are never considered and never touched.

create function public.admin_create_session_venue(
  p_venue_id uuid,
  p_operator_name text,
  p_evidence_reference text,
  p_permitted_event_types public.session_category[],
  p_province text default null,
  p_operator_contact text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.venues; b public.venue_boundaries; v_av uuid; v_track uuid; v_pt extensions.geometry;
  v_types public.session_category[]; c public.session_category;
  v_operator text := nullif(btrim(coalesce(p_operator_name, '')), '');
  v_evidence text := nullif(btrim(coalesce(p_evidence_reference, '')), '');
  v_contact text := nullif(btrim(coalesce(p_operator_contact, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_province text; v_problem text; v_ok boolean;
begin
  perform public.venue_require_admin();

  if v_operator is null or char_length(v_operator) > 120 then raise exception 'the operator name is required (at most 120 characters)' using errcode = '23514'; end if;
  if v_evidence is null or char_length(v_evidence) > 500 then raise exception 'authorization evidence is required (at most 500 characters)' using errcode = '23514'; end if;
  if v_contact is not null and char_length(v_contact) > 200 then raise exception 'the operator contact is too long' using errcode = '23514'; end if;
  if v_note is not null and char_length(v_note) > 500 then raise exception 'the note is too long' using errcode = '23514'; end if;

  -- Categories: a non-empty, duplicate-free set of COMPETE categories only.
  if p_permitted_event_types is null or cardinality(p_permitted_event_types) = 0 or array_position(p_permitted_event_types, null) is not null then
    raise exception 'at least one permitted competitive category is required' using errcode = '23514';
  end if;
  select array_agg(distinct e order by e) into v_types from unnest(p_permitted_event_types) e;
  foreach c in array v_types loop
    if public.session_group(c) <> 'compete' then raise exception 'only competitive categories (track_session, drag_event, track_day) can be authorized for a venue here' using errcode = '23514'; end if;
  end loop;

  -- Lock order matches the session triggers (venue, then boundary). Shared locks: this function only reads the catalogue.
  select * into v from public.venues where id = p_venue_id for share;
  if not found then raise exception 'catalogue venue not found' using errcode = 'P0002'; end if;
  if v.lifecycle_status <> 'approved' or v.verification_status <> 'verified' then
    raise exception 'the catalogue venue must be approved and verified before it can host competitive sessions' using errcode = '23514';
  end if;
  if exists (select 1 from public.approved_venues where catalogue_venue_id = v.id) then
    raise exception 'this catalogue venue already has a session authorization' using errcode = '23505';
  end if;

  v_province := coalesce(nullif(btrim(coalesce(p_province, '')), ''), v.province);
  if v_province is null or char_length(v_province) > 80 then raise exception 'the province is required (at most 80 characters)' using errcode = '23514'; end if;

  select * into b from public.venue_boundaries where venue_id = v.id for share;
  if not found or b.lifecycle_status <> 'approved' or b.verification_status <> 'verified' then
    raise exception 'the venue boundary must be approved and verified before the venue can be authorized' using errcode = '23514';
  end if;

  -- The M1 location becomes the public venue point of every session here, so it must be a real point INSIDE the approved boundary.
  -- Omitted coordinates mean "a point guaranteed to lie on the boundary surface". The catalogue reference coordinates are not used.
  if (p_lat is null) <> (p_lng is null) then raise exception 'latitude and longitude must be given together' using errcode = '23514'; end if;
  if p_lat is null then
    v_pt := extensions.st_setsrid(extensions.st_pointonsurface(b.boundary), 4326);
  else
    if not (p_lat between -90 and 90 and p_lng between -180 and 180) then raise exception 'coordinates are out of range' using errcode = '23514'; end if;
    v_pt := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326);
  end if;
  if not extensions.st_covers(b.boundary, v_pt) then
    raise exception 'the venue location must lie inside the approved venue boundary' using errcode = '23514';
  end if;

  -- Discipline compatibility, per permitted category, from the same predicate the session rule uses. Draft, archived, suspended and
  -- unverified tracks never count (they are not promoted or touched; they are simply not eligible).
  foreach c in array v_types loop
    if not exists (
      select 1 from public.track_configurations t
       where t.venue_id = v.id and t.lifecycle_status = 'approved' and t.verification_status = 'verified'
         and public.track_discipline_fits(c, t.discipline)
    ) then
      raise exception 'no approved and verified track configuration fits the category %', c using errcode = '23514';
    end if;
  end loop;

  -- The M1 row. Verified by the calling administrator (the M1 verifier guard requires an admin profile), evidenced, closed course.
  insert into public.approved_venues (name, operator_name, operator_contact, location, province, permitted_event_types, is_closed_course,
                                      authorization_evidence_path, verification_status, last_verified_at, verified_by, catalogue_venue_id)
  values (v.name, v_operator, v_contact, v_pt::extensions.geography, v_province, v_types, true, v_evidence, 'verified', now(), auth.uid(), v.id)
  returning id into v_av;

  -- Prove the outcome with the real rule: each permitted category must have at least one track that passes every check
  -- (linked venue approved, boundary approved, track approved + discipline fits, geometry re-validated, covered by the boundary).
  foreach c in array v_types loop
    v_ok := false; v_problem := null;
    for v_track in select t.id from public.track_configurations t where t.venue_id = v.id order by t.name, t.id loop
      v_problem := public.track_session_problem(v_av, v_track, c);
      if v_problem is null then v_ok := true; exit; end if;
    end loop;
    if not v_ok then
      raise exception 'the authorization would produce no eligible track configuration for the category %', c using errcode = '23514';
    end if;
  end loop;

  insert into public.venue_audit (venue_id, action, actor_id, note, changes)
    values (v.id, 'updated', auth.uid(), v_note,
            jsonb_build_object('session_authorization', jsonb_build_object('approved_venue_id', v_av, 'permitted_event_types', v_types, 'evidence_recorded', true)));
  return v_av;
end $$;

revoke all on function public.admin_create_session_venue(uuid, text, text, public.session_category[], text, text, double precision, double precision, text) from public, anon;
grant execute on function public.admin_create_session_venue(uuid, text, text, public.session_category[], text, text, double precision, double precision, text) to authenticated;

-- Read model for the administrator panel: what is blocking, what exists, and exactly which options the COMPETE form will offer.
-- Admin-only. No geometry. Pending or suspended authorizations are visible here although clients cannot read them.
create function public.admin_get_session_authorization(p_venue_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.venues; b public.venue_boundaries; av public.approved_venues; v_options jsonb := '[]'::jsonb; v_tracks jsonb;
begin
  perform public.venue_require_admin();
  select * into v from public.venues where id = p_venue_id;
  if not found then raise exception 'catalogue venue not found' using errcode = 'P0002'; end if;
  select * into b from public.venue_boundaries where venue_id = v.id;
  select * into av from public.approved_venues where catalogue_venue_id = v.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'name', t.name, 'discipline', t.discipline, 'lifecycle_status', t.lifecycle_status, 'verification_status', t.verification_status,
           'fits', jsonb_build_object(
             'track_session', public.track_discipline_fits('track_session', t.discipline),
             'drag_event', public.track_discipline_fits('drag_event', t.discipline),
             'track_day', public.track_discipline_fits('track_day', t.discipline)),
           'problems', case when av.id is null then '{}'::jsonb else (
             select coalesce(jsonb_object_agg(c::text, public.track_session_problem(av.id, t.id, c)), '{}'::jsonb)
               from unnest(av.permitted_event_types) c where public.session_group(c) = 'compete') end
         ) order by t.name, t.id), '[]'::jsonb)
    into v_tracks from public.track_configurations t where t.venue_id = v.id;

  if av.id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('category', c, 'track_id', t.id, 'track_name', t.name) order by c, t.name, t.id), '[]'::jsonb)
      into v_options
      from unnest(av.permitted_event_types) c
      join public.track_configurations t on t.venue_id = v.id
     where public.session_group(c) = 'compete' and public.track_session_problem(av.id, t.id, c) is null;
  end if;

  return jsonb_build_object(
    'venue_ready', v.lifecycle_status = 'approved' and v.verification_status = 'verified',
    'boundary_ready', b.id is not null and b.lifecycle_status = 'approved' and b.verification_status = 'verified',
    'tracks', v_tracks,
    'authorization', case when av.id is null then null else jsonb_build_object(
      'id', av.id, 'operator_name', av.operator_name, 'province', av.province, 'permitted_event_types', av.permitted_event_types,
      'is_closed_course', av.is_closed_course, 'verification_status', av.verification_status, 'last_verified_at', av.last_verified_at,
      'lat', extensions.st_y(av.location::extensions.geometry), 'lng', extensions.st_x(av.location::extensions.geometry)) end,
    'eligible_options', v_options);
end $$;

revoke all on function public.admin_get_session_authorization(uuid) from public, anon;
grant execute on function public.admin_get_session_authorization(uuid) to authenticated;
