-- Phase 5 / M6-A: venue catalogue. Authorization, lifecycle, verification gate, audit history, duplicates, seed idempotency.
begin;
select plan(85);
insert into auth.users (id, raw_user_meta_data) values
 ('a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '{"username":"m6_admin"}'), ('a6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '{"username":"m6_user"}'), ('a6cccccc-cccc-cccc-cccc-cccccccccccc', '{"username":"m6_mod"}');
update public.profiles set role = 'admin' where id = 'a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
update public.profiles set role = 'moderator' where id = 'a6cccccc-cccc-cccc-cccc-cccccccccccc';

-- Seed: 19 candidates, name only, DRAFT + UNVERIFIED, nothing invented
select is((select count(*)::int from public.venues where slug in ('mandalika','sentul-besar','sentul-karting','mijen','boyolali','gelora-bung-tomo','gery-mang','bukit-peusar','cibatu','manggul','zabaq','skyland','balipat','marido','taman-pasir-panjang-indah','kalan','puncak-mario','fregeb-waninggap-sai-gau-tak','sentul-drag')), 19, 'all 19 candidates are seeded');
select is((select count(*)::int from public.venues where created_by is null and lifecycle_status = 'draft' and verification_status = 'unverified' and reference_lat is null and reference_lng is null and venue_type is null and country is null and province is null and city is null and address is null and description is null and cardinality(disciplines) = 0 and cardinality(alternative_names) = 0 and verified_by is null and verified_at is null), 18, 'unreviewed seeds are DRAFT + UNVERIFIED with every unknown field NULL');
select is((select count(*)::int from public.venue_links l join public.venues v on v.id = l.venue_id where v.created_by is null and v.verification_status = 'unverified'), 0, 'unverified seeds carry no invented sources or links');
select is((select count(distinct name)::int from public.venues where slug in ('sentul-besar','sentul-karting','sentul-drag')), 3, 'the three Sentul facilities are three separate venues');
select is((select count(*)::int from public.venue_audit a join public.venues v on v.id = a.venue_id where v.created_by is null and a.action = 'created' and a.actor_id is null), 19, 'each seed has exactly one creation audit row');
update public.venues set province = 'Edited by hand' where slug = 'sentul-besar';
select is(public.seed_venue_candidates(), 0, 're-running the seed inserts nothing');
select is((select count(*)::int from public.venues where created_by is null and slug in ('mandalika','sentul-besar','sentul-karting','mijen','boyolali','gelora-bung-tomo','gery-mang','bukit-peusar','cibatu','manggul','zabaq','skyland','balipat','marido','taman-pasir-panjang-indah','kalan','puncak-mario','fregeb-waninggap-sai-gau-tak','sentul-drag')), 19, 'still 19 venues after a second run');
select is((select province from public.venues where slug = 'sentul-besar'), 'Edited by hand', 're-seeding never overwrites an edit');
select is((select count(*)::int from public.venue_audit a join public.venues v on v.id = a.venue_id where v.slug = 'mandalika'), 1, 're-seeding writes no extra audit rows');
select is((select count(*)::int from public.approved_venues where name in ('Mandalika', 'Sentul Besar', 'Sentul Drag')), 0, 'seeding does not touch the M1 approved_venues table that sessions use');
select ok(has_function_privilege('authenticated', 'public.seed_venue_candidates()', 'execute') = false and has_function_privilege('anon', 'public.seed_venue_candidates()', 'execute') = false, 'the seed function is not callable by clients');
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'venues' and column_name ~ 'boundary|geometry|polygon|track|length'), 0, 'venues carry no boundary or track-configuration columns (M6-B)');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.venues'::regclass, 'public.venue_links'::regclass, 'public.venue_audit'::regclass)), 'RLS is enabled on all three tables');
select ok(not has_function_privilege('anon', 'public.admin_create_venue(jsonb)', 'execute') and has_function_privilege('authenticated', 'public.admin_create_venue(jsonb)', 'execute'), 'admin RPCs are executable by signed-in users only (the body then requires an administrator)');

-- Direct writes and the privileged-writer guards
select throws_ok($$insert into public.venues (slug, name, lifecycle_status) values ('x-approved', 'X Approved', 'approved')$$, '23514', 'a new venue must start as draft and unverified', 'even a privileged writer cannot insert a non-draft venue');
select throws_ok($$update public.venues set slug = 'renamed' where slug = 'mandalika'$$, '23514', 'slug and creation details cannot be changed', 'the slug is immutable');
select throws_ok($$update public.venue_audit set note = 'tampered'$$, '23514', 'venue audit history is append-only', 'audit rows cannot be updated');
select throws_ok($$delete from public.venue_audit$$, '23514', 'venue audit history is append-only', 'audit rows cannot be deleted');

-- anon
set local role anon;
select throws_ok($$select count(*) from public.venues$$, '42501', null, 'anon cannot read the catalogue');
select throws_ok($$select public.admin_create_venue('{"name":"Anon"}'::jsonb)$$, '42501', null, 'anon cannot create a venue');

-- ordinary user
reset role; set local role authenticated;
select set_config('request.jwt.claim.sub', 'a6bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', true);
select is((select count(*)::int from public.venues) + (select count(*)::int from public.venue_links) + (select count(*)::int from public.venue_audit), 0, 'a signed-in non-admin sees nothing (RLS)');
select throws_ok($$insert into public.venues (slug, name) values ('u', 'U')$$, '42501', null, 'a user cannot insert into venues');
select throws_ok($$update public.venues set name = 'Hacked'$$, '42501', null, 'a user cannot update venues');
select throws_ok($$delete from public.venues$$, '42501', null, 'a user cannot delete venues');
select throws_ok($$insert into public.venue_audit (venue_id, action) select id, 'updated' from public.venues limit 1$$, '42501', null, 'a user cannot write audit rows');
select throws_ok($$select public.admin_create_venue('{"name":"User Venue"}'::jsonb)$$, '42501', 'administrator only', 'a user cannot create a venue through the RPC');
select throws_ok($$select public.admin_set_venue_lifecycle('00000000-0000-0000-0000-000000000000', 'approved')$$, '42501', 'administrator only', 'a user cannot approve');
select throws_ok($$select public.admin_set_venue_verification('00000000-0000-0000-0000-000000000000', 'verified')$$, '42501', 'administrator only', 'a user cannot verify');
select throws_ok($$select public.admin_add_venue_link('00000000-0000-0000-0000-000000000000', 'official', 'https://example.org')$$, '42501', 'administrator only', 'a user cannot add links');

-- moderator is not an administrator
select set_config('request.jwt.claim.sub', 'a6cccccc-cccc-cccc-cccc-cccccccccccc', true);
select throws_ok($$select public.admin_create_venue('{"name":"Mod Venue"}'::jsonb)$$, '42501', 'administrator only', 'a moderator cannot administer venues');

-- administrator: create, normalisation, validation, duplicates
select set_config('request.jwt.claim.sub', 'a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);
select is((select count(*)::int from public.venues where slug in ('mandalika', 'sentul-drag')), 2, 'an administrator can read the catalogue');
select lives_ok($$select public.admin_create_venue('{"name":"  Admin   Test Track ","alternative_names":["ATT"," "],"country":"id","province":"Jawa Barat","reference_lat":-6.5,"reference_lng":106.9,"disciplines":["karting","drag_racing","karting"],"venue_type":"circuit"}'::jsonb)$$, 'an administrator creates a venue');
select is((select lifecycle_status::text || '/' || verification_status::text from public.venues where slug = 'admin-test-track'), 'draft/unverified', 'a new venue is DRAFT + UNVERIFIED');
select is((select name from public.venues where slug = 'admin-test-track'), 'Admin Test Track', 'the name is trimmed and collapsed');
select is((select country from public.venues where slug = 'admin-test-track'), 'ID', 'the country code is upper-cased');
select is((select alternative_names from public.venues where slug = 'admin-test-track'), array['ATT'], 'blank alternative names are dropped');
select is((select cardinality(disciplines) from public.venues where slug = 'admin-test-track'), 2, 'duplicate disciplines collapse');
select is((select created_by from public.venues where slug = 'admin-test-track'), 'a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'creation is attributed to the administrator');
select is((select actor_id from public.venue_audit where action = 'created' and venue_id = (select id from public.venues where slug = 'admin-test-track')), 'a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'the creation audit row names the administrator');
select throws_ok($$select public.admin_create_venue('{"name":"admin test  TRACK"}'::jsonb)$$, '23505', null, 'duplicate name (case and spacing ignored) is rejected');
select throws_ok($$select public.admin_create_venue('{"name":"PERTAMINA MANDALIKA INTERNATIONAL CIRCUIT"}'::jsonb)$$, '23505', null, 'a seeded name cannot be duplicated');
select lives_ok($$select public.admin_create_venue('{"name":"Admin-Test Track"}'::jsonb)$$, 'a different name with the same slug base is allowed');
select is((select count(*)::int from public.venues where slug = 'admin-test-track-2'), 1, 'the slug gets a numeric suffix');
select throws_ok($$select public.admin_create_venue('{"description":"no name"}'::jsonb)$$, '23514', 'name is required', 'a name is required');
select throws_ok($$select public.admin_create_venue('{"name":"Half Coord","reference_lat":-6.5}'::jsonb)$$, '23514', null, 'latitude without longitude is rejected');
select throws_ok($$select public.admin_create_venue('{"name":"Bad Lat","reference_lat":95,"reference_lng":106}'::jsonb)$$, '23514', null, 'out-of-range latitude is rejected');
select throws_ok($$select public.admin_create_venue('{"name":"Bad Country","country":"IDN"}'::jsonb)$$, '23514', null, 'a country must be a two-letter code');
select throws_ok($$select public.admin_create_venue('{"name":"Bad Discipline","disciplines":["flying"]}'::jsonb)$$, '22P02', null, 'an unknown discipline is rejected');

-- update
select lives_ok($$select public.admin_update_venue((select id from public.venues where slug = 'admin-test-track'), '{"name":"Admin Test Track","city":"Bogor","country":"ID","province":"Jawa Barat","reference_lat":-6.5,"reference_lng":106.9,"disciplines":["karting","drag_racing"],"alternative_names":["ATT"],"venue_type":"circuit"}'::jsonb)$$, 'an administrator edits a venue');
select is((select count(*)::int from public.venue_audit where action = 'updated' and venue_id = (select id from public.venues where slug = 'admin-test-track') and changes ? 'city'), 1, 'the edit is audited with the changed field');
select is((select count(*)::int from public.venue_audit where action = 'updated' and venue_id = (select id from public.venues where slug = 'admin-test-track') and changes ? 'name'), 0, 'unchanged fields are not listed');
select throws_ok($$select public.admin_update_venue('00000000-0000-0000-0000-000000000000', '{"name":"Nope"}'::jsonb)$$, 'P0002', 'venue not found', 'editing a missing venue fails');
select throws_ok($$select public.admin_update_venue((select id from public.venues where slug = 'admin-test-track-2'), '{"name":"PERTAMINA MANDALIKA INTERNATIONAL CIRCUIT"}'::jsonb)$$, '23505', null, 'renaming onto an existing name is rejected');
select throws_ok($$update public.venues set name = 'Direct' where slug = 'admin-test-track'$$, '42501', null, 'even an administrator cannot write the table directly');

-- links
select lives_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'admin-test-track'), 'official', 'https://example.org/track', 'Website')$$, 'an official link is added');
select throws_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'admin-test-track'), 'official', 'https://example.org/track')$$, '23505', null, 'the same link twice is rejected');
select throws_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'admin-test-track'), 'official', 'javascript:alert(1)')$$, '23514', null, 'a non-http link is rejected');

-- verification gate
select throws_ok($$select public.admin_set_venue_verification((select id from public.venues where slug = 'admin-test-track'), 'verified')$$, '23514', 'verification needs at least one verification source', 'verification needs a recorded source');
select lives_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'admin-test-track'), 'verification_source', 'https://example.org/proof', 'Proof', 'owner supplied')$$, 'a verification source is added');
select is((select count(*)::int from public.venue_audit where action = 'link_added' and venue_id = (select id from public.venues where slug = 'admin-test-track')), 2, 'both links are in the audit history');
select lives_ok($$select public.admin_set_venue_verification((select id from public.venues where slug = 'admin-test-track'), 'partially_verified', 'first pass')$$, 'verification moves to partially verified');
select is((select verified_by from public.venues where slug = 'admin-test-track'), 'a6aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'the verifier is the administrator');

-- lifecycle
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'approved')$$, '23514', 'illegal venue status change draft -> approved', 'a draft cannot be approved directly');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'under_review')$$, 'draft goes under review');
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'approved')$$, '23514', 'an approved venue must be verified', 'partially verified is not enough for approval');
select lives_ok($$select public.admin_set_venue_verification((select id from public.venues where slug = 'admin-test-track'), 'verified')$$, 'verification moves to verified');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'approved', 'checked')$$, 'a verified venue under review is approved');
select throws_ok($$select public.admin_set_venue_verification((select id from public.venues where slug = 'admin-test-track'), 'unverified')$$, '23514', 'an approved venue must be verified', 'an approved venue cannot be downgraded without suspending it');
select throws_ok($$select public.admin_remove_venue_link((select id from public.venue_links where url = 'https://example.org/proof'))$$, '23514', 'verification needs at least one verification source', 'the last verification source cannot be removed while verified');
select lives_ok($$select public.admin_remove_venue_link((select id from public.venue_links where url = 'https://example.org/track'))$$, 'an official link can be removed');
select is((select count(*)::int from public.venue_audit where action = 'link_removed' and venue_id = (select id from public.venues where slug = 'admin-test-track')), 1, 'the removal is audited');
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'suspended')$$, '23514', 'a reason is required', 'suspension needs a reason');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'suspended', 'complaint received')$$, 'an approved venue is suspended');
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'approved')$$, '23514', 'illegal venue status change suspended -> approved', 'a suspended venue cannot be reinstated without a new review');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track'), 'under_review')$$, 'a suspended venue goes back under review');
select is((select note from public.venue_audit where action = 'lifecycle_changed' and to_lifecycle = 'suspended' and venue_id = (select id from public.venues where slug = 'admin-test-track')), 'complaint received', 'the reason is stored in the audit history');
select is((select string_agg(to_lifecycle::text, '>' order by id) from public.venue_audit where action = 'lifecycle_changed' and venue_id = (select id from public.venues where slug = 'admin-test-track')), 'under_review>approved>suspended>under_review', 'the audit history reproduces the lifecycle');
-- reject and archive on the second venue
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track-2'), 'under_review')$$, 'second venue goes under review');
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track-2'), 'rejected', '   ')$$, '23514', 'a reason is required', 'rejection needs a non-blank reason');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track-2'), 'rejected', 'no evidence')$$, 'the second venue is rejected with a reason');
select lives_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track-2'), 'archived', 'duplicate of another entry')$$, 'a rejected venue is archived');
select throws_ok($$select public.admin_update_venue((select id from public.venues where slug = 'admin-test-track-2'), '{"name":"Revived"}'::jsonb)$$, '23514', 'archived venues cannot be changed', 'an archived venue cannot be edited');
select throws_ok($$select public.admin_set_venue_lifecycle((select id from public.venues where slug = 'admin-test-track-2'), 'draft')$$, '23514', 'archived venues cannot be changed', 'an archived venue cannot change status');
select throws_ok($$select public.admin_add_venue_link((select id from public.venues where slug = 'admin-test-track-2'), 'official', 'https://example.org/x')$$, '23514', 'archived venues cannot be changed', 'an archived venue cannot get new links');
select lives_ok($$select public.admin_create_venue('{"name":"Admin-Test Track"}'::jsonb)$$, 'an archived venue frees its name');
select * from finish();
rollback;
