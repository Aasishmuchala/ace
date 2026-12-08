-- 0006_single_owner.sql — the app has one owner (Stage 7, Decision 26; CONTRACT 4.17).
--
-- He makes his account in the app. Once one account is confirmed, the database
-- refuses every further one, so "switch sign-ups off" is no longer a setup step.
-- No table, policy or grant changes: ten tables, five policies, as before.
--
--   owner             a row of auth.users whose email_confirmed_at is set and whose
--                     email is not a self-test address
--   self-test user    email matching ^selftest-[0-9a-f-]{36}@ace\.invalid$ (the
--                     temporary users of /api/ops/selftest); always passes, never counts
--   before insert     refused when an owner exists
--   before update     when email_confirmed_at goes from null to a value: refused when
--                     another owner exists
--
-- Two sign-ups or two confirmations at the same moment cannot both pass: both
-- triggers take the same transaction-level advisory lock before they look, so the
-- second waits for the first to commit and then sees it.
--
-- The refusal is an exception with the message `ace: this app already has its owner`.
-- The auth service then answers the sign-up (or the confirmation link) with an error,
-- and nothing is written.
--
-- Running this file again is harmless: create or replace everywhere, and the revoke
-- is the same each time. To remove it, see supabase/README.md.

-- security definer: the triggers fire inside the auth service's own statements; the
-- function reads auth.users as its owner, with an empty search path and fully
-- qualified names. No API role may call it directly.
create or replace function public.ace_single_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  selftest constant text := '^selftest-[0-9a-f-]{36}@ace\.invalid$';
begin
  -- one lock for both triggers (the key is fixed: 0x0ACE0006), held to the end of the transaction
  perform pg_catalog.pg_advisory_xact_lock(181272582);

  if coalesce(new.email, '') ~ selftest then
    return new;
  end if;

  if exists (
    select 1
    from auth.users u
    where u.email_confirmed_at is not null
      and u.id is distinct from new.id
      and coalesce(u.email, '') !~ selftest
  ) then
    raise exception 'ace: this app already has its owner';
  end if;

  return new;
end;
$$;
revoke execute on function public.ace_single_owner() from public, anon, authenticated;

-- any new account, confirmed or not, while an owner exists
create or replace trigger ace_single_owner_insert
  before insert on auth.users
  for each row execute function public.ace_single_owner();

-- the moment an account is confirmed (the mail link, or "confirm" in the dashboard)
create or replace trigger ace_single_owner_confirm
  before update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.ace_single_owner();
