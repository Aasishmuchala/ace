# supabase

The database for ACE: hosted Supabase project `ace` (ref `hfdyiilutcwjcyrugsnq`, region `ap-south-1`, Postgres 17). The tables are the ones in `docs/CONTRACT.md` section 4.2. There is no local database and no Docker.

## Files

| File | What it does |
|---|---|
| `migrations/0001_tables.sql` | Creates the seven tables in `public` (`settings`, `people`, `items`, `messages`, `calendar_blocks`, `devices`, `connector_tokens`) with their checks, the unique slot index `items_user_day_slot_key`, the unique daily-message index `messages_user_origin_day_key`, an index on every foreign key the server filters on, and the `updated_at` trigger on `items`. Row-level security is switched on for every table as it is created. |
| `migrations/0002_rls.sql` | Takes every privilege away from `anon` and `authenticated`, grants `authenticated` select/insert/update/delete on the five user tables only, grants `service_role` (the server) the same on all seven, and creates the five own-rows policies. `devices` and `connector_tokens` have no policy (server only). |
| `migrations/0003_user_bootstrap.sql` | A `security definer` trigger on `auth.users` insert that creates the user's `settings` row (never blocks a sign-up), and an insert that adds the row for users who already exist. Safe to run again. |
| `migrations/0004_desk.sql` | The Sthyra Desk connection (Stage 6, CONTRACT 4.12). Adds `settings.desk_prompt_dismissed` (boolean, default false) and two server-only tables, `desk_connections` (one row per user: the address, the sealed key `key_cipher`, `key_prefix`, status, times and the digest) and `desk_handled` (suggestions added or skipped, primary key `(user_id, ref)`). Row-level security on, no policy, everything revoked from `anon` and `authenticated`, select/insert/update/delete granted to `service_role` only. Nine tables after it, still five policies. |

## How they are applied

In this project the files are applied by the orchestrator's Supabase connection, one at a time, in file order (`0001`, `0002`, `0003`, `0004`), each as one migration with the apply-migration tool. Nothing on this Mac connects to the database, and the secret key is never written down. After applying, run the security advisor (type `security`) on the project through the same connection; it must show no error-level finding for schema `public`. Info-level "RLS enabled, no policy" on `devices`, `connector_tokens`, `desk_connections` and `desk_handled` is expected: that is the design.

## Checks (copy-paste SQL)

1. The nine tables (seven before `0004`). Expect 9 rows: `calendar_blocks`, `connector_tokens`, `desk_connections`, `desk_handled`, `devices`, `items`, `messages`, `people`, `settings`.

```sql
select table_name
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
order by table_name;
```

2. The five policies. Expect `5`.

```sql
select count(*) from pg_policies where schemaname = 'public';
```

3. No table without row-level security. Expect 0 rows.

```sql
select relname
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity;
```

4. The unique slot index. This is one statement, so it is its own transaction: whatever happens, nothing is kept. It makes a throwaway auth user (which also proves the bootstrap trigger made a `settings` row), inserts one `do` item into slot 1 of a day, then a second into the same slot. It needs no existing user, only a role that can insert into `auth.users` (the `postgres` role the connection and the SQL editor use).
   Expected result: an error with SQLSTATE `23505`, `duplicate key value violates unique constraint "items_user_day_slot_key"`. Any other error means the check failed (the `FAILED:` messages say what went wrong).

```sql
do $$
declare
  u uuid := gen_random_uuid();
begin
  insert into auth.users (id, aud, role, email)
  values (u, 'authenticated', 'authenticated', 't14-check-' || u || '@example.invalid');

  if not exists (select 1 from public.settings where user_id = u) then
    raise exception 'FAILED: the bootstrap trigger did not create a settings row';
  end if;

  insert into public.items (user_id, kind, title, day, slot)
  values (u, 'do', 'First', date '2026-12-07', 1);

  insert into public.items (user_id, kind, title, day, slot)
  values (u, 'do', 'Second', date '2026-12-07', 1);   -- must fail with 23505

  raise exception 'FAILED: two items share (user_id, day, slot)';
end
$$;
```

5. Grants. Expect 20 rows, all for `authenticated`: `DELETE`, `INSERT`, `SELECT`, `UPDATE` on `calendar_blocks`, `items`, `messages`, `people`, `settings`. No row for `anon`, none for `devices`, `connector_tokens`, `desk_connections` or `desk_handled`.

```sql
select r.rolname, c.relname, p.priv
from pg_class c
cross join (values ('anon'), ('authenticated')) as r (rolname)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
                   ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p (priv)
where c.relnamespace = 'public'::regnamespace
  and c.relkind = 'r'
  and has_table_privilege(r.rolname, c.oid, p.priv)
order by 1, 2, 3;
```

Also useful: the policies themselves.

```sql
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies where schemaname = 'public' order by tablename;
```

## Errors the store relies on

- `23505` on `items_user_day_slot_key`: the slot is taken (try the next one).
- `23505` on `messages_user_origin_day_key`: that brief or close was already sent that day.
- `23505` on `people_user_lower_name_key`: a person with that name (ignoring case) exists.
- `23514` (check violation) or `23503` (foreign key) on `items`: an illegal item row; the same rows the memory store rejects with `ConstraintError`.
