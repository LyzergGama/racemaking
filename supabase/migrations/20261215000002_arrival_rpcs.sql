-- Phase 6 / M4, patch 2: arrival RPCs (ADR 0017). All SECURITY DEFINER, search_path = '', auth.uid() checked inside.
-- Someone else's row and a missing row raise the same P0002. LOCK ORDER: session row first, then participant row.
-- The database clock is the authority for every deadline.

create function public.open_check_in(p_session_id uuid, p_radius_m integer default 100) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare s record; v_deadline timestamptz;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select status, starts_at, ends_at into s from public.sessions where id = p_session_id and organizer_id = auth.uid() for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.status not in ('published', 'open', 'full') then raise exception 'check-in cannot be opened in this status' using errcode = '23514'; end if;
  if now() >= s.ends_at then raise exception 'session has ended' using errcode = '23514'; end if;
  if now() < s.starts_at - interval '2 hours' then raise exception 'check-in opens at most 2 hours before the start time' using errcode = '23514'; end if;
  if p_radius_m is null or p_radius_m not between 50 and 500 then raise exception 'the radius must be between 50 and 500 metres' using errcode = '23514'; end if;
  if exists (select 1 from public.session_checkins where session_id = p_session_id) then raise exception 'check-in is already open' using errcode = '23514'; end if;
  v_deadline := greatest(s.starts_at, now() + interval '5 minutes'); -- opening late still leaves riders time to arrive
  insert into public.session_checkins (session_id, opened_by, radius_m, deadline) values (p_session_id, auth.uid(), p_radius_m, v_deadline);
  insert into public.session_checkin_audit (session_id, action, actor_id) values (p_session_id, 'opened', auth.uid());
  return v_deadline;
end $$;

-- Returns 'verified', 'already_verified', 'poor_accuracy' or 'outside_radius'. The coordinates are compared and discarded.
create function public.check_in_gps(p_session_id uuid, p_lat double precision, p_lng double precision, p_accuracy_m double precision) returns text
language plpgsql security definer set search_path = '' as $$
declare s record; c record; v_pid uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  perform 1 from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active';
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if;
  select status, ends_at, meeting_point into s from public.sessions where id = p_session_id for update;
  select id into v_pid from public.session_participants where session_id = p_session_id and user_id = auth.uid() and status = 'active' for update;
  if not found then raise exception 'membership not found' using errcode = 'P0002'; end if; -- removed while waiting for the lock
  if s.status not in ('open', 'full') then raise exception 'check-in is closed' using errcode = '23514'; end if;
  if now() >= s.ends_at then raise exception 'session has ended' using errcode = '23514'; end if;
  select radius_m into c from public.session_checkins where session_id = p_session_id;
  if not found then raise exception 'check-in is not open' using errcode = '23514'; end if;
  if s.meeting_point is null then raise exception 'this session has no meeting point; ask the organizer to verify you' using errcode = '23514'; end if;
  if exists (select 1 from public.session_arrivals where participant_id = v_pid) then return 'already_verified'; end if;
  -- NaN and out-of-range values fail these comparisons and are refused.
  if p_lat is null or p_lng is null or p_accuracy_m is null or not (p_lat between -90 and 90) or not (p_lng between -180 and 180) or not (p_accuracy_m >= 0) then
    raise exception 'invalid location reading' using errcode = '23514';
  end if;
  if not (p_accuracy_m <= 100) then return 'poor_accuracy'; end if;
  if not extensions.st_dwithin(s.meeting_point, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography, c.radius_m) then
    return 'outside_radius';
  end if;
  insert into public.session_arrivals (participant_id, session_id, method, verified_by, accuracy_m)
    values (v_pid, p_session_id, 'gps', auth.uid(), ceil(p_accuracy_m)::integer);
  insert into public.session_checkin_audit (session_id, action, actor_id, participant_id) values (p_session_id, 'arrived_gps', auth.uid(), v_pid);
  return 'verified';
end $$;

create function public.verify_arrival_manual(p_participant_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_sid uuid; s record; v_status public.participant_status;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select session_id into v_sid from public.session_participants where id = p_participant_id;
  select status, ends_at into s from public.sessions where id = v_sid and organizer_id = auth.uid() for update;
  if not found then raise exception 'participant not found' using errcode = 'P0002'; end if;
  select status into v_status from public.session_participants where id = p_participant_id for update;
  if v_status <> 'active' then raise exception 'participant is not active' using errcode = '23514'; end if;
  if s.status not in ('open', 'full') then raise exception 'check-in is closed' using errcode = '23514'; end if;
  if now() >= s.ends_at then raise exception 'session has ended' using errcode = '23514'; end if;
  if not exists (select 1 from public.session_checkins where session_id = v_sid) then raise exception 'check-in is not open' using errcode = '23514'; end if;
  if exists (select 1 from public.session_arrivals where participant_id = p_participant_id) then return 'already_verified'; end if;
  insert into public.session_arrivals (participant_id, session_id, method, verified_by) values (p_participant_id, v_sid, 'manual', auth.uid());
  insert into public.session_checkin_audit (session_id, action, actor_id, participant_id) values (v_sid, 'arrived_manual', auth.uid(), p_participant_id);
  return 'verified';
end $$;

-- p_expected_extensions is the count the organizer saw: a double tap or a second tab cannot spend two extensions.
create function public.extend_arrival_deadline(p_session_id uuid, p_expected_extensions integer) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare s record; c record; v_deadline timestamptz;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select status, ends_at into s from public.sessions where id = p_session_id and organizer_id = auth.uid() for update;
  if not found then raise exception 'session not found' using errcode = 'P0002'; end if;
  if s.status not in ('published', 'open', 'full') then raise exception 'check-in is closed' using errcode = '23514'; end if;
  if now() >= s.ends_at then raise exception 'session has ended' using errcode = '23514'; end if;
  select deadline, extensions_used into c from public.session_checkins where session_id = p_session_id;
  if not found then raise exception 'check-in is not open' using errcode = '23514'; end if;
  if c.extensions_used is distinct from p_expected_extensions then raise exception 'the arrival deadline already changed' using errcode = '23514'; end if;
  if c.extensions_used >= 6 then raise exception 'no extensions left' using errcode = '23514'; end if;
  if not exists (select 1 from public.session_participants p where p.session_id = p_session_id and p.status = 'active'
                  and not exists (select 1 from public.session_arrivals a where a.participant_id = p.id)) then
    raise exception 'everyone has already arrived' using errcode = '23514';
  end if;
  v_deadline := greatest(c.deadline, now()) + interval '5 minutes';
  update public.session_checkins set deadline = v_deadline, extensions_used = extensions_used + 1 where session_id = p_session_id;
  insert into public.session_notifications (recipient_id, session_id, kind, new_deadline)
    select p.user_id, p_session_id, 'arrival_extended', v_deadline from public.session_participants p
     where p.session_id = p_session_id and p.status = 'active' and not exists (select 1 from public.session_arrivals a where a.participant_id = p.id);
  insert into public.session_checkin_audit (session_id, action, actor_id) values (p_session_id, 'extended', auth.uid());
  return v_deadline;
end $$;

-- The rider's own state. NULL unless the caller is an active participant of a live session. Never returns a coordinate.
create function public.get_my_check_in(p_session_id uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = off as $$
  select pg_catalog.jsonb_build_object(
    'opened', c.session_id is not null, 'deadline', c.deadline, 'radius_m', c.radius_m,
    'has_meeting_point', s.meeting_point is not null, 'verified', a.participant_id is not null, 'method', a.method, 'server_now', pg_catalog.now())
  from public.sessions s
  join public.session_participants p on p.session_id = s.id and p.user_id = auth.uid() and p.status = 'active'
  left join public.session_checkins c on c.session_id = s.id
  left join public.session_arrivals a on a.participant_id = p.id
  where s.id = p_session_id and auth.uid() is not null and s.status in ('open', 'full', 'in_progress')
$$;

-- The organizer's arrival board. NULL for everyone else.
create function public.get_session_arrivals(p_session_id uuid) returns jsonb
language sql stable security definer set search_path = '' set row_security = off as $$
  select pg_catalog.jsonb_build_object(
    'opened', c.session_id is not null, 'deadline', c.deadline, 'radius_m', c.radius_m, 'extensions_used', coalesce(c.extensions_used, 0),
    'has_meeting_point', s.meeting_point is not null, 'server_now', pg_catalog.now(),
    'participants', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'participant_id', p.id, 'username', u.username, 'alias', u.alias, 'verified', a.participant_id is not null, 'method', a.method)
               order by (a.participant_id is not null), u.username)
        from public.session_participants p
        join public.profiles_public u on u.id = p.user_id
        left join public.session_arrivals a on a.participant_id = p.id
       where p.session_id = s.id and p.status = 'active'), '[]'::pg_catalog.jsonb))
  from public.sessions s
  left join public.session_checkins c on c.session_id = s.id
  where s.id = p_session_id and s.organizer_id = auth.uid()
$$;

-- Own notifications, with public-safe session facts only (as list_my_join_requests): a removed rider learns nothing private.
create function public.list_my_notifications() returns table (
  notification_id uuid, session_id uuid, kind public.session_notification_kind, new_deadline timestamptz, created_at timestamptz,
  read_at timestamptz, session_category public.session_category, starts_at timestamptz)
language sql stable security definer set search_path = '' set row_security = off as $$
  select n.id, n.session_id, n.kind, n.new_deadline, n.created_at, n.read_at, s.category, s.starts_at
    from public.session_notifications n join public.sessions s on s.id = n.session_id
   where n.recipient_id = auth.uid()
   order by n.created_at desc, n.id limit 100
$$;

create function public.mark_notifications_read() returns void language sql security definer set search_path = '' as $$
  update public.session_notifications set read_at = now() where recipient_id = auth.uid() and read_at is null
$$;

revoke all on function public.open_check_in(uuid, integer), public.check_in_gps(uuid, double precision, double precision, double precision),
  public.verify_arrival_manual(uuid), public.extend_arrival_deadline(uuid, integer), public.get_my_check_in(uuid), public.get_session_arrivals(uuid),
  public.list_my_notifications(), public.mark_notifications_read() from public, anon;
grant execute on function public.open_check_in(uuid, integer), public.check_in_gps(uuid, double precision, double precision, double precision),
  public.verify_arrival_manual(uuid), public.extend_arrival_deadline(uuid, integer), public.get_my_check_in(uuid), public.get_session_arrivals(uuid),
  public.list_my_notifications(), public.mark_notifications_read() to authenticated;
