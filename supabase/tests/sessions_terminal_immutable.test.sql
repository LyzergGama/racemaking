begin;
select plan(13);

insert into auth.users (id, raw_user_meta_data)
values ('d1000000-0000-0000-0000-000000000001', '{"username":"m4_terminal"}');

-- Fixtures are created by the privileged test runner.
insert into public.sessions
  (id, organizer_id, title, category, status, starts_at, ends_at,
   capacity, meeting_point, residential_confirmed, description, requirements)
values
  ('d1000000-0000-0000-0000-000000000001',
   'd1000000-0000-0000-0000-000000000001',
   'M4 completed', 'meet_up', 'completed',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'Original description', 'Original requirements'),
  ('d1000000-0000-0000-0000-000000000002',
   'd1000000-0000-0000-0000-000000000001',
   'M4 cancelled', 'meet_up', 'cancelled',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'Original description', 'Original requirements'),
  ('d1000000-0000-0000-0000-000000000003',
   'd1000000-0000-0000-0000-000000000001',
   'M4 expired', 'meet_up', 'expired',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true, 'Original description', 'Original requirements'),
  ('d1000000-0000-0000-0000-000000000004',
   'd1000000-0000-0000-0000-000000000001',
   'M4 draft transition', 'meet_up', 'draft',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null),
  ('d1000000-0000-0000-0000-000000000005',
   'd1000000-0000-0000-0000-000000000001',
   'M4 published expiry', 'meet_up', 'published',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true, null, null);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-000000000001', true);

select throws_ok($$update public.sessions set title = 'Changed' where id = 'd1000000-0000-0000-0000-000000000001'$$,
  '23514', 'terminal sessions cannot be changed', 'completed title cannot be edited');
select throws_ok($$update public.sessions set description = 'Changed' where id = 'd1000000-0000-0000-0000-000000000001'$$,
  '23514', 'terminal sessions cannot be changed', 'completed description cannot be edited');
select throws_ok($$update public.sessions set requirements = 'Changed' where id = 'd1000000-0000-0000-0000-000000000001'$$,
  '23514', 'terminal sessions cannot be changed', 'completed requirements cannot be edited');

select throws_ok($$update public.sessions set title = 'Changed' where id = 'd1000000-0000-0000-0000-000000000002'$$,
  '23514', 'terminal sessions cannot be changed', 'cancelled title cannot be edited');
select throws_ok($$update public.sessions set description = 'Changed' where id = 'd1000000-0000-0000-0000-000000000002'$$,
  '23514', 'terminal sessions cannot be changed', 'cancelled description cannot be edited');
select throws_ok($$update public.sessions set requirements = 'Changed' where id = 'd1000000-0000-0000-0000-000000000002'$$,
  '23514', 'terminal sessions cannot be changed', 'cancelled requirements cannot be edited');

select throws_ok($$update public.sessions set title = 'Changed' where id = 'd1000000-0000-0000-0000-000000000003'$$,
  '23514', 'terminal sessions cannot be changed', 'expired title cannot be edited');
select throws_ok($$update public.sessions set description = 'Changed' where id = 'd1000000-0000-0000-0000-000000000003'$$,
  '23514', 'terminal sessions cannot be changed', 'expired description cannot be edited');
select throws_ok($$update public.sessions set requirements = 'Changed' where id = 'd1000000-0000-0000-0000-000000000003'$$,
  '23514', 'terminal sessions cannot be changed', 'expired requirements cannot be edited');

select lives_ok(
  $$select public.transition_session('d1000000-0000-0000-0000-000000000004', 'cancelled')$$,
  'organizer can still cancel a draft through the lifecycle RPC'
);
select is(
  (select status::text from public.sessions where id = 'd1000000-0000-0000-0000-000000000004'),
  'cancelled',
  'the organizer transition reaches cancelled'
);

reset role;
set local role service_role;

select lives_ok(
  $$update public.sessions set title = 'Privileged correction' where id = 'd1000000-0000-0000-0000-000000000001'$$,
  'privileged service operation can correct a terminal session'
);
select lives_ok(
  $$update public.sessions set status = 'expired' where id = 'd1000000-0000-0000-0000-000000000005'$$,
  'privileged expiry transition remains available'
);

select * from finish();
rollback;
