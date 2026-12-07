# Deploy

## Supabase

| | |
|---|---|
| Project | `ace` (free plan) |
| Ref | `hfdyiilutcwjcyrugsnq` |
| Region | `ap-south-1` (Mumbai) |
| Postgres | 17 |
| URL | `https://hfdyiilutcwjcyrugsnq.supabase.co` |
| Publishable key | `sb_publishable_FTFAmYv0TCCU3mD920YL7Q_7oIY9GvC` |

The URL and the publishable key are public by design: the publishable key acts as the `anon` role, and `anon` has no privilege on any table. The secret key (role `service_role`) is used only by the server as `SUPABASE_SECRET_KEY`; it is never written in this repo, in a file on this Mac, or in a message.

Server variables (CONTRACT 4.10): `SUPABASE_URL` = the URL above; `SUPABASE_SECRET_KEY` = the secret key, set as a sensitive value where the server runs.

Schema: the migrations in `supabase/migrations/` are applied in file order by the orchestrator's Supabase connection (apply-migration tool), then the security advisor is run. Details and the check queries are in `supabase/README.md`. No demo data goes into this project.

Auth: sign-up is switched off; his one user was made by hand in the dashboard (T13). Every auth user gets a `settings` row from the trigger in `0003_user_bootstrap.sql`.
