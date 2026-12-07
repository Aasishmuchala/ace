-- 0004_desk.sql — the Sthyra Desk connection (CONTRACT 4.2 and 4.12, Stage 6).
--
-- One new settings column and two new tables. Both tables are server only, like
-- devices and connector_tokens: row-level security on, no policy, nothing granted
-- to anon or authenticated, so a signed-in session reads no row of either. The
-- server (service_role) reads and writes them with the secret key.
--
-- desk_connections.key_cipher holds the desk key sealed with AES-256-GCM
-- (v1.{iv}.{ciphertext}.{tag}, base64url parts); the sealing secret lives only in
-- the server's settings. key_prefix is the first 10 characters, the only part of
-- the key ever shown. The digest holds counts, names and dates: no money, no
-- contacts, no tax ids.
--
-- After this file: nine tables in public, still five policies.

-- settings: the Brief's "connect your desk" card was dismissed.
alter table public.settings
  add column desk_prompt_dismissed boolean not null default false;

-- desk_connections: at most one desk per user.
create table public.desk_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  address text not null check (address ~ '^https://[a-z0-9.-]+/api/v1$'),
  key_cipher text not null check (key_cipher ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  key_prefix text not null check (char_length(key_prefix) = 10),
  desk_name text check (char_length(desk_name) <= 120),
  status text not null default 'ok' check (status in ('ok', 'key_off')),
  connected_at timestamptz not null,
  last_ok_at timestamptz,
  retry_at timestamptz,
  refresh_tried_at timestamptz,
  digest jsonb,
  digest_at timestamptz
);
alter table public.desk_connections enable row level security;

-- desk_handled: suggestions he added or skipped; a handled ref never comes back.
create table public.desk_handled (
  user_id uuid not null references auth.users (id) on delete cascade,
  ref text not null check (char_length(ref) between 1 and 120),
  outcome text not null check (outcome in ('added', 'skipped')),
  item_id uuid references public.items (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (user_id, ref)
);
-- covers the item_id foreign key
create index desk_handled_item_idx on public.desk_handled (item_id);
alter table public.desk_handled enable row level security;

-- Server only: no policy on either table (on purpose), and no privilege for the API roles.
revoke all on table
  public.desk_connections,
  public.desk_handled
from anon, authenticated;

grant select, insert, update, delete on table
  public.desk_connections,
  public.desk_handled
to service_role;
