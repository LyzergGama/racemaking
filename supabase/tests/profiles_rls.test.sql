begin;
select plan(17);
insert into auth.users (id, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', '{"username":"Alice_01"}'),
  ('22222222-2222-2222-2222-222222222222', '{"username":"bad name!"}');

select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'RLS enabled on profiles');
select is((select username::text from public.profiles where id = '11111111-1111-1111-1111-111111111111'), 'alice_01', 'profile auto-created, username lowercased');
select ok((select username::text from public.profiles where id = '22222222-2222-2222-2222-222222222222') like 'user\_%', 'invalid username falls back to generated');
select is((select verification_level::text || '/' || role::text from public.profiles where id = '11111111-1111-1111-1111-111111111111'), 'unverified/user', 'new accounts are unverified, role user');
select hasnt_column('public', 'profiles_public', 'role', 'public view hides role');

set local role anon;
select throws_ok('select * from public.profiles', '42501', null, 'anon cannot read profiles table');
select is((select count(*) from public.profiles_public where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222')), 2::bigint, 'anon reads public view');
select ok(public.username_available('free_name') and not public.username_available('Alice_01'), 'username_available works for anon');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
select is((select count(*) from public.profiles), 1::bigint, 'user sees only own row in profiles');
select lives_ok($$update public.profiles set alias = 'Alice', region_code = 'ID-JK' where id = '11111111-1111-1111-1111-111111111111'$$, 'user edits own alias and region');
select throws_ok($$update public.profiles set verification_level = 'organizer_verified'$$, '42501', null, 'user cannot self-verify');
select throws_ok($$update public.profiles set role = 'admin'$$, '42501', null, 'user cannot self-promote');
select throws_ok($$insert into public.profiles (id, username) values (gen_random_uuid(), 'sneaky')$$, '42501', null, 'user cannot insert profiles');
select throws_ok($$delete from public.profiles$$, '42501', null, 'user cannot delete profiles');
select throws_ok($$update public.profiles set username = 'AB'$$, '23514', null, 'username format enforced');
select throws_ok($$update public.profiles set region_code = 'XX-1'$$, '23514', null, 'region format enforced');
with u as (update public.profiles set alias = 'hijack' where id = '22222222-2222-2222-2222-222222222222' returning 1)
select is((select count(*) from u), 0::bigint, 'user cannot edit another profile');
select * from finish();
rollback;
