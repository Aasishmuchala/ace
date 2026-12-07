-- 0005_desk_gate.sql — the gate on refused desk connects (review finding O2).
--
-- The desk locks an address out after 30 refused keys in 10 minutes, so ACE stops
-- long before: after 5 refused connects by one user inside 10 minutes, and while a
-- wait the desk asked for (429) is in force, POST /api/desk/connect answers
-- desk_busy without calling the desk. This table remembers both, per user.
--
-- Additive only. Server only, like devices, connector_tokens and the desk tables:
-- row-level security on, no policy, nothing granted to anon or authenticated, so a
-- signed-in session reads no row. The server (service_role) reads and writes it
-- with the secret key. Rows go with their user (on delete cascade).
--
-- After this file: ten tables in public, still five policies.

create table public.desk_gate (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- when the desk refused a key during connect; the server keeps only the last 10 minutes
  refused_at timestamptz[] not null default '{}' check (cardinality(refused_at) <= 50),
  -- no connect before this time (a 429 during connect)
  busy_until timestamptz
);
alter table public.desk_gate enable row level security;

-- Server only: no policy (on purpose), and no privilege for the API roles.
revoke all on table public.desk_gate from anon, authenticated;

grant select, insert, update, delete on table public.desk_gate to service_role;
