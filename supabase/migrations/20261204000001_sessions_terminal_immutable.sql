-- M4: organizers cannot edit sessions after they reach a terminal state.
-- Privileged system operations remain available to trusted database roles.

create function public.sessions_terminal_immutable_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and old.status in ('completed', 'cancelled', 'expired') then
    raise exception 'terminal sessions cannot be changed'
      using errcode = '23514';
  end if;

  return new;
end
$$;

revoke all on function public.sessions_terminal_immutable_guard()
  from public, anon, authenticated;

create trigger sessions_terminal_immutable
before update on public.sessions
for each row
execute function public.sessions_terminal_immutable_guard();
