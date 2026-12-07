-- 0002_rls.sql — who may touch which table (CONTRACT 4.2, row-level security).
--
-- Row-level security is already enabled on all seven tables (0001_tables.sql).
-- Supabase's default privileges give anon and authenticated every privilege on
-- new tables in public, so this file first takes all of that away, explicitly,
-- and then grants back only what 4.2 allows. The result does not depend on the
-- project's defaults.
--
--   anon            nothing, on any table
--   authenticated   select, insert, update, delete on settings, people, items,
--                   messages, calendar_blocks; only rows where user_id is their
--                   own id (one policy per table below); nothing on devices and
--                   connector_tokens (no grant, no policy)
--   service_role    the server (secret key); bypasses row-level security

revoke all on table
  public.settings,
  public.people,
  public.items,
  public.messages,
  public.calendar_blocks,
  public.devices,
  public.connector_tokens
from anon, authenticated;

grant select, insert, update, delete on table
  public.settings,
  public.people,
  public.items,
  public.messages,
  public.calendar_blocks
to authenticated;

grant select, insert, update, delete on table
  public.settings,
  public.people,
  public.items,
  public.messages,
  public.calendar_blocks,
  public.devices,
  public.connector_tokens
to service_role;

-- The five policies: a signed-in user reads and writes only their own rows.
-- (select auth.uid()) is evaluated once per statement, not once per row.

create policy settings_own_rows on public.settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy people_own_rows on public.people
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy items_own_rows on public.items
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy messages_own_rows on public.messages
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy calendar_blocks_own_rows on public.calendar_blocks
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- devices and connector_tokens: no policy on purpose (server only).
