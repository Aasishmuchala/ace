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
