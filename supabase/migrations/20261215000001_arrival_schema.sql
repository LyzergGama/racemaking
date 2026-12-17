-- Phase 6 / M4, patch 1: arrival verification storage (ADR 0017). Forward-only; no existing object or row changes.
-- Clients get NO grant on any of these tables: every read and write goes through the definer RPCs of patch 2.
-- No coordinates and no distance are stored anywhere.
create type public.arrival_method as enum ('gps', 'manual');
create type public.session_notification_kind as enum ('arrival_extended', 'participant_removed');

create table public.session_checkins (
  session_id uuid primary key references public.sessions (id) on delete cascade,
  opened_at timestamptz not null default now(),
  opened_by uuid not null,
  radius_m integer not null default 100,
  deadline timestamptz not null,
  extensions_used integer not null default 0,
  constraint checkins_radius_range check (radius_m between 50 and 500),
  constraint checkins_extension_cap check (extensions_used between 0 and 6)
);

create table public.session_arrivals (
  participant_id uuid primary key references public.session_participants (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  method public.arrival_method not null,
  verified_at timestamptz not null default now(),
  verified_by uuid not null, -- the rider for gps, the organizer for manual
  accuracy_m integer,
  constraint arrivals_accuracy check ((method = 'gps' and accuracy_m between 0 and 100) or (method = 'manual' and accuracy_m is null))
);
create index session_arrivals_session_idx on public.session_arrivals (session_id);

-- Audit trail. No foreign key on the people columns: history must not be rewritten when an account is deleted.
create table public.session_checkin_audit (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions (id) on delete cascade,
  action text not null check (action in ('opened', 'arrived_gps', 'arrived_manual', 'extended', 'removed')),
  actor_id uuid,
  participant_id uuid,
  at timestamptz not null default now()
);
create index session_checkin_audit_session_idx on public.session_checkin_audit (session_id, at);
create function public.session_checkin_audit_immutable() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'the check-in audit trail cannot be changed' using errcode = '23514'; end $$;
revoke all on function public.session_checkin_audit_immutable() from public, anon, authenticated;
create trigger session_checkin_audit_immutable before update on public.session_checkin_audit for each row execute function public.session_checkin_audit_immutable();

create table public.session_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  kind public.session_notification_kind not null,
  new_deadline timestamptz,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index session_notifications_recipient_idx on public.session_notifications (recipient_id, created_at desc);

alter table public.session_checkins enable row level security;
alter table public.session_arrivals enable row level security;
alter table public.session_checkin_audit enable row level security;
alter table public.session_notifications enable row level security;
revoke all on public.session_checkins, public.session_arrivals, public.session_checkin_audit, public.session_notifications from anon, authenticated;
