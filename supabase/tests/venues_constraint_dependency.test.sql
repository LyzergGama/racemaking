-- M2 follow-up (review C2b): session_venue_listable relies on venues_compete_needs_closed_course.
-- For a COMPETE category, "category = any(permitted_event_types)" already implies "is_closed_course" because the table constraint
-- forbids a venue from permitting a compete category unless it is a closed course. The is_closed_course conjunct in the predicate
-- is therefore redundant TODAY, and it is kept as defense in depth. These tests pin the dependency so that weakening the constraint,
-- or changing session_group, fails loudly instead of silently changing what discovery lists.
-- WRITTEN, NOT EXECUTED unless the follow-up handover says otherwise.
begin;
select plan(13);
insert into auth.users (id, raw_user_meta_data) values ('c8dddddd-dddd-dddd-dddd-dddddddddddd', '{"username":"cv_adm"}');
update public.profiles set role = 'admin' where id = 'c8dddddd-dddd-dddd-dddd-dddddddddddd';
insert into public.approved_venues (id, name, operator_name, location, province, permitted_event_types, is_closed_course, authorization_evidence_path, verification_status, last_verified_at, verified_by) values
 ('c8000001-0000-0000-0000-000000000000', 'CV closed all', 'Op', 'SRID=4326;POINT(106.9 -6.5)', 'Jawa Barat', '{track_session,drag_event,track_day,meet_up}', true, 'ev/1', 'verified', now(), 'c8dddddd-dddd-dddd-dddd-dddddddddddd'),
 ('c8000002-0000-0000-0000-000000000000', 'CV closed drag only', 'Op', 'SRID=4326;POINT(106.91 -6.5)', 'Jawa Barat', '{drag_event}', true, 'ev/2', 'verified', now(), 'c8dddddd-dddd-dddd-dddd-dddddddddddd'),
 ('c8000003-0000-0000-0000-000000000000', 'CV open plain', 'Op', 'SRID=4326;POINT(106.92 -6.5)', 'Jawa Barat', '{meet_up,convoy,community_event}', false, 'ev/3', 'verified', now(), 'c8dddddd-dddd-dddd-dddd-dddddddddddd'),
 ('c8000004-0000-0000-0000-000000000000', 'CV closed nothing', 'Op', 'SRID=4326;POINT(106.93 -6.5)', 'Jawa Barat', '{}', true, 'ev/4', 'verified', now(), 'c8dddddd-dddd-dddd-dddd-dddddddddddd'),
 ('c8000005-0000-0000-0000-000000000000', 'CV suspended closed', 'Op', 'SRID=4326;POINT(106.94 -6.5)', 'Jawa Barat', '{track_session}', true, 'ev/5', 'suspended', now(), 'c8dddddd-dddd-dddd-dddd-dddddddddddd');

-- 1. the constraint exists, is validated, and lists exactly the compete categories
select ok((select convalidated from pg_constraint where conrelid = 'public.approved_venues'::regclass and conname = 'venues_compete_needs_closed_course'), 'venues_compete_needs_closed_course exists and is validated');
select is((select array_agg(c order by c) from unnest(enum_range(null::public.session_category)) c where public.session_group(c) = 'compete'),
          (select array_agg(c order by c) from unnest(array['track_session', 'drag_event', 'track_day']::public.session_category[]) c),
          'session_group puts exactly track_session, drag_event and track_day in the compete group');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.approved_venues'::regclass and conname = 'venues_compete_needs_closed_course') ~ 'track_session.*drag_event.*track_day', 'the constraint definition names the same three categories as session_group');

-- 2. the constraint rejects each compete category at a venue that is not a closed course (the dependency itself)
select throws_ok($$insert into public.approved_venues (name, operator_name, location, province, permitted_event_types, is_closed_course) values ('CV bad ts', 'Op', 'SRID=4326;POINT(106.5 -6.5)', 'Jawa Barat', '{track_session}', false)$$, '23514', 'new row for relation "approved_venues" violates check constraint "venues_compete_needs_closed_course"', 'track_session cannot be permitted at a venue that is not a closed course');
select throws_ok($$insert into public.approved_venues (name, operator_name, location, province, permitted_event_types, is_closed_course) values ('CV bad de', 'Op', 'SRID=4326;POINT(106.5 -6.5)', 'Jawa Barat', '{drag_event}', false)$$, '23514', 'new row for relation "approved_venues" violates check constraint "venues_compete_needs_closed_course"', 'drag_event cannot be permitted at a venue that is not a closed course');
select throws_ok($$insert into public.approved_venues (name, operator_name, location, province, permitted_event_types, is_closed_course) values ('CV bad td', 'Op', 'SRID=4326;POINT(106.5 -6.5)', 'Jawa Barat', '{track_day}', false)$$, '23514', 'new row for relation "approved_venues" violates check constraint "venues_compete_needs_closed_course"', 'track_day cannot be permitted at a venue that is not a closed course');
select throws_ok($$update public.approved_venues set is_closed_course = false where id = 'c8000002-0000-0000-0000-000000000000'$$, '23514', 'new row for relation "approved_venues" violates check constraint "venues_compete_needs_closed_course"', 'an existing venue that permits a compete category cannot stop being a closed course');

-- 3. no row anywhere permits a compete category without being a closed course (holds on a populated database too)
select is_empty($$select v.id from public.approved_venues v, unnest(v.permitted_event_types) c where public.session_group(c) = 'compete' and not v.is_closed_course$$, 'no venue permits a compete category without being a closed course');

-- 4. equivalence: dropping the is_closed_course conjunct would change nothing, for every venue and every category
select is_empty($$select v.id, c from public.approved_venues v cross join unnest(enum_range(null::public.session_category)) c
   where public.session_venue_listable(v.id, c) is distinct from (v.verification_status = 'verified' and (public.session_group(c) <> 'compete' or c = any (v.permitted_event_types)))$$, 'session_venue_listable equals the predicate without is_closed_course for every venue and category');

-- 5. the protections that matter still hold (nothing was weakened)
select ok(public.session_venue_listable('c8000001-0000-0000-0000-000000000000', 'track_day'), 'closed venue that permits the category is listable');
select ok(not public.session_venue_listable('c8000002-0000-0000-0000-000000000000', 'track_day'), 'closed venue that does not permit the category is not listable');
select ok(not public.session_venue_listable('c8000003-0000-0000-0000-000000000000', 'drag_event'), 'a plain venue is not listable for a compete category');
select ok(not public.session_venue_listable('c8000005-0000-0000-0000-000000000000', 'track_session'), 'a suspended venue is not listable');
select * from finish();
rollback;
