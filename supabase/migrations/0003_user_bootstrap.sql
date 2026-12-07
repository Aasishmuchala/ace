-- 0003_user_bootstrap.sql — every auth user gets a settings row.
--
-- A trigger on auth.users inserts the row (with the 4.2 defaults) when a user is
-- created, and the insert at the end of this file adds it for users that already
-- exist. Both use on conflict do nothing, so running this file again is harmless.

-- security definer: the trigger fires inside the auth service's insert, whose
-- role cannot write public.settings. It runs as the owner, with an empty search
-- path and fully qualified names. No API role may call it directly.
-- It never blocks a sign-up: any failure is turned into a warning, and the
-- server reads a missing settings row as the defaults anyway.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
exception when others then
  raise warning 'ace: no settings row for user %: %', new.id, sqlerrm;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create or replace trigger on_auth_user_created_settings
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- users made before this migration (for example the one made in T13)
insert into public.settings (user_id)
select id from auth.users
on conflict (user_id) do nothing;
