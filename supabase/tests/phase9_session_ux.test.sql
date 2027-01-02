begin;
select plan(38);

-- Test fixtures (4 users: organizer, rider1, rider2, outsider — distinct leading prefixes for handle_new_user())
insert into auth.users (id, email) values
  ('91000001-0000-4000-8000-000000000001', 'p9_org@test.local'),
  ('91000002-0000-4000-8000-000000000002', 'p9_r1@test.local'),
  ('91000003-0000-4000-8000-000000000003', 'p9_r2@test.local'),
  ('91000004-0000-4000-8000-000000000004', 'p9_out@test.local')
on conflict (id) do nothing;

insert into public.profiles (id, username, alias) values
  ('91000001-0000-4000-8000-000000000001', 'p9_org', 'Boss Organizer'),
  ('91000002-0000-4000-8000-000000000002', 'p9_r1', 'Rider One'),
  ('91000003-0000-4000-8000-000000000003', 'p9_r2', 'Rider Two'),
  ('91000004-0000-4000-8000-000000000004', 'p9_out', 'Outsider')
on conflict (id) do update set username = excluded.username, alias = excluded.alias;

create temp table pg_temp.p9_ids (k text primary key, id uuid not null);
grant all on table pg_temp.p9_ids to authenticated, anon;

-- Register Garage vehicles for rider1 and rider2
insert into public.vehicles (id, owner_id, kind, make, model, year, cover_photo_path, is_default) values
  ('92000001-0000-4000-8000-000000000001', '91000002-0000-4000-8000-000000000002', 'motorcycle', 'Yamaha', 'R1M', 2024, '91000002-0000-4000-8000-000000000002/11111111-1111-4111-8111-111111111111.webp', true),
  ('92000002-0000-4000-8000-000000000002', '91000003-0000-4000-8000-000000000003', 'motorcycle', 'Ducati', 'V4S', 2023, '91000003-0000-4000-8000-000000000003/22222222-2222-4222-8222-222222222222.webp', true);

-- Create a meet_up session as organizer (capacity = 2, published then opened)
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
with ins as (
  insert into public.sessions (
    title, description, requirements, category, session_kind,
    starts_at, ends_at, capacity, area_label, meeting_point, residential_confirmed
  ) values (
    'Phase 9 Midnight Meet', 'Bring cameras', 'Helm wajib', 'meet_up', 'meet_up',
    now() + interval '4 hours', now() + interval '8 hours', 2,
    'Kemang', 'SRID=4326;POINT(106.81234 -6.25987)', true
  ) returning id
) insert into pg_temp.p9_ids (k, id) select 's1', id from ins;

-- Publish -> open via set_session_registration_open
select is(
  public.transition_session((select id from pg_temp.p9_ids where k = 's1'), 'published')::text,
  'published',
  'draft transitions to published'
);
select is(
  public.set_session_registration_open((select id from pg_temp.p9_ids where k = 's1'), true)::text,
  'open',
  'set_session_registration_open(true) transitions published to open'
);

-- 1. Security checks on session_messages and new RPC grants
reset role;
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.session_messages'::regclass),
  'session_messages has RLS enabled and forced'
);
select ok(
  not has_table_privilege('authenticated', 'public.session_messages', 'insert,update,delete')
  and not has_table_privilege('anon', 'public.session_messages', 'select,insert,update,delete'),
  'session_messages denies direct client writes and all anon access'
);
select is(
  (select bool_or(has_function_privilege('anon', oid, 'execute'))
   from pg_proc
   where pronamespace = 'public'::regnamespace
     and proname in ('get_session_quick_preview', 'set_session_registration_open', 'list_my_notifications_v3', 'mark_notification_read', 'send_session_message', 'list_session_messages', 'list_my_session_chats')),
  false,
  'anon cannot execute any authenticated Phase 9 RPC'
);
select ok(
  has_function_privilege('anon', 'public.get_sessions_map_meta(uuid[])', 'execute'),
  'anon can fetch closed-enum get_sessions_map_meta for map icons'
);

-- 2. get_sessions_map_meta returns safe enum metadata only (zero free text or coords)
set local role anon;
select is(
  (select (el->>'session_kind')
   from jsonb_array_elements(public.get_sessions_map_meta(array[(select id from pg_temp.p9_ids where k = 's1')])) el
   limit 1),
  'meet_up',
  'get_sessions_map_meta returns exact session_kind for listable session'
);
select ok(
  public.get_sessions_map_meta(array[(select id from pg_temp.p9_ids where k = 's1')])::text !~ 'Phase 9 Midnight|Kemang|106\.812|-6\.259|Boss Organizer',
  'get_sessions_map_meta leaks zero title, area, organizer, or coordinates'
);

-- 3. Authenticated Quick Join preview returns safe fields and NEVER private coords or organizer_id
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', '91000002-0000-4000-8000-000000000002', true);
select is(
  public.get_session_quick_preview((select id from pg_temp.p9_ids where k = 's1'))->>'title',
  'Phase 9 Midnight Meet',
  'quick preview exposes session title to authenticated rider'
);
select is(
  public.get_session_quick_preview((select id from pg_temp.p9_ids where k = 's1'))->>'organizer_name',
  'Boss Organizer',
  'quick preview exposes organizer alias'
);
select is(
  (public.get_session_quick_preview((select id from pg_temp.p9_ids where k = 's1'))->>'slots_available')::int,
  2,
  'quick preview reports 2 available slots initially'
);
select ok(
  public.get_session_quick_preview((select id from pg_temp.p9_ids where k = 's1'))::text !~ '106\.812|-6\.259|91000001-0000-4000-8000-000000000001|Kemang|meeting_point|touring_checkpoints',
  'quick preview never leaks meeting_point, area_label, or organizer_id UUID'
);

-- 4. Rider1 requests to join with Garage vehicle -> Organizer receives join_request_received notification
with req as (
  select public.request_to_join_with_vehicle(
    (select id from pg_temp.p9_ids where k = 's1'),
    '92000001-0000-4000-8000-000000000001'
  ) as id
) insert into pg_temp.p9_ids (k, id) select 'r1_req', id from req;

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select is(
  (select count(*)::int from public.list_my_notifications_v3() where kind = 'join_request_received' and request_status = 'pending'),
  1,
  'organizer receives pending join_request_received notification'
);
select is(
  (select metadata->>'vehicle_label' from public.list_my_notifications_v3() where kind = 'join_request_received' limit 1),
  'Yamaha R1M (2024)',
  'organizer notification carries selected Garage vehicle label'
);
select is(
  (select metadata->>'requester_name' from public.list_my_notifications_v3() where kind = 'join_request_received' limit 1),
  'Rider One',
  'organizer notification carries requester name'
);

-- Outsider cannot approve rider1's request
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000004-0000-4000-8000-000000000004', true);
select throws_ok(
  format('select public.approve_join_request(%L::uuid)', (select id from pg_temp.p9_ids where k = 'r1_req')),
  'P0002',
  null,
  'unauthorized user cannot approve join request'
);

-- Organizer approves rider1 -> slots decrement, organizer notification auto-marked read & shows approved, rider1 receives join_request_approved
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select lives_ok(
  format('select public.approve_join_request(%L::uuid)', (select id from pg_temp.p9_ids where k = 'r1_req')),
  'organizer approves rider1 atomically'
);
-- Duplicate approval is rejected safely
select throws_ok(
  format('select public.approve_join_request(%L::uuid)', (select id from pg_temp.p9_ids where k = 'r1_req')),
  '23514',
  'request is not pending',
  'duplicate approval is rejected cleanly'
);
select is(
  (select request_status::text from public.list_my_notifications_v3() where kind = 'join_request_received' limit 1),
  'approved',
  'organizer stale notification reflects live approved request_status'
);
select ok(
  (select read_at is not null from public.list_my_notifications_v3() where kind = 'join_request_received' limit 1),
  'organizer join_request_received notification auto-marked read upon approval'
);

-- Rider1 checks notification & quick preview slots
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000002-0000-4000-8000-000000000002', true);
select is(
  (select count(*)::int from public.list_my_notifications_v3() where kind = 'join_request_approved' and read_at is null),
  1,
  'approved rider receives unread join_request_approved notification'
);
select is(
  (select session_title from public.list_my_notifications_v3() where kind = 'join_request_approved' limit 1),
  'Phase 9 Midnight Meet',
  'approved active rider sees session_title on approval notification'
);
select is(
  (public.get_session_quick_preview((select id from pg_temp.p9_ids where k = 's1'))->>'slots_available')::int,
  1,
  'quick preview now shows 1 slot available'
);
select is(
  public.mark_notification_read((select notification_id from public.list_my_notifications_v3() where kind = 'join_request_approved' limit 1)),
  true,
  'rider can mark single acceptance notification read'
);

-- 5. Close registration blocks new requests WITHOUT revoking rider1's private access!
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select is(
  public.set_session_registration_open((select id from pg_temp.p9_ids where k = 's1'), false)::text,
  'open',
  'closing registration keeps status open while setting registration_closed'
);
-- Non-organizer cannot toggle registration
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000002-0000-4000-8000-000000000002', true);
select throws_ok(
  format('select public.set_session_registration_open(%L::uuid, true)', (select id from pg_temp.p9_ids where k = 's1')),
  'P0002',
  null,
  'participant cannot toggle registration'
);
-- Approved rider1 STILL has private joined session access when registration is closed!
select ok(
  public.get_joined_session((select id from pg_temp.p9_ids where k = 's1')) is not null,
  'closing registration preserves existing approved participant private access'
);
-- Rider2 is blocked from requesting while registration is closed
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000003-0000-4000-8000-000000000003', true);
select throws_ok(
  format('select public.request_to_join_with_vehicle(%L::uuid, %L::uuid)', (select id from pg_temp.p9_ids where k = 's1'), '92000002-0000-4000-8000-000000000002'),
  '23514',
  'registration is closed',
  'new join requests rejected while registration is closed'
);

-- Re-open registration -> rider2 can request -> organizer rejects -> rider2 gets join_request_rejected WITHOUT session_title
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select lives_ok(
  format('select public.set_session_registration_open(%L::uuid, true)', (select id from pg_temp.p9_ids where k = 's1')),
  'organizer reopens registration'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000003-0000-4000-8000-000000000003', true);
with req2 as (
  select public.request_to_join_with_vehicle(
    (select id from pg_temp.p9_ids where k = 's1'),
    '92000002-0000-4000-8000-000000000002'
  ) as id
) insert into pg_temp.p9_ids (k, id) select 'r2_req', id from req2;

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select lives_ok(
  format('select public.reject_join_request(%L::uuid)', (select id from pg_temp.p9_ids where k = 'r2_req')),
  'organizer declines rider2'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000003-0000-4000-8000-000000000003', true);
select ok(
  exists (select 1 from public.list_my_notifications_v3() where kind = 'join_request_rejected' and session_title is null),
  'declined rider gets join_request_rejected with NULL session_title'
);

-- 6. Authorized Session Chat: organizer & active rider1 can send/read; outsider & rejected rider2 are blocked
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000001-0000-4000-8000-000000000001', true);
select is(
  public.send_session_message((select id from pg_temp.p9_ids where k = 's1'), 'Briefing pukul 22:00!')->>'body',
  'Briefing pukul 22:00!',
  'organizer can send message in session chat'
);
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000002-0000-4000-8000-000000000002', true);
select is(
  public.send_session_message((select id from pg_temp.p9_ids where k = 's1'), 'Siap meluncur!')->>'sender_name',
  'Rider One',
  'active participant can send message in session chat'
);
select is(
  jsonb_array_length(public.list_session_messages((select id from pg_temp.p9_ids where k = 's1'))->'messages'),
  2,
  'active participant reads both chat messages'
);
select is(
  jsonb_array_length(public.list_my_session_chats()),
  1,
  'list_my_session_chats returns active session chat thread'
);

-- Outsider cannot read or send in session chat
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000004-0000-4000-8000-000000000004', true);
select throws_ok(
  format('select public.send_session_message(%L::uuid, %L)', (select id from pg_temp.p9_ids where k = 's1'), 'Intruder'),
  'P0002',
  null,
  'outsider cannot send messages to session chat'
);
select is(
  public.list_session_messages((select id from pg_temp.p9_ids where k = 's1'))::text,
  null,
  'outsider cannot read session chat messages'
);

-- Empty message rejected
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000002-0000-4000-8000-000000000002', true);
select throws_ok(
  format('select public.send_session_message(%L::uuid, %L)', (select id from pg_temp.p9_ids where k = 's1'), '   '),
  '23514',
  null,
  'blank chat message is rejected'
);

select * from finish();
rollback;
