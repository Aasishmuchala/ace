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

## Vercel

| | |
|---|---|
| Project | `ace` (Hobby plan, no git repository connected) |
| Scope | `sthyra1` |
| Project root | `server/` |
| Region | `bom1` (Mumbai), accepted on the free plan; API functions allow 60 s (`server/vercel.json`) |
| Production URL | `https://ace-inky-six.vercel.app` |

The production URL is the project's stable domain. The other alias, `https://ace-sthyra1.vercel.app`, and the per-deployment URLs sit behind Vercel login protection; the app and its checks use the URL above.

Production environment variable names set: `ACE_STORE`, `ACE_ASSISTANT`, `ACE_MODEL`, `SUPABASE_URL`, `APNS_BUNDLE_ID`, `CRON_SECRET`. The `CRON_SECRET` value is kept only in Vercel and in `.secrets/ops` (untracked, mode 600).

Still to add by the owner (T18, as sensitive values): `ANTHROPIC_API_KEY`, `SUPABASE_SECRET_KEY`.

Redeploy (from `server/`, after committing):

```
cd ~/Desktop/ace/server && ~/.nvm/versions/node/v22.4.0/bin/vercel deploy --prod --yes --scope sthyra1
```
