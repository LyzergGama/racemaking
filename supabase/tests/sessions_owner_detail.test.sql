begin;
select plan(16);

insert into auth.users (id, raw_user_meta_data)
values
  ('d2000000-0000-0000-0000-000000000001', '{"username":"m4_owner"}'),
  ('d2000000-0000-0000-0000-000000000002', '{"username":"m4_other"}');

insert into public.sessions
  (id, organizer_id, title, category, status, starts_at, ends_at,
   capacity, meeting_point, residential_confirmed)
values
  ('d2000000-0000-0000-0000-000000000001',
   'd2000000-0000-0000-0000-000000000001',
   'M4 private owner detail', 'meet_up', 'draft',
   now() + interval '2 days', now() + interval '2 days 5 hours',
   20, 'SRID=4326;POINT(106.81234 -6.20987)', true);

select ok(
  (select prosecdef
   from pg_proc
   where oid = 'public.get_my_session(uuid)'::regprocedure),
  'owner detail RPC is SECURITY DEFINER'
);

select is(
  (select proowner::regrole::text
   from pg_proc
   where oid = 'public.get_my_session(uuid)'::regprocedure),
  'postgres',
  'owner detail RPC is owned by postgres'
);

select ok(
  (select proconfig @> array['search_path=""', 'row_security=off']
   from pg_proc
   where oid = 'public.get_my_session(uuid)'::regprocedure),
  'owner detail RPC has empty search_path and row_security=off'
);

select ok(
  (select proacl is not null
     and not exists (
       select 1 from aclexplode(proacl) a where a.grantee = 0
     )
   from pg_proc
   where oid = 'public.get_my_session(uuid)'::regprocedure),
  'owner detail RPC is not executable by PUBLIC'
);

select ok(
  has_function_privilege('authenticated', 'public.get_my_session(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.get_my_session(uuid)', 'execute'),
  'only authenticated users receive RPC execute permission'
);

select ok(
  not has_table_privilege('authenticated', 'public.sessions', 'SELECT'),
  'authenticated has no table-wide SELECT privilege on sessions'
);

select ok(
  not has_column_privilege('authenticated', 'public.sessions', 'meeting_point', 'SELECT'),
  'authenticated cannot directly SELECT meeting_point'
);

select ok(
  not has_column_privilege('authenticated', 'public.sessions', 'public_location', 'SELECT'),
  'authenticated cannot directly SELECT public_location'
);

select ok(
  has_column_privilege('authenticated', 'public.sessions', 'title', 'SELECT'),
  'authenticated retains SELECT on safe session columns'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd2000000-0000-0000-0000-000000000001', true);

select throws_ok(
  $$select meeting_point from public.sessions where id = 'd2000000-0000-0000-0000-000000000001'$$,
  '42501', null,
  'direct meeting_point read is denied'
);

select throws_ok(
  $$select public_location from public.sessions where id = 'd2000000-0000-0000-0000-000000000001'$$,
  '42501', null,
  'direct public_location read is denied'
);

select ok(
  public.get_my_session('d2000000-0000-0000-0000-000000000001') is not null,
  'owner can retrieve their session through the RPC'
);

select is(
  public.get_my_session('d2000000-0000-0000-0000-000000000001')->>'title',
  'M4 private owner detail',
  'owner RPC returns the expected safe session details'
);

select ok(
  abs((public.get_my_session('d2000000-0000-0000-0000-000000000001')->'meeting_point'->>'lat')::numeric - (-6.20987)) < 0.000000001
  and
  abs((public.get_my_session('d2000000-0000-0000-0000-000000000001')->'meeting_point'->>'lng')::numeric - 106.81234) < 0.000000001,
  'owner RPC returns the exact private meeting coordinates'
);

select set_config('request.jwt.claim.sub', 'd2000000-0000-0000-0000-000000000002', true);

select is(
  public.get_my_session('d2000000-0000-0000-0000-000000000001'),
  null::jsonb,
  'a different authenticated user cannot retrieve the owner detail'
);

reset role;
set local role anon;

select throws_ok(
  $$select public.get_my_session('d2000000-0000-0000-0000-000000000001')$$,
  '42501', null,
  'anonymous users cannot execute the owner detail RPC'
);

select * from finish();
rollback;
