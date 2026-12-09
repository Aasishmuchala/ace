# Review of the risky paths (T29, static part)

Branch `t29-review`, cut from `main` at `f22bf7c`, reviewed on 2026-12-07 (`main` has since gained `b7e27b9`, which
changes `.router/PLAN.md` only). This is a read-through of the code as it
stands, with local tests only. No call was made to the production server, Supabase, Anthropic, Apple or the real desk,
and no secret was read. What needs those is listed under "Needs production or the phone".

Paths are relative to the repository root. Line numbers are those of this branch after the fixes below.

## Defects found and fixed

| # | Severity | Where | What went wrong | Fix |
|---|---|---|---|---|
| 1 | Medium | `server/lib/assistant/live.ts` (turn loop) | A turn had no time limit. One model call could take about a minute (30-second timeout, then the SDK's one retry) and a turn up to five calls, while the route is stopped at 60 seconds (`server/vercel.json`) and the app stops waiting at 30 (`ios/ACEKit/Sources/ACEKit/LiveAPI.swift:106`). When the model API was slow the function was killed: his message was stored with no answer, no failure reply, no `usage`, and the self-test or eval could be killed before its cleanup. | `4c3022b`: one clock per turn (`TURN_BUDGET_MS = 25_000`, `live.ts:49`). When it runs out the pending call is dropped through an abort signal (so the SDK does not retry), no further tool or model call starts, and the failure reply is stored with `usage.error = "TurnTimeout"`. Test: `server/test/assistant/budget.test.ts` (5 tests; all 5 failed before the fix). |
| 2 | Low | `server/lib/desk/service.ts:110` | A 404 on `/overview`, `/deliverables`, `/clients` or `/projects` was handled as `not_found`: it set `last_ok_at`, set no wait, and made `POST /api/desk/refresh` answer `not_found`. A desk that has moved or been taken down (every path answers 404) was asked again on every state read, and the card said it had just answered. 4.12 keeps `not_found` for `desk_project`. | `eccb659`: `not_found` only on `/projects/{code}`; a 404 on any other path is `desk_unreachable` with the one-minute wait. Test: `server/test/desk/outcomes.test.ts` (2 of 3 failed before). |
| 3 | Low | `server/lib/desk/service.ts:121-133` | The desk's answers are read with plain text for dates (`server/lib/desk/shape.ts`), while the stored digest needs days (`server/lib/contract/desk.ts:11-55`). A date in another form was stored anyway. The Supabase store reads such a digest as none (`server/lib/store/supabase.ts:161-164`), so the card never filled and every state read asked the desk twice more, with no wait. | `a78a05c`: the digest is built and checked inside the desk call; answers that do not make a digest count as the desk not answering (nothing stored, one-minute wait). Test: `server/test/desk/digest-check.test.ts` (1 of 2 failed before). |
| 4 | Low | `server/lib/store/memory.ts:233-237` | The memory store kept one device row per user, so the same token could sit under two users; the Supabase store moves it (`supabase.ts:370-376`, unique `apns_token`). Local runs and tests could not see the real rule. Not reachable in production. | `5341848`. Test: `server/test/store/devices.test.ts` (1 of 2 failed before). |
| 5 | Low | `server/app/api/health/route.ts:16-18` | Deep health answered `read_ms`; 4.4 (`docs/CONTRACT.md:89`) and `HealthResponse` (`server/lib/contract/endpoints.ts:14`) say `db_ms`. | `083a88a`: answers both, same number (`read_ms` stays because `docs/DEPLOY.md:54` names it). Test: `server/test/ops/health-deep.test.ts` (1 of 2 failed before). |

Also added, as evidence rather than a fix: `server/test/http/who-may-call.test.ts` (`de42bfa`, 25 tests). It finds every
route file on disk and checks, in production mode and with `fetch` replaced so nothing can leave the machine, which kind
of credential opens which route. It backs statements 3, 6 and 11.

## The eleven statements

### 1. No secret is in the repo or can end up in the app binary: **holds**

- Every commit on every ref (62) was searched for key-shaped text, listing file names only:
  `git grep -l -I -E -e '<pattern>' $(git rev-list --all)` with the patterns `sk-ant-…`, `sb_secret_…`,
  `ace_` plus 43 characters, a private key header, a JWT, `desk_` plus 38 characters, and 64 hex characters.
  No hit for an Anthropic key, a Supabase secret key, a connector key or a 64-hex value. The other hits are test or
  public values: a made-up desk key in `docs/CONTRACT.md`, `.router/PLAN.md` and the desk tests (one value everywhere);
  a made-up session token in `server/test/mcp/connector.test.ts:121`; a dummy key block in
  `server/test/push/apns.test.ts`; and the Supabase publishable key in `docs/DEPLOY.md` and
  `ios/Config/Shared.xcconfig:9`, which is public by design.
- No file in history is named like a secret store:
  `git log --all --name-only --pretty=format: | sort -u | grep -i -E '\.env|\.pem|\.p8|\.p12|secret|credential|Local\.xcconfig|\.vercel'`
  prints only `server/.vercelignore`. `.gitignore` covers `.env*`, `.vercel`, `.secrets` and `ios/Config/Local.xcconfig`.
- The only dev values in the repo are the dev token and dev cron secret of `scripts/dev.sh:7-8`, used in memory mode only.
- App binary: a Release build for the simulator (`xcodebuild … -configuration Release … build`, `** BUILD SUCCEEDED **`)
  was searched with `strings -a ACE.app/ACE`. Counts: `sk-ant-` 0, `service_role` 0, connector key shape 0, desk key
  shape 0, `PRIVATE KEY` 0, `CRON_SECRET` 0, `ANTHROPIC` 0, `DESK_KEY_SECRET` 0. `sb_secret_` appears twice as the bare
  10-character prefix with nothing after it; it comes from the Supabase library's own key-format check
  (`supabase-swift/Sources/Helpers/APIKeyFormat.swift`), not from a key. The app carries the server address, the
  Supabase address and the publishable key (`ios/ACE/Info.plist`), and the dev token text `dev`.
- Note for the earlier check of T20 (`strings … | grep -E "sb_secret_|sk-ant-|service_role" | wc -l` prints 0): on a
  fresh package resolve it now prints 2 for the reason above. Use a key-shaped pattern (`sb_secret_[A-Za-z0-9_-]{12,}`).

### 2. Every store query is scoped by user, and RLS denies the public and signed-in roles what only the server should do: **holds, with a note**

- Supabase store: all 34 `db().from(` statements in `server/lib/store/supabase.ts` were read. 32 filter or write
  `user_id`, and each method starts with `uid(userId, …)`, which refuses an empty id. The two without a user filter are
  meant to be: `listUserIds` (`:218`, the scheduled jobs walk every user) and `findConnectorTokenByHash` (`:407`, looks a
  key up by its SHA-256 and returns that row's own user).
- Memory store: every method goes through `this.u(userId)` (`server/lib/store/memory.ts:77`), one map per user.
- RLS: enabled at creation on all nine tables (seven in `supabase/migrations/0001_tables.sql`, two at
  `0004_desk.sql:35,48`). `0002_rls.sql:16-24` and `0004_desk.sql:51` revoke everything from `anon` and `authenticated`.
  `authenticated` is then granted the five app tables (`0002_rls.sql:26-32`) under five own-row policies
  (`using (user_id = auth.uid()) with check (user_id = auth.uid())`). `devices`, `connector_tokens`, `desk_connections`
  and `desk_handled` have no grant and no policy. Execute on the two functions is revoked from the public roles (`0001_tables.sql:139`, `0003_user_bootstrap.sql:28`).
- Note: by 4.2 a signed-in session may read, insert, update and delete its own rows in the five app tables directly
  through Supabase REST, past the server's rules (a hard delete, any status, any slot). The app never does this. See
  open finding O3.

### 3. The connector cannot be reached with an app session, and the app endpoints cannot be reached with a connector key or the cron secret: **holds**

- `server/lib/auth/session.ts:14` refuses, before any network call, a token that is empty, over 4,096 characters, starts
  with `ace_`, equals the dev token, or has not exactly three dot-separated parts. The cron secret has no such shape.
- `server/lib/auth/connector.ts:66-82`: the connector accepts only `^ace_[A-Za-z0-9_-]{43}$` (`:9`) whose SHA-256 is a
  stored, unrevoked row; the dev token only in memory mode (`:71`).
- `/api/devices` and `/api/desk/*` use `requireUser`; the connector key routes use `requireAppSession`
  (`connector.ts:51-55`).
- Test `server/test/http/who-may-call.test.ts`: all 14 app route handlers found on disk answer 401 to no header, a
  connector key, the cron secret and the dev token, with no call out; `GET` and `POST /api/mcp` answer 401 to an app
  session token, the cron secret and the dev token. Result: 25 passed.
- Earlier tests say the same per route: `server/test/mcp/connector.test.ts:120,191`, `server/test/push/routes.test.ts:258`.

### 4. No code path sends a WhatsApp message, deletes a row of his without his action, or pays; the assistant's tools cannot send, delete or pay: **holds, with a note**

- Outbound calls in the server, all of them: the Supabase client (`store/supabase.ts:44`, `ops/deps.ts:88`), the
  Anthropic client (`assistant/live.ts:259`), the desk client (`desk/client.ts:77`), Apple push (`push/apns.ts:90`) and
  the self-test's own REST probes (`ops/deps.ts:56,79`). Found with
  `grep -rn "fetch(\|http2\.connect\|https\.request\|new Anthropic\|createClient(" server/lib server/app`. None goes to WhatsApp.
- WhatsApp is only a `https://wa.me/…` link built by the server. The app opens it on his tap and nothing else:
  `ios/ACEKit/Sources/ACEKit/ActionRunner.swift:43` allows only scheme `https`, host exactly `wa.me`, no user, no port.
- Payment: `grep -rli "stripe\|razorpay\|paytm\|payment\|checkout" server/lib server/app` prints nothing.
- Hard deletes in the store, all of them: calendar blocks of one day when the phone uploads that day again
  (`supabase.ts:356`); a device row on sign-out or when Apple says the token is gone (`:379`, `push/jobs.ts:63`); the
  desk connection on Disconnect (`:478`). Items, people and messages are never deleted: drop and done are a status.
  `server/lib/ops/deps.ts:29-34` deletes rows of the self-test's temporary users only, by their ids.
- The ten tools (`server/lib/assistant/tools.ts`, handlers at `live.ts:190-208`): seven change items or a phone number
  through the same domain operations as the app, `find_items` and the two desk tools read. None sends, deletes or pays.
  The model cannot choose a link: a `chase` button becomes a `wa.me` link built by the server.
- Note: "without his action" includes the two scheduled jobs and the day rollover, which change items by the rules of
  the contract (move, slip, needs-choice), and never delete.

### 5. The assistant never replays thinking blocks across turns, and the system prompt and tool list are byte-identical between requests: **holds**

- `server/lib/assistant/prompt.ts:147-157` rebuilds history from stored messages as plain text; stored blocks hold no
  thinking and no tool call. The assistant's own content goes back unchanged only inside one turn (`live.ts:344`).
- `SYSTEM_PROMPT` (`prompt.ts:10`) is one constant with no date, name or id in it; `TOOLS` is a constant; the request
  is built by `requestFor` (`live.ts:263-272`), where only `messages` varies. The day's state goes in the last user
  message, after the cached part.
- Test `server/test/assistant/live.test.ts:250` compares `system`, `tools` and `output_config` of two turns as strings
  and checks the second turn's messages hold no `thinking` and no `tool_use`.
- Whether the cache is really hit is a production question (see P4).

### 6. `x-ace-now`, `/api/dev/reset` and `/api/dev/desk` are dead in production: **holds, with a note**

- "Production" is decided by one thing: `process.env.ACE_STORE === 'supabase'` (`server/lib/http.ts:18`). Nothing else
  (not `NODE_ENV`, not `VERCEL_ENV`) is read.
- `nowFor` reads `x-ace-now` only in memory mode (`http.ts:42-52`). Both dev routes ask for the memory store first and
  answer 404 without one, before looking at the bearer.
- Test `who-may-call.test.ts`, "dev routes and the dev clock": 404 for every kind of bearer; `x-ace-now` not read, even
  when it is not a time.
- Can a mis-set variable re-open them? One mistake cannot. Any other value of `ACE_STORE` (unset, `Supabase`, a
  trailing space) gives memory mode, but there the dev routes and every app route need `ACE_DEV_TOKEN`, which
  production does not set (`docs/DEPLOY.md`), so they answer 401 (tested). The server then holds an empty in-memory
  store and never opens the real database, so it is visibly broken rather than open. Two mistakes together
  (`ACE_STORE` wrong and `ACE_DEV_TOKEN` set) would open the dev routes and the seed data to whoever knows that token,
  and with `ACE_ASSISTANT=live` would let them spend model credit. See O11.

### 7. The self-test and the eval runner clean up after themselves, also when they fail half-way: **holds for a failure inside a run; false, open, for a run the platform stops**

- Self-test: users and rows are deleted in a `finally` (`server/lib/ops/selftest.ts:453-474`), then the leftover count
  must be 0. Tests: `server/test/ops/ops.test.ts:199` (a failing check), `:214` (a throw outside the checks), `:581`
  (the desk section throws), `:228` (a leftover fails the run).
- Eval: every created id goes into `made` before anything else is done with it, pending creations are awaited, then all
  are deleted (`server/lib/ops/eval.ts:53-118`). Tests: `ops.test.ts:273`, `:295` (budget used up, users still deleted).
- Temporary desk keys are sealed for the temporary user and removed with the row (`selftest.ts:398-423`).
- What does not hold: when the function is stopped by the platform at 300 seconds, no `finally` runs, and nothing later
  removes the leftovers; `leftoverCount` only counts, so every later run fails its `cleanup` check until someone deletes
  the `selftest-…@ace.invalid` users by hand. Before fix 1 one slow model call was enough to cause this. After it each
  turn ends inside 25 seconds, but the eval can still pass 300 seconds in the worst case (15 turns in sequence, a case
  may start at 269 seconds, then 15 users are deleted one after another). A user whose creation succeeded but whose
  answer was lost is also never recorded. See O5.

### 8. The desk key and the desk data: **holds, with notes**

- Sealed at rest: AES-256-GCM with the user id as additional data (`server/lib/desk/crypto.ts:20-21`); only the sealed
  form is stored (`service.ts:154-156`). Test `server/test/desk/service.test.ts:149`.
- In no response, log, message, digest, error or model request: `getDesk` never selects `key_cipher`
  (`supabase.ts:158`); `getDeskSecret` (`:442`) is the only read and `call` (`service.ts:84`) its only caller; the key
  lives in a local value for one request. `DeskError` messages are fixed sentences. The server has two log lines in
  all (`grep -rn "console\." server/lib server/app`): `assistant/live.ts:385` (error class and status) and
  `push/apns.ts:207` (status and reason). The digest and the model projections name their fields
  (`desk/digest.ts`, `desk/model.ts`). Tests: `service.test.ts:460` (no body holds the key), `:420`.
- `GET` only, allow-listed address, no redirect: `server/lib/desk/client.ts:71-82` re-checks the address before every
  call, sends `method: 'GET'` with `redirect: 'manual'`, a timeout and a 4 MB cap. Tests
  `server/test/desk/client.test.ts:40,77,120,152`.
- A refused key is not tried again: `service.ts:79` stops before any call once `status` is `key_off`; a 401 sets it
  (`:100-103`). Test `service.test.ts:202`. Note: this is per stored connection. A key refused at connect stores
  nothing, so scanning the same dead code again makes one more call each time (O2).
- The connector returns no desk data: `server/lib/mcp/items.ts:92` reads state with `forApp: false`, which builds no
  desk card and makes no desk call (`server/lib/domain/state.ts:69`); no connector tool reaches a desk operation.
  Tests `server/test/desk/quiet-callers.test.ts:35,42`.
- A desk fact becomes an item only through `desk_accept`: true for the app, the connector and the scheduled jobs
  (`service.test.ts:336`: connect and refresh create no item). The assistant is the exception the contract allows: after
  a desk read it may call `add_item` when his message asks for it, and only the prompt says "unless his message asks"
  (`server/lib/assistant/prompt.ts:44`). Nothing in code stops a write tool after desk data in the same turn (O4).
- Tax ids, emails, phone numbers and addresses never reach the model: the projections copy named fields only; test
  `service.test.ts:376` checks a tax id, an email, a phone number and an address are absent. The one phone number read
  from the desk goes to `desk_accept` and is saved on the person, never returned to the model (`live.ts:115-118`).
  Note: free text typed on the desk (task titles, names, the "waiting" line) passes through, clipped to 120 characters;
  an email or number typed into such a field would reach the model (O6).

### 9. The phone stores nothing from the scanned code and sends it only to the ACE server: **holds for a normal launch, with a note**

- `ios/ACE/Desk/DeskConnectSheet.swift`: the scanned text is a local value passed once to `model.api.deskConnect`
  (`:244`); the paste field is emptied before the attempt (`:228`) and when the sheet closes (`:89`); a refused scan is
  remembered for two seconds as a hash value only (`:207`).
- Nothing in the app writes to disk: `grep -rn "UserDefaults\|FileManager\|write(to" ios/ACE ios/ACEKit/Sources` prints
  nothing. The only Keychain use is the Supabase session (`ios/ACE/Auth/SupabaseSessionStore.swift`). The only log lines
  are in the voice engine, in debug builds, without content (`ios/ACE/Voice/OnDeviceVoiceEngine.swift:165-169,241-243`).
- Where it is sent: `LiveAPI` posts to the base address from `Info.plist` (`ios/ACE/App/LaunchOptions.swift:51`), which
  in a Release build is the production server (`ios/Config/Release.xcconfig:3`), with local networking off (`:4`).
- Note: launch arguments are read in every build (`LaunchOptions.swift:23`, not inside `#if DEBUG`). `-ACEBaseURL`
  points the app, his session token and a scanned code at another server. An iPhone app gets launch arguments only from
  Xcode or a paired Mac, so this needs his unlocked, trusted phone. See O7.

### 10. Push: **holds, with a note**

- No key, provider token or device token in a log line: the one line is `push/apns.ts:207` (status and Apple's reason
  word). Test `server/test/push/apns.test.ts:80`.
- No response carries them: `POST` and `DELETE /api/devices` answer `{ok:true}`; the cron routes answer `{ok, sent}`;
  no route returns device rows (`listDevices` is called by the push jobs only).
- A token cannot be read by another user: there is no read route, the table has no grant and no policy for the public
  roles (statement 2), and delete is scoped by user (`supabase.ts:379`).
- Registered to another user: a signed-in user who registers a token gets that token (`supabase.ts:370-376`, upsert on
  the unique `apns_token`). That is the rule for a phone that changes hands. It does not let anyone read another
  user's notifications: the registrant's own text would go to that phone, and they would need the 64-character token
  from the device first. The memory store now follows the same rule (fix 4).
- Not built yet: the app side (T28). Two things to carry into it are under O9.

### 11. Cron routes: the secret is compared safely and cannot be guessed through timing or bypassed with `?force=1` alone: **holds**

- `server/lib/ops/auth.ts:10-16`: both sides are hashed with SHA-256 and compared with `timingSafeEqual`, so length and
  content leak nothing; a secret under 32 characters, or unset, refuses everything.
- `server/lib/push/cron.ts:10` checks the secret before `force` is read at `:12`.
- Tests: `server/test/ops/ops.test.ts:31-56` (missing, wrong, unset and short secret); `who-may-call.test.ts` "ops
  routes" (`?force=1` with no header, a connector key, a session token, the dev token, the secret one character short
  and one long: all 401).

## Other things looked for

- Loops and fan-out against paid APIs. Assistant: at most 5 model calls of 4,000 output tokens, 12 history messages,
  one SDK retry, and now 25 seconds per turn. Desk: at most 4 tool calls a turn, one refresh in 30 seconds, a state read
  refreshes at most every 10 minutes, and the two holes in the wait rules are fixes 2 and 3. Scheduled jobs: one pass,
  one send per device, no retry. What has no limit: turns per user per day (O1) and connect attempts (O2).
- The once-a-day guard. The stored message is the guard: a unique index on (user, origin, day)
  (`supabase/migrations/0001_tables.sql:90`), and `runJob` sends only when its insert was the first
  (`server/lib/push/jobs.ts:50-57`). Two runs at once cannot both send. The message is stored before the send, so a
  failed send is not repeated that day (at most once, by design).
- Time zone. The day is computed with a fixed +05:30 offset (`server/lib/rules/time.ts`), the crons run at 01:00 and
  13:00 UTC (06:30 and 18:30 IST, `server/vercel.json`), and no code uses the server's local time. One display point:
  the connector key list shows "last used" in the phone's time zone.
- Error messages that echo input. `Unknown operation "<op>"` and `There is no tool named "<name>"` return the caller's
  own text to the same caller as JSON. Internal store errors are returned as text (O8).
- Notes from the build log:
  - A turn can end with two source blocks: by 4.8 ("after any Your messages block"); the app draws two consecutive
    source lines as one group (`ios/ACE/Screens/Thread/MessageViews.swift:204`). Not a defect.
  - The eval's fake desk: built in one function (`server/lib/assistant/evals.ts:372-375`), reachable only through
    `POST /api/ops/selftest?mode=eval`, which needs the ops secret and Supabase mode
    (`server/app/api/ops/selftest/route.ts:13-16`), and only for temporary users. The app's desk path cannot reach it:
    `deskEnv()` picks the live client whenever the store is Supabase (`service.ts:35-44`).
  - `upsertDevice` in the memory store: was a real difference, fixed (fix 4).
  - "All interface orientations must be supported unless the app requires full screen": a build warning for an
    iPhone-only, portrait-only app. It does not stop a build or an upload. Not a defect.

## Needs production or the phone

Each line says what could not be established here and how to check it. `<url>` is the production address;
`$OPS` stands for `$(cat ~/Desktop/ace/.secrets/ops)`.

- P1. Sign-up is off (O1 depends on it). Supabase dashboard, Authentication, sign-in settings: "Allow new users to sign
  up" is off. Or post a made-up address to `<supabase url>/auth/v1/signup` with the publishable key and expect a refusal.
- P2. The hosted database matches the migrations. In the SQL editor:
  `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r';` (nine
  rows, all true); `select count(*) from pg_policies where schemaname = 'public';` (5);
  `select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated');`
  (only `authenticated` on the five app tables).
- P3. Dev paths are dead on the real server. `curl -s <url>/api/health` shows `"store":"supabase"`;
  `curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'authorization: Bearer dev' -H 'content-type: application/json' -d '{"seed":"empty"}' <url>/api/dev/reset`
  prints 404, and the same for `/api/dev/desk`; a state read with `x-ace-now: 2001-01-01T00:00:00Z` still shows today.
  In the Vercel project, `ACE_STORE` is exactly `supabase`, `ACE_DEV_TOKEN` does not exist, and `CRON_SECRET` has 32
  characters or more (names and lengths only).
- P4. The prompt cache is hit. After two messages within five minutes:
  `select created_at, usage->>'cache_read', usage->>'cache_write', usage->>'input', usage->>'ms', usage->>'error' from messages where role = 'assistant' and origin = 'chat' order by created_at desc limit 20;`
  The second row should show `cache_read` above 0. The system prompt and tools are near the smallest size a model
  caches, so a 0 here means the cache is not in use at all.
- P5. The turn budget in real use: from the same query, the slowest `ms` and the count of `TurnTimeout`. If real turns
  come near 25 seconds, raise `TURN_BUDGET_MS` and the app's timeout together (O10).
- P6. Self-test and eval: `curl -s -w '\n%{time_total}\n' -X POST -H "Authorization: Bearer $OPS" <url>/api/ops/selftest`
  and the same with `?mode=eval`. Both finish well inside 300 seconds, `cleanup` passes, and the Supabase user list
  shows no `selftest-` address afterwards.
- P7. The real desk: a refused key gives 401 and the card says the key is off; a second refresh makes no call; 429
  carries `Retry-After`; the desk's lock-out count (30 refused keys in 10 minutes) is not reached by ACE.
- P8. The phone: scan the real code; after connecting, force-quit and reopen: no code is shown anywhere and Settings
  shows the 10-character prefix only. Scan a code that is not a desk code: nothing is sent (the server log shows no
  `/api/desk/connect`).
- P9. The device build: `strings -a` on the binary of the archive that goes on his phone, with the patterns of
  statement 1.
- P10. Push from Vercel to Apple (`node:http2`), once T28 is built: one brief arrives; a second cron call sends nothing.
- P11. The server log for one day holds only the two line shapes named in statement 8.
- P12. Cost and latency from stored `usage` (the orchestrator's measurement).

## Open findings

Not fixed here: each needs a decision by the owner, a contract change, or production to prove.

| # | Severity | Where | What goes wrong | Recommended fix |
|---|---|---|---|---|
| O1 | Medium | `server/app/api/assistant/route.ts:14-22` | Any signed-in user can start model turns without limit; there is no cap per user per day. Today the only guard is that sign-up is off (P1). A stolen session, or sign-up switched on by mistake, spends his Claude credit. | A daily cap per user counted from stored assistant messages (for example 300 turns), answered with a fixed message when reached. Needs a new error code or a fixed reply, so it is a contract decision. |
| O2 | Low | `server/lib/desk/service.ts:140-150` | `POST /api/desk/connect` has no limit on refused keys, and a 429 met during connect is not remembered. The desk locks an address out after 30 refused keys in 10 minutes, so repeated scans of a dead code can lock him out of his own desk. | Count refused connects per user (for example 5 in 10 minutes, then `desk_busy` with the wait), and keep the wait a 429 asked for. Needs a place to store the count. |
| O3 | Low | `supabase/migrations/0002_rls.sql:26-32` | A signed-in session can change and hard-delete its own rows in the five app tables through Supabase REST, past every server rule. The app never uses REST for data. | A migration that revokes these grants and drops the five policies, leaving the server the only writer. It changes 4.2 and the self-test's REST checks. |
| O4 | Low | `server/lib/assistant/live.ts:190-208` | After a desk tool returns data, the write tools still run in the same turn. Text from the desk (task titles, notes) could tell the model to add or close items; only the prompt forbids it (`prompt.ts:44`). | Refuse write tools once desk data came back in a turn, unless the owner wants "add this from the desk" to work in one message; then keep the prompt rule and mark such items. Owner's decision. |
| O5 | Low | `server/lib/ops/selftest.ts:469`, `server/lib/ops/eval.ts:51,58-59` | A run stopped by the platform leaves temporary users, and every later run fails `cleanup` until they are deleted by hand. The eval's worst case can still pass 300 seconds. | At the start of a run, delete `selftest-…@ace.invalid` users older than 10 minutes (by exact pattern and age), and lower the eval budget to 220 seconds. Deleting users by pattern deserves a test against the real admin API. |
| O6 | Low | `server/lib/desk/model.ts` | Free text from the desk reaches the model clipped to 120 characters; an email or phone number typed into a task title or note would go with it. Lists other than open tasks are not capped in `projectForModel`. | Mask email- and phone-shaped text in the projections and cap every list at 20. Changes what 4.12 says the model sees. |
| O7 | Low | `ios/ACE/App/LaunchOptions.swift:23,39-40`, `ios/ACE/Auth/SessionFactory.swift:15` | Launch arguments work in Release builds: `-ACEBaseURL` sends the session token and any scanned code to another server; a local address also switches to the dev session. Needs a paired Mac and his unlocked phone. | In Release builds read no launch arguments (`#if DEBUG` around `LaunchOptions.current`, an empty list otherwise) and keep `DevSessionStore` out. Launch arguments are part of the contract, and the phone build made with Xcode's Run is a Debug build, so decide first which build goes on his phone. |
| O8 | Low | `server/lib/domain/index.ts:61-62`, `server/lib/http.ts:36` | A store failure returns its internal text (`store.insertItem: database error 22008`) as the `server_error` message to the app, the connector and the model, while `handle()` logs nothing, so an unexpected failure leaves no trace on the server. No row data or secret is in that text. | Return the fixed "Something went wrong." and log the method and code in one line. |
| O9 | Low | `server/lib/contract/primitives.ts:4,8,28`, `server/lib/contract/endpoints.ts:59-73` | Missing limits: a person's name and an id have no maximum length; `PUT /api/calendar` takes any number of days and blocks; a date that does not exist (`2026-02-31`) passes `Day`, then fails in the database as a 500 (and is stored as it is in memory mode). | Name at most 80, id at most 64, at most 14 days and 100 blocks a day, and a real-date check on `Day`. Each tightens a contract shape. |
| O10 | Low | `ios/ACEKit/Sources/ACEKit/LiveAPI.swift:106` | The app waits 30 seconds for every request. The turn budget is set under it (25 seconds), so the two now agree, but they are two numbers in two places; if one is raised alone, a reply stored by the server is shown as failed in the app, and Retry files his message twice. | Keep them together: if longer turns are wanted, raise the app's wait for `api/assistant` and `TURN_BUDGET_MS` in one change, staying under the route's 60 seconds. |
| O11 | Low | `server/lib/http.ts:18` | Memory mode is the default for any value of `ACE_STORE` but `supabase`. With `ACE_DEV_TOKEN` also set in production, the dev routes and a dev sign-in would open. | Refuse to serve in memory mode when `VERCEL_ENV` is `production`. |
| O12 | Low | `ios/project.yml:34-35` | The Supabase library, which handles his password and session, is taken at the newest 2.x on every fresh resolve (`from: 2.50.0`; this build got 2.55.8) and `Package.resolved` is not tracked. | Pin the version (`exactVersion`) or track `Package.resolved`. |
| O13 | Note | T28 (not built) | For the push task: the device `env` must follow the build's `aps-environment`, because the server deletes a row when Apple answers `BadDeviceToken`; and registering once per install does not bring a token back after another user registered it. | Send `env` from the entitlement and register on every sign-in. |

## After the review (T37 and T38)

Two builders closed the open findings that needed no decision from the owner. The orchestrator checked both.

| # | State | What was done |
|---|---|---|
| O1 | Closed (T37) | `ACE_DAILY_TURNS` (default 300) chat replies per user per IST day; after that his message is stored and the reply is a fixed sentence with no model call (`usage.error` `DailyCap`). |
| O2 | Closed (T37) | After 5 keys the desk refused inside 10 minutes, or while a wait from a 429 holds, connect answers `desk_busy` without calling the desk. Kept in `desk_gate` (`0005_desk_gate.sql`, applied to the hosted project: ten tables, five policies, no table without row-level security, the public key alone gets 401). |
| O3 | Open: the owner's decision | Unchanged. |
| O4 | Open: the owner's decision | Unchanged. |
| O5 | Closed in code (T37) | Each run first deletes temporary users older than 10 minutes whose email is exactly the generated shape; eval budget 220 seconds. The sweep against the real admin API is still to be seen in the first live self-test (T19). A self-test and an eval started at the same moment still fail each other's `cleanup` check, so run them one after the other. |
| O6 | Closed (T37) | Email-, phone- and tax-id-shaped text is masked in every string the model gets from the desk, and every list holds at most 20 entries. Known gap: a run of digits that holds a date and a phone together with single spaces (`9845012345 2026-12-07`) is left as it is. |
| O7 | Closed for Release builds (T38) | A Release build reads no launch argument and never builds the dev session. A build put on the phone with Xcode's Run is a Debug build and still obeys them; only an archived Release build has this protection. |
| O8 | Closed (T37) | `server_error` always says "Something went wrong."; one log line per failure with the error's name, the store method and the database code, never the database's message. The connector's and the assistant's tools log the same line. |
| O9 | Closed (T37) | Name at most 80, id at most 64, a date must exist, at most 14 days and 100 blocks a day. Through the connector the MCP library's own input check refuses first, so the caller gets an error result rather than `bad_request` with the plain sentence. |
| O10 | Comment at both numbers (T37, T38) | The app's 30-second wait and the 25-second turn budget each point at the other. |
| O11 | Closed (T37) | With `VERCEL_ENV` `production` and a store other than Supabase every route answers 500 and the dev routes 404, the cron routes included. |
| O12 | Closed (T38) | `exactVersion: 2.55.8` in `ios/project.yml`. |
| O13 | Closed in code (T28, code part) | `env` is read from the build's signing (the provisioning profile on a device, `development` in the simulator, `production` for a store build), and the phone registers after each launch and each sign-in. Push stays off until `ACE_PUSH = YES`; delivery to his phone is still to be seen. |

Seen by the T37 builder and left as they are: `runStoreContract` run twice on one user can fail about once in 336 pairs of runs (its day for daily messages can repeat; the self-test uses a fresh user each time); the `bad_request` message for an unknown operation repeats the caller's operation name; a missing Supabase setting throws a plain `Error`, so the log line says only `Error`.

Checks after both merges: server `vitest run` 35 files, 523 tests; `tsc` 0; `next build` 0 (19 API routes); the hidden suite 385 of 385 before and after the merge; the orchestrator's own 58 checks of the masks, the date rule, the temporary-user pattern and the sweep (a dropped anchor and a missing age check were each caught when planted); package tests 63; a Release build launched with `-ACEFixture design -ACEScreen today -ACEBaseURL … -ACESignInStub` shows the sign-in screen.

## Commands run

| Command | Result |
|---|---|
| `cd server && pnpm exec vitest run` | `Test Files  29 passed (29)`, `Tests  470 passed (470)` (431 before this branch) |
| `cd server && pnpm exec tsc --noEmit` | exit 0 |
| `cd server && pnpm exec next build` | `Compiled successfully`, 19 API routes listed, exit 0 |
| `sh scripts/sync-fixtures.sh && swift test --package-path ios/ACEKit` | `Test run with 63 tests in 9 suites passed` |
| `cd ios && xcodegen generate && xcodebuild -project ACE.xcodeproj -scheme ACE -configuration Release -destination "platform=iOS Simulator,name=ACE-T10" -derivedDataPath DerivedData build` | `** BUILD SUCCEEDED **` (for the `strings` check of statement 1; the simulator was not booted) |

The UI suite was not run: no app code changed. `swift test` fails in a fresh worktree until `scripts/sync-fixtures.sh`
has copied the fixtures (they are not tracked under `ios/ACEKit/Tests`).

## Stage 7: review of the risky paths (T53)

Branch `t53`, cut from `main` at `48ffda5`, reviewed on 2026-12-09. The paths: ChatGPT sign-in on the phone, the
relay, session access, voice, device actions, iPhone controls. This is a read-through of the code as it stands, with
local tests and builds only. No simulator was booted and no UI test was run here. No call was made to the production
server, Supabase, OpenAI, Google, Apple or the real desk, and no secret was read. `0006_single_owner.sql` is written
and not applied, so statement 5 is from reading it. Stage 8 is partly built on top of this code; what belongs to its
own review is under "For T72". T52 is not built yet.

Each claim says how it was established: **read** (the code at the lines given), **test** (a test or build run here),
or it is listed under "Needs production or the phone". Paths are relative to the repository root; line numbers are
those of this branch after the two fixes.

### Defects found and fixed (Stage 7)

| # | Severity | Where | What went wrong | Fix |
|---|---|---|---|---|
| 1 | Low | `ios/ACE/App/LaunchOptions.swift:36-43` | A Release build reads no `-ACE…` argument (O7), but `UserDefaults` reads `-key value` launch arguments ahead of what the app stored, in every build. A Release build started with `-ace.shortcuts '("X")'` took that as the list of Shortcuts ACE may run (`ios/ACE/Device/ShortcutsStore.swift:19`), and `-ace.chatgpt.provider`, `-ace.chatgpt.model` and `-ace.chatgpt.welcomed` were obeyed the same way (`ios/ACE/ChatGPT/ChatGPTAccount.swift:108-109,127`). Shown on the Mac with a small program: started with `-ace.shortcuts '("Evil One")'` it read `["Evil One"]`. Needs a paired Mac and his unlocked phone, as O7 did. | `6c231af`: `LaunchDefaults.dropArguments()` (`ios/ACEKit/Sources/ACEKit/LaunchDefaults.swift`) empties the launch-argument domain, and the Release branch of `LaunchOptions.current`, the first app code a launch runs (`ios/ACE/App/ACEApp.swift:10`), calls it. Debug builds are unchanged, so UI tests may still pass `-ace.shortcuts`. Test: `ios/ACEKit/Tests/ACEKitTests/LaunchDefaultsTests.swift` (3 tests; all 3 failed with the drop taken out). `removeVolatileDomain(forName:)` was tried first and leaves the values readable; the domain has to be replaced with an empty one. |
| 2 | Low | `ios/ACE/App/AppModel.swift:36,223-272`, `ios/ACE/Screens/Thread/MessageViews.swift:338-357` | The app kept the sentence under a device card by button id alone. Button ids start again in every reply (`device:{kind}:{n}`, `server/lib/rules/device.ts:97`), so after one tap on "Add reminder" every later reminder card in that app run showed "Added to Reminders." though he had not tapped it. Seen on the local stub: two "Remind me to …" messages give two replies whose buttons are both `device:reminder:0`. And a card that had added its reminder or calendar block stayed live, so a second tap added it twice (build-log note 13). | `87d62a6`: `DeviceCardNotes` (`ios/ACEKit/Sources/ACEKit/DeviceCardNotes.swift`) keeps the sentence by message and button and marks a card written once ACE itself added its reminder or calendar block. `AppModel.run(_:in:)` takes the message id and does nothing for a written card; the button is drawn off. Thread and voice mode pass the same message id, so they are the same card. Mail, Messages, a call, Maps and a Shortcut open something he finishes himself and stay live. The decision on note 13: lock after a success, for the app run, as reply and op buttons lock. Tests: `ios/ACEKit/Tests/ACEKitTests/DeviceCardNotesTests.swift` (6 tests; 4 failed against the old by-button-id behaviour) and the UI test `ios/ACEUITests/DeviceNoteTests.swift` (built here, not run: it needs a simulator and the local server). |

### 1. No OpenAI token, authorize address with a token hint, or request body reaches the server's logs, the repo, the App Group, `UserDefaults` or the pasteboard: **holds**

- Server logs (read): the server has three log lines, `server/lib/http.ts:97` (method, path without query, error name,
  and for a store failure the method and the database code; `http.ts:76-93`), `server/lib/assistant/live.ts:769` (the
  error name of a failed Claude call) and `server/lib/push/apns.ts:207` (status and reason). None takes a body, a
  header or a token. The server never receives an OpenAI token: the relay's two bodies are `{text, shortcuts, shared,
  model}` and `{turn, request_body, result}` (`server/lib/contract/endpoints.ts:74-97`).
- Test: `server/test/assistant/relay-http.test.ts:112-131` (no `fetch`, no SDK client and no logging in the relay
  modules and routes; no OpenAI host name in `server/lib` or `server/app`; no OAuth token field names) and
  `server/test/assistant/device-relay.test.ts:271-281` (a relayed device turn logs nothing with a number in it) pass.
- Repo (test): all 183 commits on every ref were searched for key-shaped text, file names only, in the way of the
  earlier statement 1, with patterns for an Anthropic key, an OpenAI key, a Supabase secret key, a JWT, a private key
  header, a Google access token, refresh token and client secret, and the stand-in's token prefix. The hits are
  made-up values: `server/test/mcp/connector.test.ts`, the dummy key block in `server/test/push/apns.test.ts`,
  `ya29.` test values in `ios/ACEKit/Tests/ACEKitTests/{ActionRunnerTests,MailTests}.swift` and
  `server/test/http/not-ready.test.ts` (Stage 8), and the stand-in's own tokens in `scripts/openai-standin.mjs`,
  `scripts/openai-standin-check.mjs` and `.router/STAGE7.md`. No file named like a secret store is in history.
- Phone (read): the token record lives only in the Keychain, this device only, not synchronised, with no access group
  (`ios/ACE/ChatGPT/ChatGPTKeychain.swift:32-35,50,56`). `UserDefaults` holds the provider, the model slug, the
  "welcomed" flag (`ChatGPTAccount.swift:67,108-109,127-128,146`) and the Shortcut names (`ShortcutsStore.swift:19,37,54`).
  The pasteboard and the share sheet are used in one place, for the connector key of Stage 1 to 6
  (`ios/ACE/Settings/ConnectorSection.swift:142,174`). The App Group holds `snapshot.json` (today's date, counts and
  item titles; `ios/ACEKit/Sources/ACEKit/WidgetSnapshot.swift:26-31`, written only when signed in and removed on
  sign-out, `ios/ACE/Intents/AppHooks.swift:41-51,91-93`) and `inbox.jsonl` (shared lines). The app's three log lines
  are compiled into Debug builds only (`ios/ACE/Push/PushRegistrar.swift:168-172`,
  `ios/ACE/Voice/OnDeviceVoiceEngine.swift:197-201,281-283`).
- The authorize address (read): built with `state`, `nonce` and the PKCE challenge
  (`ios/ACE/ChatGPT/ChatGPTSignIn.swift:65-67`). `ChatGPTLinks.authorize` can add `id_token_hint` and `login_hint`
  (`ios/ACEKit/Sources/ACEKit/ChatGPT/ChatGPTLinks.swift:105-111`); no caller in the app passes either. The app does
  not log or store the address; it hands it to the system's sign-in sheet.
- Build-log note 20 (what Apple's AppSSO log shows) could not be confirmed here: it needs a simulator or the phone (P13).

### 2. The phone sends its token only to its two built-in hosts, and nothing the server returns can change that: **holds**

- Read: the addresses hang from `ChatGPTConfig.production`, `https://auth.openai.com` and `https://api.openai.com`
  (`ChatGPTLinks.swift:17-27`). The app uses that config unless a Debug build was given `-ACEOpenAIBase`
  (`ios/ACE/ChatGPT/ChatGPTAccount.swift:10-29`). Every request that carries a token or a code is built from it:
  the exchange and the keys (`ChatGPTSignIn.swift:117,129`), refresh, revoke and the model list
  (`ChatGPTSession.swift:98,144,164`), and the model request (`OpenAITransport.swift:17-27`).
- Read: what the ACE server returns to the relay is a `turn` and a `request_body`, or the finished reply
  (`ios/ACEKit/Sources/ACEKit/Relay.swift:13-34,102-125`). There is no address in it, and the body is posted as it
  is to the fixed address. The one URL session for OpenAI is ephemeral, keeps no cookie, cache or credential, and
  refuses every redirect (`OpenAITransport.swift:67-90`). A token made against another issuer is dropped on launch
  (`ChatGPTAccount.swift:98-101`).
- Test: the Release binary holds `https://auth.openai.com`, `https://api.openai.com` and
  `https://chatgpt.com/settings/usage` (the "Manage usage" page, opened in the browser with no token), no
  `backend-api` and no stand-in port. The read of `-ACEOpenAIBase` is inside `#if DEBUG` (statement 8).
- What the server can do: it writes the request body, so a server someone else controlled could spend his plan on its
  own prompts. It could not get the token. That is the design of the relay (Decision 20), not a finding.
- Only the phone can show that OpenAI's real sign-in admits ACE and that the token then goes nowhere else (P17).

### 3. A forged or replayed `continue` cannot act for another user, pass the step cap, or skip a mask: **holds**

- Read: the turn token is `v1.<payload>.<HMAC-SHA256>`; the MAC is compared in constant time before the payload is
  inflated, and the payload is then checked against its schema, `step` from 1 to 5 included
  (`server/lib/assistant/relay.ts:146,161-177`). `continue` refuses a token that does not open or names another
  user, a `request_body` whose hash is not the signed one, and a turn older than 120 seconds on the real clock
  (`relay.ts:391-396`). Every store call uses the session's user id, never the token's. The dev secret is used in
  memory mode only; on Supabase with no `ACE_TURN_SECRET` the relay answers 503 (`relay.ts:190,216-217`).
- The step cap: the step is inside the signed payload, a sixth body is never issued (`relay.ts:503`), and the format
  fallback counts inside the five (`relay.ts:413`).
- The masks: what a turn has done travels in the signed notes (`relay.ts:499-501`): the desk calls and the desk
  source, the device cards, the Shortcut names. So `desk_turn`, `too_many` and "no card in a turn that read the desk"
  hold across steps (`relay.ts:456-462,470-479`). A refusal is never acted on (`relay.ts:450`). No phone number
  reaches a request body.
- Test: `server/test/assistant/relay.test.ts:217-311` (a changed body, another user, a changed signature, a forged
  payload, another secret, a skipped step, 120 seconds), `:313-341` (five requests, no sixth), `:559-614` (masks
  unchanged, desk calls counted across steps, no number in any body) and
  `server/test/assistant/device-relay.test.ts:171-218` (limits across relay steps) pass.
- A replay by the session holder himself (build-log notes 1 and 6): inside the 120 seconds he can post the same
  `continue` again. Its tools run again, a last step stores the two messages again, the per-turn counts start again
  from the replayed token, and the daily cap is not asked again (it is checked when a turn starts). The tools of a
  fifth answer run before the turn ends with `TooManyCalls`. None of this crosses to another user, a chain from any
  token ends at step 5, and no model, desk or mail text can cause a replay; the app never retries a relay post
  (`ios/ACEKit/Sources/ACEKit/ChatGPT/ChatGPTRelay.swift`). Recorded as O19.
- The token is signed, not encrypted. The phone can read in it his own text and the resolved card inputs, a person's
  number included (the note from T49). It goes to the phone and back to the server, never to OpenAI.
- The notes also carry `mail` and `shared` since Stage 8: see "For T72".

### 4. Session access: every query carries his own token, two requests never share a client, the server-only tables stay closed, and service access is byte-for-byte the old path: **holds**

- Read: each request runs in its own scope (`server/lib/http.ts:40-41,125`). `requireUser` puts the verified token
  in it only in session access (`server/lib/auth/index.ts:20-21`). Every query of the store goes through `db()`,
  which in session access makes one client per request from the publishable key and that token
  (`server/lib/store/supabase.ts:82-85,256-262`; `http.ts:55-60`), and with no token in scope throws `NotReadyError`.
  The shared publishable client is used only to ask who a token belongs to and holds no session
  (`server/lib/auth/session.ts:17-18`, `supabase.ts:71-78`).
- The server-only tables and the reads across users: `serviceOnly()` throws before any query at 16 places
  (`supabase.ts:264-266,290,452-608`). In the database they have row-level security, no policy and no grant for the
  API roles (`supabase/migrations/0001_tables.sql:104-126`, `0002_rls.sql:72`, `0004_desk.sql:50-56`,
  `0005_desk_gate.sql:24-27`), and `0006` changes no table, policy or grant.
- Service access: the diff of `server/lib/store/supabase.ts` from before session access (`3660cb9^1`) to now removes
  18 lines: three comment lines, four declarations (the client holder's type, the store's signature, the one-line
  `db()` that returned the process's client, the signature of `ok`) and eleven `dbError(…)` calls that are now
  `storeFailure(…)`. No line of a query is among them. In service access `db()` returns the same client, made the same
  way (`supabase.ts:54-60,258`), `serviceOnly()` does nothing and `storeFailure` is exactly `dbError`
  (`supabase.ts:119-125`).
- Test: `server/test/store/session-access.test.ts:161-268` (two interleaved requests each use their own client, also
  for work waiting in the per-user queue; a token never outlives its request), `:270-332` (server-only tables),
  `:334-385` (a refused token is `unauthorized`, nothing in the log), `:387-424` (service access unchanged) and
  `server/test/http/not-ready.test.ts:146-217,268-294` pass.
- A real session against the hosted database is still to be seen (P16).

### 5. The single-owner triggers: the first confirmed account wins, a second can neither be made nor confirmed, self-test users still work, a typed-wrong email does not lock him out: **open as O14**

The triggers do what 4.17 says. That is from reading `supabase/migrations/0006_single_owner.sql`; the file is not
applied and no database was touched here. What is open is who the first confirmed account is (O14) and the self-test
exemption (O15).

- Read: one `security definer` function with an empty search path, not callable by the API roles (`:29-58`). It
  takes one advisory lock, so two sign-ups or two confirmations cannot both pass (`:39`). A new row is refused while
  a confirmed account that is not a self-test user exists (`:45-53,61-63`). A confirmation is refused when another
  such account exists (`:66-70`). His later sign-ins update other columns and do not fire it.
- Self-test users: the server makes them through the admin API, already confirmed, with the address shape the
  function lets through (`server/lib/ops/selftest.ts:33`, `server/lib/ops/deps.ts:21`).
- A typed-wrong email: the mistyped account stays unconfirmed, so it does not count; he signs up again with the right
  address and confirms that one. The mistyped one can then never be confirmed. The app shows the refusal as "ACE
  already has its owner. Sign in instead." (`ios/ACE/Auth/SignUp.swift:23,45-46`; build-log note 8).
- Not covered by the triggers, so they rest on settings in Supabase (P15): accounts with no confirmed email (phone or
  anonymous sign-in) are never counted as the owner, and a sign-in through another provider arrives confirmed.
- The check of 2026-12-08 against a throwaway local Postgres (`supabase/README.md:105`) was not repeated here.

### 6. A device action runs only from a tap or the exact spoken label of a Reminders or Calendar button, a Shortcut only from his list, and no desk text can cause a device card: **fixed in 87d62a6**

The statement itself held. The defect beside it was the sentence under a card he had not tapped, and the second tap
(fix 2).

- Read, the phone: the performer is reached only through `AppModel.run` (`ios/ACE/App/AppModel.swift:91,252`;
  `ios/ACE/Device/DevicePerformer.swift:9-11`). `run` has three callers: a tap on a thread button
  (`MessageViews.swift:369`), a tap on a card button elsewhere (`ios/ACE/Components/Buttons.swift:75`) and a spoken
  label (`ios/ACE/Screens/Voice/VoiceModeModel.swift:202`). A link into the app runs nothing: `ace://voice` opens
  voice mode, `ace://open/…` shows a screen, `ace://x/shortcut/…` only writes a sentence (`AppModel.swift:418-429`).
  The App Intents open the app, read today's list or file an item (`ios/ACE/Intents/ACEIntents.swift:26-27,46,75`);
  none runs a button.
- The spoken label: only an op, a reply, a navigation, a reminder and a calendar block may be said
  (`ios/ACEKit/Sources/ACEKit/Button.swift:86-96`); the match is equality after normalising, not "contains"
  (`VoiceCommand.swift:7-10`, `VoiceTurn.swift:118-120`); the voice model checks `allowsVoice` again before it runs
  (`VoiceModeModel.swift:194`).
- A Shortcut: the server offers only a name from the list sent with the turn (`server/lib/assistant/live.ts:311-314`)
  and the phone refuses a name that is not in his list (`DevicePerformer.swift:100-103`, `ShortcutsStore.swift:58`;
  note 17). After fix 1 a Release build's list cannot come from a launch argument.
- Desk text: `device_action` is refused once the turn has read the desk (`live.ts:498-501`), the desk read runs
  first when both come in one answer (`live.ts:528-538`), and a card made before a later desk read is not drawn
  (`server/lib/assistant/reply.ts:175-178`; the note from T49). The card is drawn by the server from its own
  resolved inputs; a device button the model writes itself is refused.
- Test: `server/test/assistant/device-relay.test.ts:161-248` (a model-written device button, `too_many`, `desk_turn`
  in both orders and across steps, Shortcut names) and the package suites `VoiceCommandTests`, `VoiceTurnTests`,
  `DeviceActionTests` and `DeviceCardNotesTests` pass. `DeviceTests` and `DeviceNoteTests` are the orchestrator's to run.
- Across turns the guard is the prompt only: O16. A link from another app can write a sentence under his last
  Shortcut card: O17. The lock does not outlive the app run: O20.

### 7. The extensions hold no credential and make no call: **holds**

- Read: `ios/ACEWidgets` and `ios/ACEShare` and the files compiled into them (`ios/project.yml:94-104,129-138`) name
  no `URLSession`, `URLRequest`, `SecItem`, Keychain, `UserDefaults`, `LiveAPI` or Supabase (a search finds 0 lines).
  The widget's side of `AskACEIntent` only hands `ace://voice` to the system (`ios/ACE/Intents/AskACEIntent.swift:12-16`).
- Read: both entitlement files hold the App Group and nothing else, and no file in `ios` names a keychain access
  group. The ChatGPT token (`ChatGPTKeychain.swift:32-35`) and the Supabase session (the library's default store,
  `ios/ACE/Auth/SupabaseSessionStore.swift:27`) are Keychain items of the app alone, so an extension cannot read them.
- Test: in the Release build both `.appex` binaries hold none of the Debug-only types and switch names searched for
  in statement 8. They do hold ACEKit as a whole, so the OpenAI and Google host names and `LiveAPI`'s code are in
  them; nothing in the extensions' sources reaches it.
- The Stage 8 changes to the share extension are for T72. Only the phone can show the extensions running (note 27).

### 8. Release builds read no launch argument and contain no stand-in address: **fixed in 6c231af**

- Read: all 12 reads of `ProcessInfo.processInfo.arguments` in `ios/ACE` are inside `#if DEBUG`; there is no read of
  the environment. The one way a launch argument still reached a Release build was `UserDefaults` (fix 1).
- Test: `xcodebuild build … -configuration Release -destination 'generic/platform=iOS Simulator'` succeeds.
  `strings -a` on `ACE.app/ACE` and both `.appex` binaries counts 0 for the stand-in ports (`:4391`, `:4392`,
  `:4154`, `:4155`), for `backend-api`, for the nine types declared in Debug-only files (`FakeDevice`,
  `DeviceLastProbe`, `SignInStub`, `StubSessionStore`, `StubServerProtocol`, `CalendarSeed`, `ScriptedVoiceEngine`,
  `SilentSpeechOutput`, `VoiceModeLaunch`) and for the three Debug-only switch names long enough to show
  (`-ACECalendarSeed`, `-ACEChatGPTReset`, `-ACEMailAccessToken`). The same search finds every one of the types and
  switches in the Debug build. `setVolatileDomain:forName:` is in the Release binary (the drop of fix 1).
- The limit of that search: an optimised Swift build keeps a text of 15 bytes or fewer inside the code, where
  `strings` cannot see it. Of the app's 26 switch names 22 are that short (`-ACEOpenAIBase`, `-ACEDeviceFake` and
  `-ACEDeviceDeny` among them), so for those a count of 0 proves nothing; the reading above is the evidence.
- What the Release app does hold: `http://127.0.0.1:` (the sign-in callback's own address, by design),
  `http://localhost:4127` (the fallback when the build's `ACEBaseURL` is not an address,
  `ios/ACE/App/LaunchOptions.swift:77`), `-ACEFixtureDelay` and `-ACENow` (the parser of `LaunchOptions` is compiled
  in and is given an empty list), `http://localhost:9999` (the Supabase library's own default) and the
  `DevSessionStore` class, which Release never builds (`ios/ACE/Auth/SessionFactory.swift:12-15`). The Release app's
  Info.plist has no transport exception, so a plain `http` request to `localhost` would be refused by the system.
  Recorded as O21.
- Still to be seen on a simulator: a Release build started with `-ace.shortcuts` shows an empty list (P14).

### 9. The standing rule: no code path sends, deletes or pays: **holds**

- Server (read): outbound calls are the Claude client (`server/lib/assistant/live.ts:631`), Apple push
  (`server/lib/push/apns.ts:90`), Supabase, the desk reader and the self-test's own checks. The relay adds none
  (statement 1). Stage 7 added one tool, `device_action`, which draws a card and does nothing else. The store deletes
  what it did before Stage 7: a day's calendar blocks when his calendar is uploaded again, a push token, a desk
  connection, and the self-test's own users. An item is never deleted; "drop" is a status. No payment code exists.
- Phone (read): Reminders and Calendar are only added to (`ios/ACE/Device/SystemDevice.swift:29-36,59-66`); the one
  removal of an event is in a Debug-only file (`ios/ACE/Calendar/CalendarSeed.swift:1,20`). Mail and Messages open
  the system's composer with the draft and he presses send (`SystemDevice.swift:75-92`). A call goes through `tel:`,
  which iOS asks him to confirm before it dials (to be seen on the phone, note 19). WhatsApp is still a `wa.me` link
  (`ios/ACEKit/Sources/ACEKit/ActionRunner.swift:59-65`).
- A Shortcut is the one place where the rule rests on him: a Shortcut on his list can itself send, delete or pay.
  ACE runs it only from his list and only on his tap, with the input text the card shows.
- Stage 8 adds, by design, one path that sends a mail on his tap: "For T72".

### Build-log notes addressed to this review

| Note | Outcome |
|---|---|
| 1, 6 | Statement 3 and O19. |
| 2 | O15. |
| 3 | Read: `needsRefresh` waits for `earliest_refresh_at` (`ios/ACEKit/Sources/ACEKit/ChatGPT/ChatGPTCredential.swift:109-112`); a 401 forces one refresh. Left as it is. |
| 4 | The keys are fetched over TLS from the same host that issued the token, so a short key would have to come from OpenAI itself. Left as it is. |
| 5 | O22: the report as `auth` also drops the tokens. |
| 7, 9, 10 | Read; nothing to change in a review. Note 10 (a network failure mid-turn leaves the tools done and no stored reply) is inherent to the relay. |
| 8 | Handled in the app (statement 5). |
| 13 | Decided: lock after a success (fix 2). |
| 17 | Confirmed (statement 6). |
| 20 | P13. |
| 21 | O18. |
| T49's notes | Statements 3 and 6. |
| T46's note | This review used no `git stash` and never called port 4127 or 4110. |

### Needs production or the phone (Stage 7)

- P13. Apple's AppSSO log (note 20). On a simulator, with the stand-in, sign in once while
  `xcrun simctl spawn <device> log stream --level debug --predicate 'subsystem == "com.apple.AppSSO"'` runs. The
  authorize address may show `state`, `nonce` and `code_challenge`; it must show no `code=`, no verifier, no token and
  no `id_token_hint`.
- P14. Fix 1 on iOS. Start the Release build in a simulator with `-ace.shortcuts '("Focus: Deep Work")'`: the
  Shortcuts list in Settings is empty. The drop was run on the Mac only.
- P15. Supabase Auth settings, before T55: "Confirm email" on; anonymous sign-ins off; phone sign-in off; no other
  provider on. And the steps of O14.
- P16. Session access for real: with no secret key in Vercel, `GET <url>/api/health` shows `"access":"session"`; a
  state read works as him; the routes that need the secret key answer 503 `not_ready`. And `0006` after it is
  applied, with the SQL in `supabase/README.md:107-124`.
- P17. On the phone: OpenAI's real sign-in page admits ACE and the browser sheet hands the callback to the listener
  (note 22); the Keychain item survives a restart.
- P18. On the phone, fix 2: after "Added to Reminders." the button is off and a second tap adds nothing; an earlier
  or later reminder card shows no sentence until it is tapped; in voice mode the label said twice adds once.
- P19. The archive that goes on his phone: the `strings` search of statement 8.
- P20. One day of the server log with the relay in use holds only the three line shapes of statement 1.
- P21. `ACE_TURN_SECRET` is set in Vercel (name and length only).

### Open findings (Stage 7)

Not fixed here: each changes a contract shape or the plan, or needs a decision.

| # | Severity | Where | What goes wrong | Proposed fix | Who decides |
|---|---|---|---|---|---|
| O14 | Medium | `supabase/migrations/0006_single_owner.sql:45-53,61-70` | The first confirmed account wins, whoever it is. From the moment sign-ups are open until his account is confirmed, anyone who has the project address and the publishable key (both are in the app) can: (a) make and confirm an account of their own, by sign-up or by a mailed sign-in link; they are then the owner and his sign-up is refused until that row is deleted in the dashboard; (b) sign up with his address and their password. Supabase Auth keeps an unconfirmed account as it is when the same address signs up again and only sends the mail again (`internal/api/signup.go` of supabase/auth: "do not update the user because we can't be sure of their claimed identity"), so his own click confirms an account that opens with their password and not with his. A mistyped address whose holder opens the link first is case (a). | No code. A short list for T55: keep sign-ups off until he has the phone in his hand; just before, check that `auth.users` holds no row but self-test ones and delete any other; he signs up, opens the link, and signs in at once with his own password (a refusal here means stop and delete that row); then check that the one confirmed row is his address and switch "Allow new users to sign up" off again. `supabase/README.md:93` and the setup guide then say so. | Orchestrator (the list); the owner (the switch) |
| O15 | Low | `supabase/migrations/0006_single_owner.sql:36,41-43,50` | Anyone may sign up with an address of the self-test shape, also after the owner exists. While "Confirm email" is on such an account can never be confirmed (`.invalid` receives no mail), so it gets no session. With it off, each one is a working second account at once. The server's sweep removes only its own exact shape (`server/lib/ops/selftest.ts:35,56`), so a looser address the trigger also lets through stays for good. | Make the exemption need a mark only the server can set: the self-test creates its users with `app_metadata` `{"ace_selftest": true}` (`server/lib/ops/deps.ts:21`), and the function lets a row through, and leaves it out of the owner count, only when `raw_app_meta_data ->> 'ace_selftest'` is `true` as well. A public sign-up cannot set app metadata (to be confirmed against the Auth version in use). Changes 4.17 and the migration before it is applied. Switching sign-ups off (O14) closes it without code. | Orchestrator |
| O16 | Low | `server/lib/assistant/prompt.ts:216-243`, `server/lib/assistant/live.ts:498-501` | The refusal of a device action covers the turn that read the desk. What that turn's reply quoted from the desk is stored, and the next turns replay it as ACE's own earlier words with the device tool and the change tools open. Only the prompt (`prompt.ts:44,57`) stands between a line typed into a desk task and a card. A card still needs his tap and shows what it will do; a Shortcut must be on his list. | Decide together with O4: either replay a reply that carried the desk's source line as a short placeholder, or keep `desk_turn` for the next turn as well. It costs "remind me about that" right after a desk answer. | The owner |
| O17 | Low | `ios/ACE/App/AppModel.swift:425-427`, `ios/ACEKit/Sources/ACEKit/DeepLink.swift` | Links into the app can be opened by any app, or by a web page he lets through. `ace://x/shortcut/ok?result=<text>` writes "Shortcut finished: <text>" (120 characters) under the last Shortcut card he pressed, at any later time in the app run. `ace://voice` opens voice mode listening. Neither runs an action. | Take a Shortcut's answer once, and only within a few minutes of his tap (forget the waiting card after the first answer). Changes the wording of 4.16. | Orchestrator |
| O18 | Low | `ios/ACE/ChatGPT/LoopbackListener.swift:110-114`, `ios/ACE/ChatGPT/ChatGPTSignIn.swift:92-96` | The sign-in listener stops at the first `GET /auth/callback`, whatever its `state` (note 21). A stray local request ends that attempt; no exchange is made and he taps again. | Give the listener the attempt's `state`; answer 404 to a callback with another and keep waiting until the right one or the five minutes. A check that today expects "a wrong state fails" would then expect "a wrong state is ignored". | Orchestrator |
| O19 | Note | `server/lib/assistant/relay.ts:391-396` | A relay step posted again by the session holder runs again (statement 3). The server keeps no turn state by design, and in session access it has no table the same session could not also write. | Accept. If it ever matters, a server-only row per user with the turn's start and highest step seen would refuse it, which needs the secret key. | Orchestrator |
| O20 | Low | `ios/ACE/App/AppModel.swift:36` | The lock of fix 2 lasts for the app run. After a restart an old "Add reminder" card is live again with no sentence, so a tap adds the reminder a second time. | Keep the written cards (message id and button id, the last 200) the way Stage 8 plans to keep sent replies (`ace.mail.sent`). | Orchestrator |
| O21 | Note | `ios/ACE/App/LaunchOptions.swift:77`, `ios/ACE/Auth/SessionFactory.swift:32` | A Release build made with no production address falls back to `http://localhost:4127`, and carries the `DevSessionStore` class without ever building it. The system refuses the plain `http` request, so nothing is sent. | In Release, show "not set up" for a missing address, and put the class inside `#if DEBUG`. | Orchestrator |
| O22 | Low | `ios/ACEKit/Sources/ACEKit/ChatGPT/ChatGPTRelay.swift:76-84,96-101`, `ios/ACE/ChatGPT/ChatGPTAccount.swift:165-167` | After a 401 from OpenAI, a refresh that could not be reached (no network, a 5xx from the token address, a cancelled task) is reported as `auth` (note 5), and `auth` makes the phone drop its tokens. A network failure at that moment signs him out of ChatGPT though the sign-in is still good, and he goes through the browser again. The session already tells the two apart (`ios/ACE/ChatGPT/ChatGPTSession.swift:112,124-133`: `refreshFailed` and `signInAgain`). No token leaves the phone because of it. | Let `PlanTokens.refreshed()` say which it was. Report the unreachable case as `transport` with no status and a code such as `refresh_failed`, so the server stores the `failed` sentence and the tokens stay; keep `auth` for a refused refresh and for a second 401. Changes the `PlanTokens` interface and adds a code under 4.14 rule 9. | Orchestrator |

### For T72

Stage 8 code that these statements also touch, not reviewed here. Statement 1: the lent Gmail token reaches the server
by design, as the header `x-ace-mail` on six paths (`ios/ACEKit/Sources/ACEKit/LiveAPI.swift:13-16,173-176`); check
that it reaches no log, no stored row and no signed note (`relay.ts:480-481` says the notes never hold it). Statement
3: the signed notes now carry `mail` and `shared` (`relay.ts:274,279,483,501`), so the mail limits, the "outside turn"
rule and the reply card must hold across steps and under a replayed step. Statement 6: `mail_reply` shares the run
order and the `desk_turn` refusal with `device_action` (`live.ts:366,528`). Statement 7: the share extension's Stage 8
changes and `SharedText`. Statement 8: `-ACEMailAccessToken` is absent from this Release build and present in the
Debug one; the planned `ace.mail.sent` key is covered by fix 1; any switch the Google sign-in adds needs the same
check. Statement 9: `server/lib/mail/gmail.ts:300` (`drafts/send`) is the one path that sends, on his tap in the reply
sheet, which is not built yet.

### Hand-offs

Files other builders hold; nothing was changed in them.

- HAND-OFF: `docs/SETUP.md` (T52 writes it; it is not in this branch), the part on his account: add the steps of O14
  and the line "Keep 'Confirm email' on in Supabase Auth" (O15, note 2).
- HAND-OFF: `docs/DEPLOY.md:20`: replace "Auth: sign-up is switched off; his one user was made by hand in the
  dashboard (T13)." with "Auth: one owner (`0006_single_owner.sql`). Sign-ups are open only while he makes his account
  in the app and are switched off again once it is confirmed; 'Confirm email' stays on."
- HAND-OFF: `ios/ACEUITests/DeviceTests.swift:102`, after `assertNote(app, kind: "reminder", "Added to Reminders.")`:
  add `XCTAssertFalse(app.buttons["button.device:reminder:0"].isEnabled, "a card that added its reminder is off")`;
  and after line 109 the same for `button.device:calendar_block:0`. It covers the lock of fix 2 in fixture mode,
  with no server. No existing test in that file taps a written card twice, so none needs a change.

### Commands run (Stage 7)

| Command | Result |
|---|---|
| `cd server && pnpm exec vitest run` | `Test Files  65 passed (65)`, `Tests  1533 passed (1533)` (the same as `main`; no server file changed) |
| `cd server && pnpm exec tsc --noEmit` | exit 0 |
| `cd server && pnpm exec next build` | `Compiled successfully`, 24 API routes listed, exit 0 |
| `sh scripts/sync-fixtures.sh && swift test --package-path ios/ACEKit` | `Test run with 461 tests in 33 suites passed` and `Executed 75 tests, with 0 failures` (452 and 75 on `main`; 9 new) |
| `node scripts/openai-standin-check.mjs` | `standin: 31 checks pass` (its stand-in held to port 4154) |
| `node scripts/google-standin-check.mjs` | `google-standin: 41 checks pass` (its stand-in held to port 4155) |
| `cd ios && xcodegen generate --quiet && xcodebuild build-for-testing -project ACE.xcodeproj -scheme ACE -destination 'generic/platform=iOS Simulator' -derivedDataPath DerivedData` | `** TEST BUILD SUCCEEDED **` (the Debug app and the UI tests, `DeviceNoteTests` included; nothing was run) |
| `cd ios && xcodebuild build -project ACE.xcodeproj -scheme ACE -configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath DerivedData` | `** BUILD SUCCEEDED **` (for the `strings` search of statement 8; no simulator was booted) |
| `ACE_PORT=4153 sh scripts/dev.sh`, then two `POST /api/assistant` with "Remind me to …" | Two assistant messages with different ids, both with the button `device:reminder:0` (the premise of fix 2). Stopped by port afterwards. |

The UI suite was not run here. The orchestrator runs UI-ALL; the classes that touch the changed code are
`DeviceNoteTests` (new; needs `TEST_RUNNER_ACE_LIVE_URL`, otherwise it is skipped), `DeviceTests`, `ThreadTests` and
`VoiceModeTests`. A hidden check that taps "Add reminder" twice on one card now gets one reminder, not two.

## Stage 8: review of the mail and sharing paths (T72)

Branch `t72`, cut from `main` at `1ef98c7`, reviewed on 2026-12-09. The paths: the lent Gmail token, the six Gmail
calls, the reply sheet and its send, the mask, the fence, Share to ACE, and the Debug switches of Stage 8. This is a
read-through of the code as it stands, with local tests, builds, and the two stand-ins on 127.0.0.1. No simulator was
booted and no UI test was run here. No call was made to the production server, Supabase, OpenAI, Google or Apple, and
no secret was read. The one outside request was a read of Vercel's public page on runtime logs.

Each claim says how it was established: **read** (the code at the lines given), **test** (a test, a build or a local
run made here), or it is listed under "Needs production or the phone (Stage 8)". Paths are relative to the repository
root; line numbers are those of this branch after the fixes.

### Defects found and fixed (Stage 8)

| # | Severity | Where | What went wrong | Fix |
|---|---|---|---|---|
| 1 | Low | `ios/ACEKit/Sources/ACEKit/LiveAPI.swift:203` | The app's client for the ACE server followed redirects, as the system does by default. On a redirect to another host the system drops `Authorization` but carries every other header and, for a 307 or 308, the body. So an answer `307 Location: https://elsewhere/…` from the ACE address moved `x-ace-mail` (the lent Gmail token) and the request body to that host: statement 1's "nothing the server returns can change that" was false. Shown with two local listeners and the real `LiveAPI`: the second host received the header and the body, and not the bearer. A second effect: a followed redirect that answered `{"ok":true}` was read as "Sent." though no mail had gone. It needs a 3xx from the ACE address (a domain setting such as apex to www, or a server someone else controls). | `5b81395`: every request runs with a task delegate that refuses the redirect (`LiveAPI.swift:203,219-229`), so a 3xx comes back as it is and is read as `server_error` with its status. Test: `ios/ACEKit/Tests/ACEKitTests/LiveAPITests.swift:161` (`redirectRefused`, for 301, 302, 303, 307 and 308; before the fix the requests went to `localhost` and to `elsewhere.example`). The base address must now answer without a redirect (P22). |
| 2 | Medium | `server/lib/mail/mask.ts:23-26,64-73,109` | The mask of 4.23 joined the digits of a number only across an ASCII space, dot, bracket or hyphen. A number written with a no-break space, a narrow or thin space, a typographic dash (`98123–45678` with an en dash, or with U+2011) or an unseen mark between its groups was read as short runs and passed whole. WhatsApp's export is reported to write an unsaved contact as `+91 98123 45678` inside U+202A and U+202C, with no-break spaces (U+00A0) between the groups, and the phone's cleaner removes only U+200E (`ios/ACEKit/Sources/ACEKit/WhatsAppExport.swift`). So the sender's number on every line of a shared chat, a chat title that is a number, and such a number in a mail body, subject or display name reached the model on either provider and the stored note line. Shown on the old code with a probe: 24 of the new cases fail. | `6a373c8`: `fold` runs first inside `maskText`: every horizontal space becomes a space; an unseen mark beside a digit, a bracket or a `+` is dropped; a dash is read as a hyphen only where it stands inside a number. A dash between words ("Interview — Thursday?") and a joiner inside Indic text or an emoji stay, because the masked subject is shown on the reply card; a dash between two digits (`10–12 Dec`) is shown there as a hyphen. No vector of 4.23 changes. Tests: `server/test/mail/mask.test.ts:183` on (187 tests in the file; 44 separators with no digit left; the shared block, the note and the display name end to end; four hostile shapes in the speed test). Run through the local server with the stub and the relay: the stored message reads `[Shared: [number], 2 lines]` and the block in the model's request holds `[number]` and `[email]` where the number and the address stood. PLAN PATCH under "Hand-offs". The real export is P24. |
| 3 | Low | `server/test/desk/mask.test.ts:53-86` | Its two speed checks compared one run with a fixed 250 ms, so a busy machine (a simulator running UI tests beside it) failed them with nothing wrong. | `6896500`: each check takes the quickest of up to five runs and compares it with a limit measured on the same machine (30 times a 2,000-letter line, at least 250 ms). It still catches what it is for: with the input cut raised from 2,000 to 20,000 both fail (821 ms), and with one run held for 400 ms the old checks fail and the new ones pass. |

Tests added with no defect behind them:

- `39eca1f`: `ios/ACEKit/Tests/ACEKitTests/MailReplyModelTests.swift` (11 tests), the reply sheet's state machine on
  the Mac against a fake `ACEAPI` whose draft and send calls can be held (statement 4).
- `f815da6`: two tests in `server/test/assistant/mail-fence.test.ts:135-151`: every tool the model is offered is one
  of the nine the fence refuses or one of the five it lets through (statement 8).
- `7a33d07`: `server/test/mail/who-may-send.test.ts` (7 tests), who may reach Gmail's send, as tests of the source
  (statements 3 and 4).

### 1. The Google token reaches only Google's sign-in hosts and ACE's own server on the six paths, and nothing the server returns can change that: **fixed in 5b81395**

- Read: Google's two hosts are constants, `https://accounts.google.com` and `https://oauth2.googleapis.com`
  (`ios/ACEKit/Sources/ACEKit/Google/GoogleLinks.swift:30-31`). Only a Debug build reads `-ACEGoogleBaseURL` and
  `-ACEGoogleClientID` (`ios/ACE/Mail/MailSession.swift:21-28`, inside `#if DEBUG`). The exchange, the refresh and the
  revoke are built from that config (`ios/ACE/Mail/GoogleSignIn.swift:93-96,116-118`, `MailSession.swift:145-149`) and
  run on one session that is ephemeral, keeps no cookie, cache or credential, and refuses every redirect
  (`GoogleSignIn.swift:124-135,213-217`). A stored record is used only with the client id and the token address it was
  made with (`MailSession.swift:91-100`). The refresh token goes nowhere else.
- Read: the access token is lent through one closure (`ios/ACE/App/AppModel.swift:110-111`) and written into a request
  in one place, as the header `x-ace-mail`, only when the path is one of the six of `LiveAPI.mailTokenPaths` and the
  value has the server's form (`LiveAPI.swift:13-19,37-42,174-177`). ACEKit builds a request in that one function and
  has one network call (`LiveAPI.swift:203`), so build-log note 22 (the six-path test finds calls by reading the
  sources) leaves no gap: a call made another way would have no header to carry. The intents build their own client
  with no token to lend (`ios/ACE/Intents/ACEIntents.swift:109-111`).
- Test: `ios/ACEKit/Tests/ACEKitTests/MailTests.swift:110-210` (the six paths carry the header, every other call does
  not, a malformed value is left out, the token is asked for again on each request).
- The defect and its fix: row 1 above. The ChatGPT transport already refused redirects (Stage 7, statement 2); the
  body the server hands the phone for OpenAI never holds the Google token (statement 2 below).
- What the server can do: it receives the token on the six paths by design (Decision 28), for an hour at a time. A
  server someone else controlled could read his mail with it for that hour. It cannot get the refresh token.
- Only production can show that the address in the build answers without a redirect (P22).

### 2. The server never logs, stores, returns or signs the token, in success or failure, and Vercel's request log does not carry it: **holds**

- Read: the header is read in one function (`server/lib/mail/header.ts:7-10`), called by the six routes
  (`server/app/api/assistant/route.ts:33`, `assistant/turn/route.ts:19`, `assistant/turn/continue/route.ts:16`,
  `mail/thread/route.ts:16`, `mail/draft/route.ts:18`, `mail/send/route.ts:19`). From there it is a function argument
  only: into the tool environment of one turn (`server/lib/assistant/live.ts:160,396,682-697`,
  `server/lib/assistant/relay.ts:319,388,481`, `server/lib/assistant/stub.ts:102,106`) and into the Gmail call, where
  it is written into `authorization` and nowhere else (`server/lib/mail/gmail.ts:126-145`). It is not in the signed
  turn (the notes are a closed schema, `relay.ts:82-134`), not in a stored message, not in a usage row, and no store
  method takes it. A continue request must bring the header again.
- Read: the server's three log lines are those of Stage 7's statement 1 (`server/lib/http.ts:97`,
  `server/lib/assistant/live.ts:769`, `server/lib/push/apns.ts:207`). None takes a header, a body or a token; the
  first writes a method, a path without its query and an error name. A Gmail failure becomes a `MailError` with a code
  from a fixed list; Gmail's own text is never passed on. The three mail routes answer
  `{ok, basis, to, others, subject}`, `{ok, draft_id, ticket}` and `{ok}` (`server/app/api/mail/*/route.ts`); the
  ticket is a mac over the user id, the draft id and a time (`server/lib/mail/ticket.ts:40-41`).
- Test: `server/test/mail/no-leak.test.ts:120-230` (every reader and route in eight stand-in modes, a slow Gmail, a
  hostile Gmail that echoes the token and redirects to it, a thrown fetch: the token is in no log line, no answer and
  no error, and goes out only in `authorization` to the Gmail base) and
  `server/test/assistant/mail-relay.test.ts:135,159,178,356` (the turn and the body never hold it; it is not carried
  between steps).
- Test (run here): the local server on port 4173 against the Google stand-in on 4399, with a stand-in token that was
  never printed. After the reply walk, the forgeries of statement 5, seven assistant turns in five stand-in modes and
  a relayed turn: the token is in none of the answers, in 0 lines of the server's log and 0 lines of the stand-in's
  log; `x-ace-mail` is in 0 lines of the server's log; the signed turn, unpacked, does not hold it.
- Vercel (read of https://vercel.com/docs/logs/runtime): a request's entry holds the method, the path, the time, the
  status, the host, a request id, the user agent, the search parameters, the region, cache and function details, the
  outgoing requests and the function's own log lines. No request header other than the user agent and no body. The
  token is never in a path or a query on either leg (the stand-in counts `token_in_url`: 0). The outgoing requests may
  show the Gmail addresses the server called, which hold thread and message ids and up to six search words
  (`server/lib/mail/query.ts:7-19`), not the token. What the production log really shows is P23.

### 3. The server can make only the six Gmail calls, to one fixed host on Supabase: **holds**

- Read: the mail code has one `fetch` (`server/lib/mail/gmail.ts:137`), to `{base}/gmail/v1/users/me/{path}`, with
  `redirect: 'manual'`. The base is `https://gmail.googleapis.com` unless the store is the memory store and
  `ACE_GMAIL_BASE` is `http://127.0.0.1:<port>` (`gmail.ts:7-14`); a memory store refuses to serve in production
  (`server/lib/http.ts:74`). The six functions under it are the only callers (`gmail.ts:259-300`): `profile`,
  `threads?q=`, `threads/{id}`, `messages/{id}`, `drafts`, `drafts/send`. Ids are checked against a pattern before
  they enter a path (`gmail.ts:24-25`, `checkId`), and the query is built with `URLSearchParams`, so nothing a model
  or a mail writes can name another path.
- Test: `server/test/mail/who-may-send.test.ts:54-75` (one fetch, one address, exactly the six calls and no call
  written another way) and `server/test/mail/gmail.test.ts:194-219`. On the stand-in after the whole walk here:
  `forbidden_calls` 0, `direct_sends` 0.

### 4. A mail leaves only through the sheet's Send: one tap, one draft, one send, the text on screen; no model tool, op, voice command, intent, retry or background path reaches `mail/send`: **holds**

- Phone (read): `mailSend` is called in one place, the private `sendDraft` of the sheet's model
  (`ios/ACE/Mail/MailReplyModel.swift:302-307`). It is reached from `makeDraft` with the draft just made for a tap on
  Send (`:276-296`) and from `send()` for "Try again" on a draft this model holds (`:231-243`); every entry starts
  with a guard on the phase, and the phase is set before the first `await`. `send()` and `save()` are called only by
  the sheet's two buttons (`ios/ACE/Mail/MailReplySheet.swift:187-188`), and the model is made only by the sheet
  (`MailReplySheet.swift:18`). A tap on the card only opens the sheet (`ios/ACE/App/AppModel.swift:239-242`). The text
  sent is the editor's text, locked when he taps (`MailReplyModel.swift:270-280`).
- Phone (read), the other ways in: a reply card is not a voice button (`ios/ACEKit/Sources/ACEKit/Button.swift:86-89`,
  checked at `ios/ACE/Screens/Voice/VoiceModeModel.swift:194`); `ActionRunner` hands a `mailReply` back and makes no
  call (`ios/ACEKit/Sources/ACEKit/ActionRunner.swift:81-82,104-105`); the intents call `action` and `state` only and
  lend no token; the widgets and the share extension make no call (statement 9); the links into the app are `voice`,
  `open` and `shortcut`; there is no background task. A failed send is never repeated by the app or the server: "Try
  again" is his tap and sends the same draft with the same ticket.
- Test: `MailReplyModelTests` (11 tests, `39eca1f`): two taps while the draft call is held make one draft and one send
  (`:183`); Send then Save, the same (`:225`); with sending off there is no send; Try again after `busy`, unreachable
  and `auth` repeats the same draft id and ticket four times and makes no second draft (`:256`); an unknown outcome
  followed by `mail_gone` records the card as sent (`:291`); the sheet closed and opened again during a send is the
  same model, with no second read, draft or send (`:344`); `mail_blocked` and `mail_cannot_reply` offer no Try again
  (`:521`, build-log note 36). With `await Task.yield()` planted before the phase change in `send()`, the first two
  fail with two drafts and two sends.
- Where that test lives (point 11 of the brief): the app has no unit-test target, so the package's tests compile the
  two app files through symbolic links (`ios/ACEKit/Tests/ACEKitTests/AppSources/`) beside a stub `AppModel`. The
  other places it could live are a hosted unit-test target in `ios/project.yml` (it runs only on a simulator and
  starts the app) or the model moved into ACEKit (a refactor of `ios/ACE/Mail`). If the links are not wanted, the
  commit reverts cleanly.
- Server (read): `sendDraft` has one caller, `server/app/api/mail/send/route.ts:22`, after the session, the turn
  secret, `ACE_MAIL_SEND`, the header and the ticket (`:16-21`). The assistant reaches Gmail through an interface with
  `inbox`, `read`, `resolve` and `health` (`server/lib/assistant/live.ts:125-130`); `mail_reply` reads the thread and
  draws a card (`live.ts:418-440`). No tool, op, relay step, connector call, cron route or stored turn names the send,
  a draft or a ticket.
- Test: `server/test/mail/who-may-send.test.ts:23-52` (with a second caller planted in `lib/assistant/tools.ts`, two
  of its tests fail) and `server/test/mail/routes.test.ts:68,173` (two send calls send one mail; `ACE_MAIL_SEND=off`
  answers `mail_send_off` before any Gmail call). Run here: thread, draft, send on the stand-in gives 1 draft and 1
  mail sent.
- Notes. The draft is sent as Gmail holds it: the ticket is bound to the draft's id, not its text (O30). When this
  review was written, a card was live again with no caution after the app was closed during a send (O23). Fixed in
  `911c0bd`: the card's id is kept on the device (`ace.mail.unsure`) from just before `mailSend` is called until an
  answer settles it, and a card on that list opens its sheet with the caution, also after a restart
  (`ios/ACE/Mail/MailReplyModel.swift:150,302-332,345-350`, `ios/ACE/Mail/MailSentStore.swift:35-55`). The fix adds
  no call of `mailSend` and no state. Test: six more tests in `MailReplyModelTests.swift:385-516`; the two restart
  cases fail on the code before the fix. One UI test, `ios/ACEUITests/MailReplyTests.swift:275`, was written and
  compiled but not run here (`6efb390`). One real send is P25.

### 5. A repeated or forged `send` cannot send twice, send another user's draft, or send a draft ACE did not make: **holds**

- Read: the ticket is `v1.{issued_ms}.{mac}`, an HMAC-SHA256 under the turn secret over `mail-send`, the user id, the
  draft id and the time; it is compared in constant time, in its one spelling, before its age is looked at, and lasts
  10 minutes (`server/lib/mail/ticket.ts:40-70`). Only the draft route signs one, for the draft it has just made for
  that user (`server/app/api/mail/draft/route.ts:20-21`). A draft made elsewhere has no ticket. With the Supabase
  store and no `ACE_TURN_SECRET`, draft and send answer 503 (`ticket.ts:23-33`). The server sends once and never
  repeats (`server/lib/mail/gmail.ts:298-300`); Gmail deletes a draft when it sends it, so the same request again is
  `mail_gone`.
- Test: `server/test/mail/ticket.test.ts:63-128` (another user, another draft, every changed byte of the mac, a
  changed time, 11 minutes, another secret, another spelling) and `server/test/mail/routes.test.ts:68,185`.
- Test (run here, on the stand-in): a made-up ticket of the right form, one draft's ticket with another draft's id and
  the reverse, and a ticket whose time was moved by 1 ms each answer 400 "That send is not valid." and reach Gmail
  with nothing; extra fields beside a good ticket are dropped and only `{id}` reaches Gmail; a second and a third send
  of a sent draft answer 409 `mail_gone` and the count of mails sent stays 1; no header is 409 `mail_not_connected`;
  no session is 401; `GET` is 405.
- Not shown: two sends of one draft at the same instant. The stand-in answers one 200 and one `mail_gone`; Google's
  pages do not say what Gmail answers (`docs/GMAIL.md:155`). The app cannot do it (statement 4), so it would take his
  session, his Google token and a good ticket, and the holder of those can send mail as him anyway.

### 6. The recipient is always worked out by the server from the thread, and a changed thread stops the draft: **holds**

- Read: the draft request has four fields, `thread_id`, `basis`, `body`, `all`
  (`server/lib/contract/endpoints.ts:222-227`); the reply tool has two, `thread_id` and `text`
  (`server/lib/assistant/tools.ts:242-253`). `draft` reads the thread and his own address again, takes To and Cc from
  the thread's last message that is not a draft, refuses with `mail_moved` when that message is no longer `basis`, and
  only then builds the mail (`server/lib/mail/reply.ts:42-53,104-129,142-152`). The mail's headers are To, Cc (only
  with `all`), Subject, In-Reply-To and References (`server/lib/mail/mime.ts:58-83`): no Bcc, no From. An address must
  pass the strict pattern, and an address, a subject or a message id with a line break is refused
  (`mime.ts:4-8,61-67`), so a header of the thread cannot add a recipient.
- Build-log note 33 (read): when the thread's last message is his own, the reply goes to the To of that mail
  (`reply.ts:44`). That is 4.21 as written, and the sheet shows the address before he sends.
- Test: `server/test/mail/routes.test.ts:105,165` and `server/test/mail/reply.test.ts`. Run here: a draft with a stale
  `basis` answers `mail_moved` and makes no draft.
- Notes. A mail with a `Reply-To` is answered to that address, as every mail program does; the sheet shows it in full
  but does not say that it differs from the sender's (O31). `to` is one line of at most 320 characters; past that the
  sheet shows "and N more".

### 7. No address, phone number, tax id, link or one-time code reaches a model on either provider (tool results, request bodies, turn notes, stored messages), including through display names, subjects and file names: **fixed in 6a373c8**

- Read: everything a model gets from Gmail passes `maskText` before it is cut: the subject and the snippet of the list
  (`server/lib/mail/reader.ts:74,90`), the sender's name (`reader.ts:78,88`, `server/lib/mail/address.ts:122-128`),
  the body (`reader.ts:202`), the card's name and subject (`server/lib/assistant/live.ts:427-437`). File names never
  leave the reader: a mail carries only the count of its attachments (`reader.ts:166-177`). A shared text is masked
  line by line and its title on its own (`server/lib/mail/shared.ts:20-22,50-60,68-75`). The same tool results feed
  both providers, and the relay's notes hold the masked card and the note line only
  (`server/lib/assistant/relay.ts:103-132`).
- The defect and its fix: row 2 above.
- Test: `server/test/mail/mask.test.ts` (187), `server/test/mail/reader.test.ts`,
  `server/test/assistant/mail.test.ts`, `server/test/assistant/mail-relay.test.ts:159,186,194` and
  `server/test/assistant/shared-relay.test.ts:126,210,312` (the OpenAI stand-in never saw the number).
- Test (run here): "What mail is waiting?" and a reply on the local server: no `@` in any answer or stored message;
  the card reads "Reply to: No name" with a masked subject. A shared chat whose sender is `+91 98123 45678` written
  with U+202A, no-break spaces and U+202C, and whose lines hold a number and an address: the 20 stored messages hold
  neither, and the model's request body on the relay holds neither. Its block reads
  `<shared from="whatsapp" title="[number]">`,
  `8 Dec 09:22 [number]: Invoice 0042 is still open, call me on [number]`, `8 Dec 09:23 Ravi: ok, mail [email]`,
  `</shared>`, with one opening and one closing tag in the body. (The digits `98123` do appear in the state the phone
  gets: the WhatsApp link of a seeded hand-off, which is his own data and is not in the model's request.)
- The limits 4.23 accepts stay: digits of another script, an address or a number spelled in words, 8 or 9 plain
  digits. A line longer than 8,000 characters that is cut beside an unseen mark could keep half a number; nothing was
  changed for it.
- Outside this stage: the desk's own mask (`server/lib/desk/model.ts:25,51`) has the same gap for a dash and an unseen
  mark (O32).

### 8. The fence: after outside text, nothing but the allowed tools runs and no dropped button is drawn, on both providers and across relay steps; a forged `</shared>` cannot close the block: **holds**

- Read: every tool call of every provider goes through `runTool`, which asks the fence first
  (`server/lib/assistant/live.ts:511-522`). In an outside turn the fence refuses nine tools by name and lets
  `add_item` (six times), `find_items` and the three mail tools (four calls) through (`live.ts:340-378`); a name that
  is not a declared tool is `unknown_tool`. A turn is outside from the moment mail data comes back (`live.ts:381-385`)
  or from its start when it carries shared text (`live.ts:668`, `relay.ts:324-325,360`, `stub.ts:98`). On the relay
  the flag, the counts and the filed ids ride in the signed notes (`relay.ts:103-127,483,501`), so a later step starts
  where the last one stopped and a changed note is not a turn.
- Read: buttons are filtered in one function for both providers: in an outside turn only `navigate` buttons and `op`
  buttons on an item filed in that turn are drawn (`server/lib/assistant/reply.ts:93-97`, called at `live.ts:751-757`
  and `relay.ts:457-463`). The phone draws what the server sends.
- Read: the shared block is written by the server with every `<` and `>` of the title and the text turned into `‹` and
  `›` (`server/lib/mail/shared.ts:14,72`), and its source is one of two fixed words
  (`server/lib/contract/endpoints.ts:52`). Earlier messages are replayed with the same change and without the shared
  title (`server/lib/assistant/prompt.ts:204-229`, patch `21c3e89`), and item titles cannot close the state block.
- Test: `server/test/assistant/mail-fence.test.ts` (43, rule by rule; `f815da6` adds that the nine and the five are
  the whole tool list, which fails with a fifteenth tool planted), `server/test/assistant/mail-relay.test.ts:237-334`
  (each rule across steps; changed notes are refused), `server/test/assistant/shared.test.ts:184`,
  `server/test/assistant/shared-relay.test.ts:135,161-218`, `server/test/assistant/history-replay.test.ts` and
  `server/test/assistant/state-forge.test.ts`.
- A replayed step runs its calls again from the same signed counts, so the fence holds and the caps count per replay.
  Only the session holder can replay (O19).
- What the patch does not cover (build-log notes 11 and 16): the words of an outside turn outlive it (O25).

### 9. The share extension holds no credential and makes no call; chat text leaves the inbox file once sent: **holds**

- Read: `ios/ACEShare/ShareViewController.swift` imports ACEKit, Observation, SwiftUI, UIKit and
  UniformTypeIdentifiers. It reads the shared file memory-mapped (`:186`), decides what it is with pure code
  (`ShareOffer`, `ShareText`, `WhatsAppExport`, `ZipEntryReader`, which checks every offset and caps the unpacked size
  at 5 MB) and appends one line to the inbox (`:127,140,142`). It has no `URLSession`, no Keychain call, no
  `UserDefaults` and no pasteboard. Its one entitlement is the App Group (`ios/ACEShare/ACEShare.entitlements`).
- Test (the Release build): `nm -u` on both extension binaries shows no reference to the `NSURLSession` class, no
  session selector, no `SecItem` call, no `NSUserDefaults` and no pasteboard. It does show
  `URLSession.data(for:delegate:)` and the `URLRequest` setters: that is `LiveAPI`'s code inside the static ACEKit
  library, which neither extension can reach (`LiveAPI` is made only at `ios/ACE/App/AppModel.swift:110` and
  `ios/ACE/Intents/ACEIntents.swift:109`, both in the app). Whether a smaller product is worth it: O29.
- Read, the file's life: the app renames `inbox.jsonl` away under the lock, reads it and deletes it
  (`ios/ACEKit/Sources/ACEKit/ShareInbox.swift:135-157`), so the text is in memory only while its turn runs
  (`ios/ACE/Intents/AppHooks.swift:58-74,102-112`). After a turn that got through nothing is written back. After a
  failed turn the entry is appended back with its own date. At most 5 chats wait (`ShareInbox.swift:87-131`) and one
  older than 7 days is dropped at the next drain (`:158-159`).
- Build-log notes 38 and 41, weighed under "Build-log notes" below; what waits in the file while ACE is not opened:
  O26.

### 10. Release builds read no launch argument and contain no stand-in address: **holds**

- Read: every switch of Stage 8 is parsed inside `#if DEBUG`: `-ACEMailAccessToken`
  (`ios/ACE/App/LaunchOptions.swift:64-66`), `-ACEMailSentReset` (`ios/ACE/Mail/MailSentStore.swift:67-72`),
  `-ACEGoogleBaseURL` and `-ACEGoogleClientID` (`ios/ACE/Mail/MailSession.swift:21-28`), `-ACEGoogleKeychainReset`
  (`MailSession.swift:33-35,85-87`), `-ACEDeviceGmailApp` (`ios/ACE/Device/FakeDevice.swift:1,26`), `-ACEShareSeed`
  and `-ACEShareChatSeed` (`ios/ACE/Intents/AppHooks.swift:174-191`), `-ACEDeviceWrittenReset`
  (`ios/ACE/Device/DeviceWrittenStore.swift:13-16`). The Release branch of `LaunchOptions.current` empties the
  launch-argument domain first and parses an empty list (`LaunchOptions.swift:36-43`); the drop replaces the whole
  domain, so it covers the new keys `ace.mail.sent`, `ace.mail.unsure` (O23's fix) and `ace.device.written` like any
  other (Stage 7's fix 1).
- Test: a Release build for the simulator, made after fix 1 (`** BUILD SUCCEEDED **`). `strings` on the app binary
  finds none of the nine names above (the Info.plist key `ACEGoogleClientID` is there, with no dash), no `4399` and no
  `4391`. No object file of the app or of either extension imports `NSProcessInfo`. The loopback strings left are the
  ones Stage 7 listed: the fallback address of O21, the ChatGPT sign-in's own loopback redirect, and
  `http://localhost:9999` inside the Supabase library. The Release Info.plist has no `NSAppTransportSecurity`
  exception and one URL scheme, `ace`.
- After O23's fix (`911c0bd`, two app files) the Release build was not made again. Read: the fix names no new
  switch, and its one line about a launch argument is inside the `#if DEBUG` block that was there
  (`MailSentStore.swift:67-72`); `MailReplyModel.swift` reads no launch argument. Test: `MailSentStore.swift` compiled
  alone with `swiftc -O` and no `DEBUG` gives an object with no `ACEMailSentReset` string and no `NSProcessInfo`
  symbol (the key `ace.mail.unsure` is in it); compiled with `-D DEBUG`, both are there.
- The archive that goes on his phone gets the same search (P27).

### 11. Nothing of the mailbox is stored by ACE: **holds**

- Server (read): no migration, no table and no store method of Stage 8 holds mail (`supabase/migrations/` ends at
  `0006`). A turn stores what it always did: his message and the assistant's reply. The reply of a mail turn holds the
  assistant's own lines about the mail (masked), the source line, and the reply card: a masked name, a masked subject,
  the reply text the model wrote and the thread's id (Decision 34). A shared turn stores his words and the note line
  `[Shared: {masked title}, {n} lines]`, never the text (`server/lib/mail/shared.ts:80-81`, `relay.ts:274,328`). The
  mail routes store nothing.
- Phone (read): `UserDefaults` gains three keys: `ace.mail.sent`, the button ids of sent cards, which hold Gmail
  thread ids and a hash (`ios/ACE/Mail/MailSentStore.swift:16-33`, the last 200); `ace.mail.unsure` (O23's fix,
  `911c0bd`), the same ids for cards with a send that no answer settled (`MailSentStore.swift:18-55`, the last 50);
  and `ace.device.written`. The Keychain holds the Google record. The thread the sheet shows (`to`, `others`,
  `subject`) and the draft's id and ticket are in memory only (`ios/ACE/Mail/MailReplyModel.swift:133-135`). The app
  writes no file but the widget's snapshot and the inbox line it puts back after a failed shared turn; the pasteboard
  is used only for the connector key of Stage 6 (`ios/ACE/Settings/ConnectorSection.swift:142`); the Debug-only log
  lines of Stage 7 are unchanged and none is in the mail code.
- Test (run here): after the walk on the local server, the stored messages and the state hold no address and no number
  from a mail.
- The Keychain item (point 10 of the brief, read): one generic-password item, `com.aasish.ace.google` / `gmail`, not
  synchronised, readable after the first unlock, this device only, with no access group
  (`ios/ACE/Mail/GoogleKeychain.swift:19-49`). A backup restored to another phone and a phone-to-phone transfer do not
  carry it. It does survive deleting ACE on the same phone (O28).
- Notes. A draft he saves and a mail he sends are in his Gmail, which is the point. The host's request log may keep
  Gmail ids and search words for as long as it keeps logs (statement 2, P23).

### Build-log notes addressed to this review

| Note | Outcome |
|---|---|
| 11, 16 | O25. |
| 22 | Read: the header is written in one place and ACEKit has one network call (statement 1). Nothing to change. |
| 24 | Read, `ios/ACE/Device/DevicePerformer.swift:165-175` and `ios/ACE/Device/SystemDevice.swift:75-83,103-110`: where Apple Mail can send, its composer comes first, and `composeMail` answers true once the composer is on screen, so closing it does not fall through to the Gmail app. It answers false only when there is no window to present on; then the Gmail link and `mailto` are tried. With no composer the Gmail link is opened, `mailto` only when iOS says no app took that link, and then the sentence. The `mailto` step alone has no test (the fake opens `mailto` whenever it is not in deny mode): P28. |
| 29, 35 | Statement 10: the loopback strings left in the Release binary are explained there. |
| 33 | Read (statement 6): by design. Changing it means a rule in 4.21 for "the last message is his own" that picks the last message of someone else, and a `basis` that follows two messages. Left as it is; the sheet shows the address. |
| 34 | O23, fixed in `911c0bd`: the doubt about a send is kept on the device, so the caution survives a restart. The model held for a card and the text he locked are still in memory only: after a restart the sheet starts from the card's text. |
| 36 | Covered by a test now (`ios/ACEKit/Tests/ACEKitTests/MailReplyModelTests.swift:521`). Read: both codes end the sheet with their sentence and no Try again; `mail_cannot_reply` offers Open Gmail (`ios/ACE/Mail/MailReplyModel.swift:338-343`). |
| 38 | O27. The cost is a `tries` count on the inbox line and one sentence in Thread. |
| 41 | Weighed and kept. The other choice is to leave the entry in the file until its turn is confirmed. Then a turn that got through but whose answer was lost is sent again and files its items twice, and the chat text stays on disk longer. Losing a chat he can share again is the smaller harm. |
| 39, 40, 42 | Read; nothing to change in a review. |
| Stage 7's "For T72" | Statement 2 (the token in no log, row or signed note), statement 8 (the limits, the outside rule and the card across steps and under a replayed step), statements 9 and 10. `mail_reply` runs after the reads and the changes, with the device card (`server/lib/assistant/live.ts:527-528`), and is refused with `desk_turn` after desk data (`live.ts:365-366`). |
| Commits `bb24611`, `18cfde9` | Read only: three calendar sentences and the teardown of one UI test. Nothing of Stage 8 in them and nothing to change. |
| The brief's point 3 | `/api/ops/selftest`, the cron routes and the connector never read the header (`x-ace-mail` is read only in `server/lib/mail/header.ts:8`). The local `next dev` logs a method, a path with its query, a status and a time per request, and no header. |

### Needs production or the phone (Stage 8)

- P22. The address in the build answers itself (fix 1).
  `curl -s -o /dev/null -w '%{http_code}\n' <ACE_BASE_URL>/api/health` prints `200`. A `301`, `307` or `308` means the
  app, which no longer follows a redirect, fails on every call: put the address its `Location` header names into
  `ACE_BASE_URL`.
- P23. Vercel's log (statement 2). After one "What mail is waiting?" from the phone, open that request under Logs in
  the Vercel dashboard. Its details show no request header but the user agent. Under "Outgoing Requests" the
  `gmail.googleapis.com` lines show an address and a status and no `Authorization` value. A search of the log for
  `ya29` finds nothing. Under the team's Settings, Drains is empty.
- P24. A real WhatsApp export (fix 2). Export a chat that holds a contact who is not in his address book, share it to
  ACE, tap "Let ACE read it", open ACE. Then ask "Who wrote in that chat?". The answer says `[number]`, never digits,
  and so does the bubble's second line when the chat's title is a number. If digits show, the orchestrator needs the
  export's first lines with the digits changed: the characters between them are what matter.
- P25. One real reply (statements 4 to 6), to a mail he sent himself from another address. The sheet's To line is that
  address. After Send there is one mail in Gmail's Sent, in that thread, with the text the sheet showed; the card
  reads "Sent." and is off, also after ACE is closed and opened. Then once more with flight mode switched on right
  after the tap: the sheet says it is not sure, Gmail's Sent tells whether it went, and "Try again" never makes a
  second mail.
- P26. The switch (statement 4). With `ACE_MAIL_SEND=off` in Vercel and a redeploy, `GET <url>/api/health` shows
  `"mail":"drafts"` and the sheet has "Save draft" and no "Send". Take the variable out again afterwards.
- P27. The archive that goes on his phone (statement 10): `strings -a -arch all` on `ACE.app/ACE`,
  `PlugIns/ACEShare.appex/ACEShare` and `PlugIns/ACEWidgets.appex/ACEWidgets`, searched for `-ACEMail`, `-ACEGoogle`,
  `-ACEDeviceGmailApp`, `-ACEShare`, `-ACEDeviceWritten`, `4399` and `4391`: no hit.
- P28. The mail card on his phone (note 24). With an account in Apple Mail, a mail card opens Apple's composer. With
  no account in Apple Mail and the Gmail app installed, Gmail's compose screen opens with the subject and the text.
  With neither, the sentence shows under the card.
- P29. Disconnect (statements 1 and 11). After "Disconnect" in Settings, ACE is gone from his Google Account under
  Security, "Your connections to third-party apps and services". After a restart of the phone, Gmail is still
  connected without a sign-in.
- P30. `ACE_TURN_SECRET` (P21) also signs the send ticket: with it missing, draft and send answer 503. Name and length
  only.

### Open findings (Stage 8)

Not fixed here: each changes a contract shape or the plan, or needs a decision. O23 was fixed after this review was
merged, at the orchestrator's word; its row says how.

| # | Severity | Where | What goes wrong | Proposed fix | Who decides |
|---|---|---|---|---|---|
| O23 | Medium; fixed in `911c0bd` | `ios/ACE/Mail/MailReplyModel.swift:150,302-332,345-350`, `ios/ACE/Mail/MailSentStore.swift:18-19,35-55,67-72` | As reviewed: what the sheet's model remembered about a send was in memory only (note 34). If ACE was closed or stopped between his tap on Send and the answer, or after "Not sure it went", the card was live again on the next start with nothing said. A tap opened a fresh sheet and made a new draft, and Send then sent a second mail though the first may have gone. The server cannot tell: it is a new draft with a new ticket. | Fixed as proposed. A second list beside `ace.mail.sent`, `ace.mail.unsure` (button ids, the last 50). The id is written just before `mailSend` is called. Success, and `mail_gone` after an unknown outcome, move it to `ace.mail.sent`. An answer that says the draft was not sent takes it off, unless an earlier try of that card is still in doubt. No answer and `mail_unreachable` leave it. A card on the list opens its sheet as a cautioned card already did within one app run: "An earlier try may have gone out. Check Sent in Gmail before sending again." above its buttons, with Send still possible; "Open Gmail" is offered where it was, on the ended sheet. `-ACEMailSentReset` (Debug only) clears both lists. Tests: `MailReplyModelTests.swift:385-516`, and one UI test, `ios/ACEUITests/MailReplyTests.swift:275` (`6efb390`), compiled and not run here. Still in memory only: the model held for a card and the text he locked. | Done. The orchestrator runs the UI test; 4.26 needs the PLAN PATCH under Hand-offs |
| O24 | Low | `ios/ACE/Mail/MailSentStore.swift:21-33`, `ios/ACE/Screens/Thread/MessageViews.swift:340-341,349-357` | "Sent." is kept by button id alone, and the id is `mail:reply:{thread_id}:{hash of the text}`. A later card for the same thread with the same words (a second "Thanks, received.") is drawn off with "Sent." though it was never sent. Nothing is sent wrongly; he cannot send that reply from ACE. | Keep the message id with the button id, as `ace.device.written` does. Changes 4.26. | Orchestrator |
| O25 | Low | `server/lib/assistant/prompt.ts:204-244`, `server/lib/assistant/live.ts:363-378` | The fence lasts for the turn that read outside text (notes 11 and 16). Two things outlive it. The assistant's reply, written from the masked mail or chat, is stored and replayed in later turns as ACE's own earlier words. And an item filed in that turn carries a title written from that text and stands in the state of every later turn. Later turns are not outside, so the change tools, the desk and the device card are open, and only the prompt stands between a sentence planted in a mail and a changed list. The replay patch `21c3e89` stops forged tags and drops the shared title; it does not judge words. No later turn can send a mail: that needs the sheet and his tap, and the recipient is the thread's own. | One decision with O4 and O16, for the desk, mail and shared text together: either replay the reply of an outside turn as a short placeholder ("[An answer about mail.]"), or keep the fence for the next turn as well. Both cost "remind me about that" right after a mail answer. | The owner |
| O26 | Low | `ios/ACEKit/Sources/ACEKit/ShareInbox.swift:135-160`, `ios/ACE/Intents/AppHooks.swift:42-49,152-170` | A chat he let ACE read waits in `inbox.jsonl` in the App Group until a signed-in ACE loads. The 7-day limit is applied only then (the plan's T62 block says "on drain"), so a chat shared and not followed by an open of ACE stays in the file, and in the phone's backups, for as long as that lasts. Signing out removes the widget's snapshot and leaves the inbox. | Drop shared entries older than 7 days on every append as well, and drop the shared entries (not the plain items) when he signs out. About 15 lines in `ShareInbox.swift` and `AppHooks.swift`, two package tests, one line in 4.26. | Orchestrator |
| O27 | Note | `ios/ACE/Intents/AppHooks.swift:102-112` | A shared turn that fails is put back and tried on every load for 7 days (note 38); his bubble appears and goes each time. A turn the server finished but whose answer did not arrive also counts as failed, so the next load sends the chat again and files its items a second time. Nothing leaves that he did not share. | A `tries` count on the inbox line. After the third failure drop the entry and say in Thread "ACE could not read the chat you shared. Share it again." Changes the inbox line of 4.26. | Orchestrator |
| O28 | Note | `ios/ACE/Mail/GoogleKeychain.swift:25-49`, `ios/ACE/ChatGPT/ChatGPTKeychain.swift` | iOS keeps a Keychain item when its app is deleted. Deleting ACE without "Disconnect" leaves the Google refresh token (and the ChatGPT tokens) on the phone and alive at Google, and an ACE installed again finds them and is connected with no sign-in. No other app can read them. | On the first launch after an install (a flag in `UserDefaults`, which goes with the app), delete both records and revoke them, best effort. One new key. Until then the setup guide says to disconnect before deleting (hand-off). | Orchestrator |
| O29 | Note | `ios/project.yml` (ACEShare, ACEWidgets) | Both extensions link the whole of ACEKit, so the code of `LiveAPI` and of the ChatGPT id-token check is inside their binaries, unreachable. "Makes no call" rests on reading every path and on the missing `NSURLSession` class reference (statement 9), not on the linker. | A second library product with the share and widget files only (`ShareInbox`, `ShareOffer`, `ShareText`, `SharedText`, `WhatsAppExport`, `ZipEntryReader`, `WidgetSnapshot`, the design tokens), linked by the extensions in place of ACEKit; then `nm -u` shows no `URLSession` symbol at all. It moves about eight files and touches `project.yml` and `Package.swift`. Not needed before publishing. | Orchestrator |
| O30 | Note | `server/lib/mail/ticket.ts:40-41`, `server/lib/mail/gmail.ts:298-300` | The ticket is bound to the draft's id, not to its text. A draft changed in Gmail between ACE's draft call and its send (seconds; up to 10 minutes with "Try again") goes out as Gmail holds it, not as the sheet showed it. It takes someone or something else with write access to his mailbox in that window. | Accept. Closing it needs a seventh Gmail call (`drafts.get`) before the send and a hash of the mail in the ticket, which changes 4.19 and 4.21. | Orchestrator |
| O31 | Note | `server/lib/mail/reply.ts:44-48,56-61` | A mail with a `Reply-To` is answered to that address (4.21), and the card in Thread shows only a masked name. The sheet shows the address in full, with the name the sender chose for it, and nothing says that it is not the address the mail came from: the usual trick of a forged invoice. He reads the To line before he sends. | A field on the answer of `mail/thread`, true when To is not the sender's own address, and one line in the sheet: "This reply goes to a different address than the sender's." Changes 4.21 and 4.26. | Orchestrator |
| O32 | Low | `server/lib/desk/model.ts:25,51` | Outside this stage: the desk's mask has the gap that fix 2 closed for mail. A phone number in a desk task or note written with a typographic dash, a non-breaking hyphen or an unseen mark between its groups (`98123–45678`) reaches the model unmasked. Shown with a probe on this branch; a no-break space is already read as a space there. | Run the mail mask's fold on the line before the desk's patterns, with the vectors of `server/test/mail/mask.test.ts:183` on. Two files and a test. The fold also shows `10–12 Dec` as `10-12 Dec` on a desk card; decide whether that is wanted there. | Orchestrator |

### Hand-offs

Files other builders hold; nothing was changed in them. The plan lines are for the orchestrator.

- PLAN PATCH: 4.23 gains a step between the cut and the link rule. "Fold: every horizontal white space other than
  U+0020 (tab, U+00A0, U+1680, U+2000 to U+200A, U+202F, U+205F, U+3000) becomes a space. A run of marks that draw
  nothing (U+00AD, U+200B to U+200F, U+202A to U+202E, U+2060 to U+2064, U+2066 to U+2069, U+FEFF) is dropped when a
  digit or `)` stands before it or a digit, `+` or `(` after it. A dash (U+2010 to U+2015, U+2212, U+FE58, U+FE63,
  U+FF0D) becomes `-` when it stands inside a number: right after a digit or `)` with a digit after it (one space, dot
  or bracket may come between), or after a digit and one space, dot or bracket with a digit or `(` right after it."
  No existing vector changes; the new ones are in `server/test/mail/mask.test.ts:183` on.
- PLAN PATCH: 4.26, the phone's client: "The app never follows a redirect from the ACE server. A 3xx answer is an
  error with the code `server_error` and its status."
- PLAN PATCH: 4.26, the reply sheet, after the sentence on `ace.mail.sent` (O23's fix): "A card with a send whose
  outcome is not known is remembered by its button id as well (UserDefaults `ace.mail.unsure`, the last 50). The id
  is written just before the send is asked for. Success, and `mail_gone` after an unknown outcome, move it to
  `ace.mail.sent`. An answer that says the draft was not sent takes it out, unless an earlier try of that card is
  still in doubt. No answer and `mail_unreachable` leave it. A card on the list opens its sheet with 'An earlier try
  may have gone out. Check Sent in Gmail before sending again.' above its buttons, also after ACE was closed.
  `-ACEMailSentReset` (Debug only) clears both lists."
- PLAN PATCH: KIT-OK now compiles two app files, `ios/ACE/Mail/MailReplyModel.swift` and
  `ios/ACE/Mail/MailSentStore.swift`, through symbolic links in `ios/ACEKit/Tests/ACEKitTests/AppSources/`. A change
  to what they need from `AppModel` has to be followed in the stub at the top of `MailReplyModelTests.swift`.
- HAND-OFF: `docs/DEPLOY.md`, where the production address is checked, add: "The address in `ACE_BASE_URL` must answer
  itself: `curl -s -o /dev/null -w '%{http_code}\n' <address>/api/health` prints `200`. The app does not follow
  redirects, so an address that answers 301, 307 or 308 (a bare domain that forwards to `www`, `http` in place of
  `https`) fails on every call."
- HAND-OFF: `docs/SETUP.md`, the Gmail part, add: "Before you delete ACE from the phone, open Settings in ACE and tap
  Disconnect under Gmail. iOS keeps a deleted app's sign-in, and Google would go on listing ACE under your
  connections." (O28)
- HAND-OFF: `docs/SETUP.md`, the Share to ACE part, add: "A chat you shared waits on the phone until you open ACE.
  Open ACE soon after sharing." (O26)
- HAND-OFF: `ios/ACEUITests/ShareChatTests.swift` (or `StageEightTests.swift`, whichever holds the live shared-chat
  case by then): a second case of `testSharedChatIsReadOnce` (`ShareChatTests.swift:41`) whose seed is
  `\u{202A}+91\u{00A0}98123\u{00A0}45678\u{202C}|8 Dec 09:22 \u{202A}+91\u{00A0}98123\u{00A0}45678\u{202C}: Invoice 0042 is still open\\n8 Dec 09:23 Ravi: ok`
  and whose note is `[Shared: [number], 2 lines]`, with the same assertions (the note is in Thread, no text on the
  screen holds `98123`, "Filed."). It covers fix 2 from the share seed to the stored message. Not added here: it
  cannot be run without a simulator, and whether a launch argument carries those characters has to be seen there.

### Commands run (Stage 8)

| Command | Result |
|---|---|
| `cd server && pnpm vitest run` | `Test Files  66 passed (66)`, `Tests  1593 passed (1593)` |
| `cd server && pnpm tsc --noEmit` | exit 0 |
| `cd server && pnpm next build` | `Compiled successfully`, 24 API routes listed (the three under `/api/mail` among them), exit 0 |
| `sh scripts/sync-fixtures.sh && swift test --package-path ios/ACEKit` | `Test run with 490 tests in 35 suites passed` and `Executed 75 tests, with 0 failures` (12 of the 490 are new: 1 in `LiveAPITests`, 11 in `MailReplyModelTests`) |
| The same, after O23's fix (`911c0bd`) | `Test run with 496 tests in 35 suites passed` and `Executed 75 tests, with 0 failures` (6 more in `MailReplyModelTests`) |
| `cd ios && xcodegen generate --quiet && xcodebuild build-for-testing -project ACE.xcodeproj -scheme ACE -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO`, after `6efb390` | `** TEST BUILD SUCCEEDED **` (the app and the UI tests compile; nothing was run) |
| `cd ios && xcodegen generate --quiet && xcodebuild build -project ACE.xcodeproj -scheme ACE -configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO` | `** BUILD SUCCEEDED **`, made after fix 1; no file the app is built from changed between it and the review's commit (`git diff --stat 5b81395 855e91f -- ios/ACE ios/ACEKit/Sources ios/ACEShare ios/ACEWidgets ios/project.yml ios/Config` is empty). O23's fix came later and the build was not made again (statement 10). No simulator was booted. |
| `swiftc -O -parse-as-library -target arm64-apple-macos14 -emit-object ios/ACE/Mail/MailSentStore.swift`, then `strings -a` and `nm -u` on the object; the same with `-D DEBUG -Onone` (after `911c0bd`) | Without `DEBUG`: no `ACEMailSentReset`, no `NSProcessInfo`; `ace.mail.unsure` is there. With `DEBUG`: both are there. |
| `strings -a -arch all` on the Release app; `nm -u -arch arm64` on the two extension binaries and on the app's object files | Statements 9 and 10. |
| Two local listeners and a small program using the real `LiveAPI` (fix 1) | Before: the second listener received `x-ace-mail` and the body, not the bearer. After: it received nothing and the call ended as `server_error` with the 3xx status. |
| `PORT=4399 node scripts/google-standin.mjs` and `ACE_PORT=4173 ACE_GMAIL_BASE=http://127.0.0.1:4399 sh scripts/dev.sh`, then `curl` | The walks of statements 2, 4, 5, 6 and 7. Stand-in counts at the end of the reply walk: 1 draft, 1 mail sent, `direct_sends` 0, `forbidden_calls` 0, `token_in_url` 0. Both stopped by port afterwards; the token file was deleted. |
| The new tests against the old code | Fix 1: `redirectRefused` fails (two hosts reached). Fix 2: 24 mask cases fail. Fix 3: with one run held for 400 ms the old checks fail. `MailReplyModelTests`: with `await Task.yield()` planted in `send()`, `doubleTap` and `sendThenSave` fail. `f815da6`: fails with a fifteenth tool planted. `7a33d07`: two tests fail with a second caller of `sendDraft` planted. Each planted change was taken out again. O23: with the two app files as they were before `911c0bd` (and the new names `isUnsure`, `markUnsure`, `unsureKey` and `unsure` supplied by a file that does nothing, removed again), `unsureThenRelaunched` and `closedDuringSend` fail: nothing is on the device and the next sheet has no caution. |

Seen once: `server/test/store/contract.test.ts` ("can run twice on the same user and store") failed in one full run
while the Mac was busy, passed alone and in every full run after it. Its cause was not looked into.

The UI suite was not run here. One UI test was added with O23's fix (`MailReplyTests.testCautionSurvivesClosingACE`,
`6efb390`); it was compiled and not run. The orchestrator runs UI-ALL. Fix 1 is under every call of
every class that talks to the local server (the ones that read `TEST_RUNNER_ACE_LIVE_URL`: `LiveLocalTests`,
`MailReplyTests`, `MailConnectTests`, `ShareChatTests`, `DeviceNoteTests`, `ChatGPTTests`, `ControlsTests`,
`VoiceModeTests`, `StageSevenTests`, and T71's `StageEightTests`); the local server answered no redirect in the walks
here. Fix 2 changes what the stub and the model read of a shared chat, so `ShareChatTests` and the shared-chat cases
of `StageEightTests` are the ones to watch.
