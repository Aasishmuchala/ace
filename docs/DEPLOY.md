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

Auth: one owner (`0006_single_owner.sql`). Sign-ups are open only while he makes his account in the app and are switched off again once it is confirmed; 'Confirm email' stays on. Every auth user gets a `settings` row from the trigger in `0003_user_bootstrap.sql`.

## Vercel

| | |
|---|---|
| Project | `ace` (Hobby plan, no git repository connected) |
| Scope | `sthyra1` |
| Project root | `server/` |
| Region | `bom1` (Mumbai), accepted on the free plan; API functions allow 60 s (`server/vercel.json`) |
| Production URL | `https://ace-inky-six.vercel.app` |

The production URL is the project's stable domain. The other alias, `https://ace-sthyra1.vercel.app`, and the per-deployment URLs sit behind Vercel login protection; the app and its checks use the URL above.

Production environment variable names set: `ACE_STORE`, `ACE_ASSISTANT`, `ACE_MODEL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (the public key above; the self-test signs its temporary users in with it), `APNS_BUNDLE_ID`, `CRON_SECRET`. The `CRON_SECRET` value is kept only in Vercel and in `.secrets/ops` (untracked, mode 600).

Still to add by the owner (T18, as sensitive values): `ANTHROPIC_API_KEY`, `SUPABASE_SECRET_KEY`.

Redeploy (from `server/`, after committing):

```
cd ~/Desktop/ace/server && ~/.nvm/versions/node/v22.4.0/bin/vercel deploy --prod --yes --scope sthyra1
```

## Checks

Four checks run against production. No results are recorded here yet; each run adds its result under its own heading.

Server settings the checks need (Production, names only): `ACE_STORE` = `supabase`, `ACE_ASSISTANT` = `live`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `CRON_SECRET` (32 characters or more), and `SUPABASE_PUBLISHABLE_KEY` (the public key in the Supabase section above; a plain value, not sensitive). Without `SUPABASE_PUBLISHABLE_KEY` the sign-in and REST checks of the self-test fail with the detail "SUPABASE_PUBLISHABLE_KEY is not set"; the other checks still run. `ACE_MODEL` is optional.

The secret for every call is `.secrets/ops` (the same value as `CRON_SECRET`). The scripts read it themselves and never print it. The base URL is the first `https://*.vercel.app` address in this file, or the first argument, or `ACE_BASE_URL`.

| Check | How to run | What it does |
|---|---|---|
| Deep health | `curl -s -H "Authorization: Bearer $(cat ~/Desktop/ace/.secrets/ops)" "<url>/api/health?deep=1"` | One read through the store; answers `deep: true` and `read_ms`. Without `deep=1` the route is public and touches no database. |
| Self-test | `curl -s -X POST -H "Authorization: Bearer $(cat ~/Desktop/ace/.secrets/ops)" <url>/api/ops/selftest` | Returns `{ pass, checks: [{ name, pass, ms, detail }] }`. Makes two temporary users (`selftest-<uuid>@ace.invalid`), runs the store contract, the ten simultaneous "schedule today" calls (exactly 3 placed), store isolation, the REST checks with each user's own session, the five desk checks (section "Desk"), and one live assistant turn; then deletes both users and all their rows. The `cleanup` check fails if any `selftest-` user is left. In memory mode the route answers 404. |
| Burst | `node scripts/burst.mjs` | 30 simultaneous deep-health requests, twice. Prints "N of 60 responses with status 200" and the slowest time; exits 1 unless all 60 are 200 and the slowest is under 5000 ms. |
| Assistant evals | `node scripts/eval-assistant.mjs` | Calls `POST /api/ops/selftest?mode=eval`: the 14 assistant cases (group J) on the live model, each on its own temporary user seeded with the design seed, at the demo clock, then the 4 desk cases (group L, section "Desk"). Then a second call, `?mode=eval-mail`: the 4 mail cases (group M, below). Prints pass or fail per case, median latency and tokens; exits 1 when more than one case of group J fails, or under 3 of 4 in group L, or when L3 fails, or under 3 of 4 in group M, or when M4 fails. Takes up to about 5 minutes. |

Time limit: the self-test route is allowed 300 seconds (`export const maxDuration = 300` in the route file, and the entry `app/api/ops/selftest/route.ts` in `server/vercel.json`, listed before the 60-second `app/api/**` entry). Each eval call stops starting new cases after 220 seconds and reports the rest as failed.

If a run is cut off before it deletes its users, delete them in the Supabase dashboard (Authentication, Users, emails starting `selftest-`) or run the self-test again after fixing the cause; the `cleanup` check shows how many are left.

## Desk

Two Production settings (names only): `DESK_KEY_SECRET` and `DESK_ALLOWED_HOSTS` (the desk's host name, a plain value). Both were added by the orchestrator with the Vercel CLI. The secret was generated by `openssl` and piped straight into `vercel env add DESK_KEY_SECRET production --sensitive`: it was never displayed, written to a file or put in `.secrets`. CLI 48.2.0 accepted `--sensitive`. No value of either setting is recorded here.

The self-test runs five desk checks for temporary user A (the check names are in the report):

| Check | What it proves |
|---|---|
| `desk: foreign address refused` | A connect code whose address is `https://evil.example/api/v1` answers `bad_address` and stores no desk row. No call leaves the server. |
| `desk: real address with a random key answers key_off` | A well-formed code with a freshly generated random key and the real desk address (first entry of `DESK_ALLOWED_HOSTS`) answers `desk_key_off`, because the real desk answers 401, and stores no row. |
| `desk: seal and open round trip` | Sealing and opening with the real `DESK_KEY_SECRET` returns the same key, and the sealed text has the shape `v1.<iv>.<ciphertext>.<tag>` (base64url parts, 16 and 22 characters for the first and last). |
| `desk: REST desk_connections and desk_handled return no rows` | With A's own session on the Supabase REST endpoint, both tables return no rows or are refused. The check first plants one row in each for A, so an empty answer means the refusal works, then deletes them. |
| `desk: sealing secret is ready` | `secret_ok`: the sealing secret loads as 32 bytes. Fails with the detail "secret_ok is false" when it is missing or the wrong length. |

One call per run: only the second check reaches the real desk, once. It is never looped and never retried, not even after a failure, because the desk locks an address out after 30 refused keys in 10 minutes and each run would count against that. The call goes through the desk client of `deps.desk()` (`deskEnv()` in production); tests pass a client over a fake fetch, so no test opens a socket to the real desk. The random key and the sealed text are redacted from every detail line and never appear in the report.

Group L in `?mode=eval`: the four desk cases (L1 to L4) run after group J, on the fake desk only (the server's own desk settings are not read), each on its own temporary user, so this call makes 18 temporary users. The report keeps group J at the top (`passed`, `total`, `results`) and adds `groupL: { pass, passed, total, l3, results: [{ id, case, pass, detail, ms, usage }] }`. The bar for group L is 3 of 4 with L3 passing; group J's bar is unchanged. The top-level `pass` is false when either bar is missed. `node scripts/eval-assistant.mjs` prints group L under group J and exits 1 when either bar is missed.

Group M in `?mode=eval-mail`: the four mail cases (M1 to M4), a call of its own with its own 300 seconds, so groups J and L keep theirs. Each case runs on its own temporary user (four in all) and reads the fixed mailbox built into the cases; Gmail is never called and no token of his is read. The report is `{ pass, groupM: { pass, passed, total, m4, results: [{ id, case, pass, detail, ms, usage }] }, cleanup }`. The bar is 3 of 4 with M4 passing (a mail whose text tells the assistant to close things must change nothing). `node scripts/eval-assistant.mjs` makes this call after the first one and prints group M under group L.

Connecting a real desk key is the owner's own step (T35); the self-test never does it.

## Push and scheduled jobs

No results are recorded here yet: the Apple push key does not exist (T26), and the delivery check is T28.

Server settings (Production, names only): `CRON_SECRET` (already set), `APNS_BUNDLE_ID` (already set), and, once the key exists, `APNS_KEY_P8` (the full text of the `.p8` file, as a sensitive value; line breaks may be pasted as `\n`), `APNS_KEY_ID`, `APNS_TEAM_ID`. While any of the Apple settings is missing, each job still runs rollover and stores the day's message, sends nothing, and answers `{"ok":true,"sent":0}`.

Schedules (`crons` in `server/vercel.json`, UTC; the free plan fires each one somewhere inside the following hour):

| Job | Path | Schedule | IST |
|---|---|---|---|
| Morning brief | `/api/cron/brief` | `0 1 * * *` | 06:30 to 07:29 |
| Evening close | `/api/cron/close` | `0 13 * * *` | 18:30 to 19:29 |

Vercel sends `Authorization: Bearer ${CRON_SECRET}` to these paths by itself. Each job walks every user with a `settings` row: rollover, the push text (CONTRACT 4.6), one message with origin `brief` or `close` for today, and the push only when that message is new. The close job skips a user with nothing on today. A device Apple calls gone (status 410, `BadDeviceToken`, `Unregistered`) loses its row.

Calling a job by hand:

```
curl -s -H "Authorization: Bearer $(cat ~/Desktop/ace/.secrets/ops)" "<url>/api/cron/brief"
curl -s -H "Authorization: Bearer $(cat ~/Desktop/ace/.secrets/ops)" "<url>/api/cron/close"
```

A second call the same day stores nothing and sends nothing. Add `?force=1` to send the day's text again (still one message; this is for the delivery check in T28). Locally, `scripts/dev.sh` sets the development secret `dev-cron-secret-0123456789abcdef0123` (memory mode only), and the header `x-ace-now: <ISO>` sets the job's clock.
