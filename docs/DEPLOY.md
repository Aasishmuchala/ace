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

Server variables (CONTRACT 4.10, 4.13): `SUPABASE_URL` = the URL above; `SUPABASE_PUBLISHABLE_KEY` = the publishable key above (the server reads it in session access); `SUPABASE_SECRET_KEY` = the secret key, set as a sensitive value where the server runs, and optional since Stage 7 (section "ChatGPT plan and session access").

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

Still to add (section "ChatGPT plan and session access"): `ACE_TURN_SECRET` (T54, by the orchestrator, piped straight into Vercel). Optional, by the owner and only when he wants those parts (T18, as sensitive values): `SUPABASE_SECRET_KEY` (the Claude connector, notifications, the desk, the self-test), `ANTHROPIC_API_KEY` (the Claude path of the assistant).

Redeploy (from `server/`, after committing):

```
cd ~/Desktop/ace/server && ~/.nvm/versions/node/v22.4.0/bin/vercel deploy --prod --yes --scope sthyra1
```

## ChatGPT plan and session access (Stage 7)

Since Stage 7 the core app needs no secret key on the server. The assistant runs on his ChatGPT plan through the phone (the relay, CONTRACT 4.14): the server builds every model request and runs every tool, the phone forwards the request to OpenAI with its own token, and the server never receives, stores or logs an OpenAI token and never calls OpenAI.

Settings (CONTRACT 4.13; Production, names only):

| Setting | Needed for | Value |
|---|---|---|
| `ACE_TURN_SECRET` | the relay (`/api/assistant/turn`, `/api/assistant/turn/continue`) and the mail send ticket | 32 random bytes as base64. Made by `openssl rand -base64 32` and piped straight into `vercel env add ACE_TURN_SECRET production --sensitive --scope sthyra1`; never displayed, written to a file or put in `.secrets`. Without it (or shorter than 32 bytes) the relay answers 503 `not_ready` "The assistant is not set up yet." and health shows `mail: "off"`. Memory mode uses a built-in dev secret. |
| `ACE_OPENAI_MODEL` | optional | The model the relay asks for when the phone names none; default `gpt-6.2-sol`. The phone's model picker overrides it per request. |
| `SUPABASE_PUBLISHABLE_KEY` | session access, sign-in checks | The public key of the Supabase section (already set). |
| `SUPABASE_SECRET_KEY` | optional | Switches the server to service access (below). |
| `ANTHROPIC_API_KEY` | optional | The Claude path ("Server" in the app's ChatGPT section). Without it and with `ACE_ASSISTANT=live`, health shows `assistant: "none"` and `POST /api/assistant` stores his message with the fixed reply "The assistant is not connected. Connect ChatGPT in Settings." and makes no model call. |

Access, shown by `GET /api/health` as `access`:

- `service`: `SUPABASE_SECRET_KEY` is set. Exactly the path before Stage 7: one server client, an explicit `user_id` on every query.
- `session`: no secret key. Each request reaches the database as him, with his own access token and the publishable key, on a client made for that request only; row-level security is the lock, and every query still carries his `user_id`.
- `memory`: `ACE_STORE=memory` (local only).

What works in session access (no secret key): sign-in, Brief, Today, People, Thread, every button and op, the calendar sync, the assistant on his ChatGPT plan through the relay, device cards (Reminders, Calendar, Mail, Messages, calls, Maps, Shortcuts, all done on the phone), Siri, the widget and Share to ACE.

What answers 503 `not_ready` "This part is not set up yet." until the secret key is added: the Claude connector (`/api/connector/*`, `/api/mcp`), notifications (`/api/devices`) and the two daily jobs (`/api/cron/*`), the self-test (`/api/ops/selftest`) and deep health (`/api/health?deep=1`). The desk routes answer their own 503 `desk_not_ready`, the assistant's desk tools answer "not connected", and Brief shows no desk card. The checks below (self-test, deep health, burst, evals) therefore need the secret key.

One owner: `0006_single_owner.sql` (`supabase/README.md`) makes the database refuse every account after the first confirmed one. He makes his account in the app (`docs/SETUP.md`, steps 2 and 3), then switches "Allow new users to sign up" off; "Confirm email" stays on.

Order of the release (T54), from a clean tree (`git status --porcelain server` prints nothing):

1. The orchestrator applies `0006_single_owner.sql` through its own database connection and runs the check queries in `supabase/README.md`.
2. `openssl rand -base64 32 | vercel env add ACE_TURN_SECRET production --sensitive --scope sthyra1`. If the pipe is refused, stop.
3. `vercel env ls production --scope sthyra1` lists `ACE_TURN_SECRET`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `ACE_STORE`, `CRON_SECRET`. Neither `SUPABASE_SECRET_KEY` nor `ANTHROPIC_API_KEY` is required.
4. From `server/`: `vercel deploy --prod --scope sthyra1`.
5. With `B=https://ace-inky-six.vercel.app`, never signing in and never sending a real token: `curl -s $B/api/health` holds `"store":"supabase"`, `"access":"session"`, `"assistant":"none"`; `$B/api/state` answers 401; `POST $B/api/assistant/turn` with no session answers 401; `POST $B/api/dev/reset` answers 404; `$B/api/cron/brief` with the ops secret answers 503; `POST $B/api/assistant/turn/continue` with the bearer `dev` answers 401. The dated result lines go under this list.
6. Then the owner follows `docs/SETUP.md` (T55). The orchestrator counts the rows of `auth.users` before his step 2 (no account) and after it (exactly one confirmed), counts only, never an address.

Results (T54, run by the orchestrator):

- 2026-12-09 10:17 IST: `0006_single_owner` applied through the orchestrator's Supabase connection (six migrations listed). The two triggers `ace_single_owner_confirm` and `ace_single_owner_insert` are enabled; `has_function_privilege` for `anon`, `authenticated` and `public` is f, f, f; owners 0, users 0, tables 10, policies 5, tables without row-level security 0. The security advisors show only the known note about the five server-only tables that have no policy. In one transaction that was rolled back: two sign-ups pass, the first confirmation passes, a second confirmation and a third sign-up are refused with `ace: this app already has its owner`, a self-test address passes; afterwards users 0.
- 2026-12-09 10:18 IST: `ACE_TURN_SECRET` added to Production as a sensitive value, generated and piped straight in; never displayed or written to a file.
- 2026-12-09 12:02 IST: published from `main` at `622286c` (`vercel deploy --prod --scope sthyra1` in `server/`, exit 0). `vercel env ls production --scope sthyra1` lists `ACE_ASSISTANT`, `ACE_MODEL`, `ACE_STORE`, `ACE_TURN_SECRET`, `APNS_BUNDLE_ID`, `CRON_SECRET`, `DESK_ALLOWED_HOSTS`, `DESK_KEY_SECRET`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`.
- 2026-12-09 12:03 IST, with no sign-in and no real token: `/api/health` answers `{"ok":true,"store":"supabase","assistant":"none","access":"session","mail":"ready","version":"0.1.0"}`; `GET /api/state` 401; `POST /api/assistant/turn` with no session 401; `POST /api/dev/reset` 404; `GET /api/cron/brief` with the ops secret 503; `POST /api/assistant/turn/continue` with the bearer `dev` 401.

## Gmail and shared chats (Stage 8)

No Google secret exists on the server, and none is ever added. His Google client is an iOS client, which has no
client secret; the sign-in and its refresh token stay on the phone (Keychain). The phone lends the server a one-hour
access token in the header `x-ace-mail` on six routes only (CONTRACT 4.18); the server uses it for that request's
Gmail calls and never logs, stores, returns or signs it. The server calls only the six Gmail calls of CONTRACT 4.19,
always at `https://gmail.googleapis.com` with the Supabase store. No new table, no migration.

Settings (Production, names only):

| Setting | Needed for | Value |
|---|---|---|
| `ACE_MAIL_SEND` | optional | Unset (or anything but `off`): the reply sheet has Send. `off`: Send is removed and replies are only saved as Gmail drafts; `POST /api/mail/send` answers 409 `mail_send_off` before any Gmail call. The fallback if Send misbehaves on the real Gmail: one setting, no new build. |
| `ACE_TURN_SECRET` | the send ticket (already needed by the relay, section above) | Draft and send answer 503 `not_ready` without it. |
| `ACE_GMAIL_BASE` | never in production | Local only: the Google stand-in's address, honoured only with the memory store and only as `http://127.0.0.1:<port>`. `vercel env ls production --scope sthyra1` must not list it. |

`GET /api/health` shows `mail`:

- `ready`: reading, drafts and Send work.
- `drafts`: `ACE_MAIL_SEND=off`; reading and drafts work, Send is gone.
- `off`: a Supabase server with no usable `ACE_TURN_SECRET`; reading works, draft and send answer 503 `not_ready`.

The mail routes `POST /api/mail/thread`, `/api/mail/draft` and `/api/mail/send` take his app session only (a connector
key or no session gets 401); with a session but no `x-ace-mail` header they answer 409 `mail_not_connected`. Shared
text (a WhatsApp chat he lets ACE read) arrives as `shared` on `POST /api/assistant` and `/api/assistant/turn`
(CONTRACT 4.24): masked, read in that turn only, never stored; the stored message keeps only
`[Shared: {title}, {n} lines]`. Group M of the evals (section "Checks") is the live check of the mail tools.

The release and its checks are T73 (STAGE8): `curl -s $B/api/health` holds `"mail":"ready"` (or `"drafts"`), and the
three mail routes with no session answer 401. Its dated result lines go under this paragraph.

The address in the app's build (`ACE_BASE_URL`) must answer itself: `curl -s -o /dev/null -w '%{http_code}\n' <address>/api/health` prints `200`. The app does not follow redirects (CONTRACT 4.26), so an address that answers 301, 307 or 308 (a bare domain that forwards to `www`, `http` in place of `https`) fails on every call.

Results (T73, run by the orchestrator, the same deploy as T54's above):

- 2026-12-09 12:02 IST: `ACE_GMAIL_BASE` is not listed in Production; `ACE_MAIL_SEND` is unset (Send is on).
- 2026-12-09 12:03 IST: `/api/health` holds `"mail":"ready"` and answers 200 with no redirect; `POST /api/mail/thread`, `/api/mail/draft` and `/api/mail/send` with no session answer 401, 401, 401; `POST /api/mail/send` with the bearer `dev` and a made-up `x-ace-mail` answers 401.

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
