# ACE — Stage 7: ChatGPT plan, voice, iPhone controls

Plan date: 2026-12-08. Continues `.router/PLAN.md` (tasks T1 to T38, Decisions 1 to 19, contract section 4). Task numbers start at T39. Builders receive their own task block, the section "Contract changes" below, and section 4 of `PLAN.md`.

His request, in his words: "i need chatgpt login and AI with voice working on this so it does work for me, it must have iphone controls as well being able to connect to other iphone apps and working". He has confirmed the first part: the assistant must run on his own ChatGPT plan, through his own sign-in. That is a required outcome of this stage.

---

## 1. Summary (one screen)

| Part | What he can do at the end | Tasks |
|---|---|---|
| A. ChatGPT plan | Settings, "Continue with ChatGPT", sign in once in the browser sheet. The thread then answers on his ChatGPT plan. No model key is created or pasted anywhere. The Claude path stays as a switch. | T39, T43, T44, T48 |
| B. Voice | Tap Talk (or say "Ask ACE"). He speaks, ACE files or answers, and speaks the reply. He can cut in while it speaks. Works with any assistant, including the local stub. | T41, T46 |
| C. Other apps | "Remind me to call the bank at four" gives a card with one button. Reminders and Calendar are written on his tap (or his spoken "Add reminder"). Mail, Messages, WhatsApp, Phone, Maps and his own Shortcuts open with everything filled in; he presses send himself. | T40, T45, T49, T50 |
| D. iPhone controls | Siri phrases, the Action Button, a Control Center control that opens ACE listening, a widget with today's three, and Share to ACE from any app. | T45, T51 |
| E. Less setup | He makes his account inside the app. The database refuses a second owner. The server works with no secret key for the core app. | T42, T47 |
| F. Proof and release | Cross-feature checks on the simulator, a final review, the server published. | T52, T53, T54 |

Counts: 17 scheduled tasks. 1 is his (T55). 16 are built by agents: 4 routine (sonnet), 11 needing judgment (opus), 1 final review (fable). Two more (T56, T57) are built only if the ChatGPT route fails in a named way.

---

## 2. Decisions (continuing the numbering of PLAN.md)

20. **The assistant runs on his ChatGPT plan by phone relay.** The server builds every model request and runs every tool. The phone forwards the request to OpenAI with its own token and hands the model's answer back to the server. Why: the token never leaves the phone, and every rule, mask and cap stays in one place on the server (Decisions 1, 17). Rejected: (a) the loop on the phone (tools, masks and reply rules would exist twice, in Swift and TypeScript); (b) the phone sends its token to the server with each request (the token would cross and sit in a hosted server, which is the case OpenAI's plan-usage docs do not cover); (c) the token stored on the server (same, and worse).
21. **Sign-in uses OpenAI's documented plan-usage flow, run inside the app.** First-time registration with `client_id=dynamic_agent_client`, PKCE, a callback on `http://127.0.0.1:<port>/auth/callback` served by a small listener inside the app while the system sign-in sheet is open. Rejected: the registered "Sign in with ChatGPT" identity client (offered only to selected commercial partners; testers must belong to the registering organisation); reusing another product's client (unsanctioned; never built); ChatGPT's private backend (the docs forbid it; never called).
22. **The provider is a switch on the phone.** "ChatGPT plan" when connected, otherwise "Server" (the Claude path of T16, unchanged, or the stub locally). One setting changes it; nothing is removed.
23. **Voice mode is on the device and does not care which assistant answers.** On-device recognition (the T22 engine), on-device speech (`AVSpeechSynthesizer`), and a turn-taking rule set in ACEKit that is a pure function. What is spoken is built in ACEKit from the reply's blocks, so no server change is needed for voice. Rejected: OpenAI Realtime speech (billed to an API key only; no route through a ChatGPT sign-in); server-made speech text (a second copy of the same strings).
24. **Device actions: the assistant proposes through one tool; the server draws the card; the phone acts on his tap.** The model never writes a button. The server builds the rows and the button label from the validated arguments, so a label cannot say one thing and do another. The standing rule holds: the assistant never sends, deletes or pays. Reminders and Calendar are written only by a tap on a button that names the write (or his spoken words of that label in voice mode). Anything that reaches another person opens the other app's own composer and he presses send. Phone numbers go from the server into the action, never to the model. A Shortcut runs only if he has typed its name into ACE's list.
25. **iPhone controls are App Intents in the app, plus two small extensions.** Intents and Siri phrases need no entitlement. The widget and the Control Center control live in one widget extension; Share to ACE is a share extension. The extensions hold no token and make no network call: the widget reads a small file the app writes; the share extension appends to an inbox file the app files on its next open. Both files live in one App Group. Fallback if a free personal team cannot sign the App Group: one build setting removes it; Siri phrases, the Action Button and the control still work; the widget shows a plain "Open ACE" face and Share to ACE says it is off.
26. **He makes his own account in the app; the database allows one owner.** Email and password typed once in the app, then the link in the confirmation mail. A database trigger refuses any further account once one is confirmed, so "switch sign-ups off" stops being a step. Rejected: a verified ChatGPT identity as the ACE identity (the server would need the database secret key and its own session minting to act for him, which adds secrets instead of removing them; the ID token's claims are not documented for this use); anonymous sign-in (needs a dashboard switch, and a lost phone loses the account).
27. **With no database secret key, the server acts with his own session.** Each request then reaches the database as him, and row-level security is the lock (it was the second lock; here it is the first). The secret key is needed only for what has no user session or uses server-only tables: the Claude connector, notifications and the two daily jobs, the desk, and the self-test. Those answer "not set up yet" until he adds it. When the secret key is present the server behaves exactly as before. Consequence: review finding O3 (a signed-in session can change its own rows directly) stays as it is, because those five policies now carry the core app. O4 is tightened for device cards (T49: no device card in a turn that read the desk).

### Changes from what he was told

| Was | Now | Why |
|---|---|---|
| Create a Claude Console account and paste two keys into Vercel before first use (T18) | No key for first use. ChatGPT sign-in on the phone; the database secret key only when he wants the connector, notifications or the desk | Decisions 20, 27 |
| Create your sign-in in the Supabase dashboard and switch sign-ups off (T13 part B) | Create the account in the app; the database keeps one owner | Decision 26 |
| One sign-in | Two, once each: his ACE account, then ChatGPT | Decision 26 (rejected alternative) |
| Voice fills the composer | Voice mode also listens, answers aloud and takes the next sentence | Decision 23 |

---

## 3. What the research settled (read on 2026-12-08)

From OpenAI's pages under `developers.openai.com/siwc` and `auth.openai.com/.well-known/openid-configuration`:

- Authorize: `https://auth.openai.com/api/accounts/authorize`. Token: `https://auth.openai.com/api/accounts/oauth/token` (form-encoded, no client secret). Revoke: `https://auth.openai.com/api/accounts/oauth/revoke`. Keys: `https://auth.openai.com/.well-known/jwks.json`. Issuer `https://auth.openai.com`. ID tokens are signed RS256. PKCE S256 only.
- Authorize parameters: `client_id` (`dynamic_agent_client` the first time, then the issued `oaiapp_…` id), `agent_name_hint` (first time only), `ext_agent_host_id` (stable per device, for example `urn:uuid:…`), optional `id_token_hint` and `login_hint` on later sign-ins, `response_type=code`, `redirect_uri=http://127.0.0.1:<port>/auth/callback` (only the port may vary; `localhost` is not accepted; `/callback` does not match), `scope=openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, `resource=https://api.openai.com/v1`, `state`, `nonce`, `code_challenge_method=S256`, `code_challenge`.
- The callback carries `code`, `state`, `scope` and, on a new registration, `client_id`. `error=access_denied` means he declined. The token answer holds `id_token`, `access_token`, `refresh_token`, `token_type`, `expires_in` (3600), `scope`, `earliest_refresh_at`. Refresh tokens last 30 days and are replaced on every refresh.
- Inference: `POST https://api.openai.com/v1/responses` with the access token, `store: false`, `stream: true`. Success only on the event `response.completed`. Models: `GET https://api.openai.com/v1/models`, entries with `visibility == "list"`, field `slug`. Examples name `gpt-6.2-sol` and `gpt-6.1-sol`.
- Request rules: use `instructions` (a `system` message item is refused); omit `background`, `conversation`, `max_output_tokens`, `max_tool_calls`, `metadata`, `moderation`, `multi_agent`, `prompt`, `prompt_cache_retention`, `safety_identifier`, `temperature`, `top_logprobs`, `top_p`, `truncation`, `user`, `previous_response_id`. Function tools must be grouped in namespaces or passed through `additional_tools` input items. No audio input, no transcription, no hosted tools.
- Errors: `subscription_sharing_usage_limit_exceeded` (429), `subscription_sharing_usage_unavailable` (503), `subscription_sharing_user_not_eligible` (403), `subscription_sharing_unsupported_capability` (400, see `error.param`), `subscription_sharing_invalid_user` (401). Refresh failures: `invalid_grant`, `invalid_refresh_token`, `token_expired`, `refresh_token_expired`, `refresh_token_invalidated`, `refresh_token_reused`.
- Wording OpenAI asks for: button "Continue with ChatGPT"; settings card "Use your ChatGPT plan" with "Complete eligible AI requests in this app with usage included in your ChatGPT plan or credits balance."; indicator "Using ChatGPT plan" with a "Manage usage" link to `https://chatgpt.com/settings/usage`; a one-time notice "You're using your ChatGPT plan" with "Got it"; "Usage limit reached."
- Scope of the docs: "open-source and locally hosted apps". A paid or remotely hosted app is sent to an interest form. iOS is not mentioned anywhere in the plan-usage pages. This is the stage's largest unknown (section 9).

From the project: the hosted sign-in settings report `disable_signup: false`, `mailer_autoconfirm: false` (a confirmation mail is required), anonymous sign-in off.

Not found in the pages read, so T39 must pin them: the refresh request's exact fields; the JSON of a function tool inside a namespace, of a tool call and of a tool result; what must be sent back between tool rounds when `store` is false; whether `text.format` (a JSON schema for the reply) and `reasoning` are accepted; the ID token's claims.

---

## 4. Contract changes (additions to PLAN.md section 4; T40 copies them into `docs/CONTRACT.md`)

### 4.13 Errors, health, environment

- New error code `not_ready`, HTTP 503. Messages: "This part is not set up yet." (a route that needs the database secret key while the server runs without it) and "The assistant is not set up yet." (relay without its signing secret).
- `GET /api/health` adds `access`: `"memory"`, `"service"` (secret key present) or `"session"`; and `assistant` may be `"none"` (`ACE_ASSISTANT=live` with no `ANTHROPIC_API_KEY`). In that case `POST /api/assistant` stores his message and the fixed reply "The assistant is not connected. Connect ChatGPT in Settings." (`usage.error` `NotConnected`), with no model call.
- New settings: `ACE_TURN_SECRET` (32 random bytes as base64; made by an agent and piped straight into Vercel as a sensitive value, like `DESK_KEY_SECRET`; memory mode uses a built-in dev secret), `ACE_OPENAI_MODEL` (default `gpt-6.2-sol`). `SUPABASE_PUBLISHABLE_KEY` (already in Vercel, public) is now read by the server in session access.

### 4.14 Relay endpoints (the ChatGPT plan path)

Both need the app session; a connector key gets 401.

| Method and path | Body | Returns |
|---|---|---|
| `POST /api/assistant/turn` | `{text (1 to 4000), shortcuts?: string[] (at most 12, each 1 to 40 characters), model?: string matching ^[a-z0-9][a-z0-9._-]{0,63}$}` | a `RelayStep` |
| `POST /api/assistant/turn/continue` | `{turn: string (at most 20000), request_body: string (at most 400000), result}` | a `RelayStep` |

```
RelayStep = {done:false, turn, request_body}          // request_body: JSON text; the phone sends these exact bytes to OpenAI
          | {done:true, user_message, assistant_message, state, relay_error: "usage_limit"|"not_eligible"|"auth"|"failed"|null}
result    = {status:"event", event: string}           // the data text of the stream's last event, unchanged (at most 400000)
          | {status:"transport", http_status: int|null, code: string|null}   // no last event: an HTTP error, or the stream was cut (code "stream_cut")
```

Rules:
1. The server never receives, stores or logs an OpenAI token, and never calls OpenAI. The response carries no address: the phone posts only to its own built-in OpenAI address.
2. `turn` is opaque to the phone. It is signed by the server (HMAC-SHA256 with `ACE_TURN_SECRET`) over: the user id, the turn's clock, the real issue time, the step number, the SHA-256 of `request_body`, his text, and the turn's notes (tool log, token counts, desk use, device cards, shortcut names, model). The server keeps no turn in memory or in the database.
3. `continue` is refused with 400 `bad_request` "That turn is not valid." when the signature fails, the `request_body` hash differs, or the token belongs to another user; with 400 `bad_request` "That turn ran out of time." when more than 120 seconds have passed since the turn began. Nothing is stored in either case.
4. A turn makes at most 5 model requests (the same `MAX_CALLS` as the Claude path). A sixth is never issued: the turn ends with the failure reply.
5. Messages are stored only when a turn ends (`done:true`): his message at the turn's clock, the reply after it. A turn the phone abandons stores nothing; items a tool already filed remain.
6. The daily cap (4.4) is checked when a turn starts: at the cap, the first answer is already `done:true` with the cap's fixed reply.
7. The request the server builds: `model`, `instructions` (the system prompt of the Claude path, word for word), `input` (the same history, state block and text), `tools` (the same tools, translated), the reply format, `store:false`, `stream:true`. Never a field from the omit list of section 3, never a `system` item. Tool arguments from the model pass the same validation as on the Claude path; a `null` argument is treated as absent.
8. What the model said is read only from an event whose type is `response.completed` and whose `response.status` is `completed`. A refusal gives the fixed line "I cannot help with that one." Anything unreadable gives the failure reply.
9. Failure text stored as the reply, by the code the phone or the stream reported: `subscription_sharing_usage_limit_exceeded` "Usage limit reached." (`usage_limit`); `subscription_sharing_user_not_eligible` "Your ChatGPT plan cannot be used here." (`not_eligible`); `auth`, `subscription_sharing_invalid_user` or HTTP 401 "ChatGPT is disconnected. Connect it again in Settings." (`auth`); anything else "That did not go through. Say it once more." (`failed`). `usage.error` holds the code; `usage.provider` is `"chatgpt"`.
10. Missing or short `ACE_TURN_SECRET` on Supabase: 503 `not_ready` "The assistant is not set up yet."

### 4.15 Device actions

`Action` gains one member, and `POST /api/assistant` and the relay accept `shortcuts` (4.14):

```
Action += {type:"device", device: DeviceAction, then: {op,args}|null}
DeviceAction =
    {kind:"reminder",       title, notes: string|null, date: "YYYY-MM-DD"|null, time: "HH:MM"|null}   // time only with a date
  | {kind:"calendar_block", title, date, time, minutes}          // minutes 5 to 480
  | {kind:"mail",           subject, body}                       // no recipient: ACE stores no email address; he picks it in Mail
  | {kind:"message",        phone: string|null, body}            // digits only, country code first (4.2); null opens the composer with no recipient
  | {kind:"call",           phone: string}
  | {kind:"map",            query}
  | {kind:"shortcut",       name, input: string|null}
```

A WhatsApp draft is the existing `open_url` action with a `https://wa.me/` link; nothing new.

Assistant tool 11, `device_action` (strict, on both providers). Arguments: `kind` (`reminder`, `calendar_block`, `mail`, `message`, `whatsapp`, `call`, `map`, `shortcut`), `title` (required, 1 to 120: the reminder or event title, the mail subject, the place, the Shortcut's name; for message, whatsapp and call a two-word topic), and optional `text` (at most 1000: mail or message body, reminder notes, Shortcut input), `person_name`, `date`, `time` (24-hour `HH:MM`), `minutes`, `item_id`.

| kind | Needs | Card rows (label, value) | Button | Action |
|---|---|---|---|---|
| reminder | `title` | Reminder, title · When, when-label (only with a date) · Notes, says(text) (only with text) | "Add reminder" | device reminder |
| calendar_block | `title`, `date`, `time`; `minutes` default 30 | Calendar, title · When, when-label · Length, `durationLabel(minutes)` | "Add to calendar" | device calendar_block |
| mail | `title` | Mail, title · Says, says(text) (only with text) | "Open Mail" | device mail (`body` "" when no text) |
| message | `text` | Message, person's name or "Pick the person" · Says, says(text) | "Open Messages" | device message |
| whatsapp | `text` | WhatsApp, person's name or "Pick the person" · Says, says(text) | "WhatsApp" (icon `send`) | `open_url` built by `waLink` (4.6) |
| call | `person_name` | Call, person's name | "Call {first word of the name}", its first 18 characters | device call |
| map | `title` | Map, title | "Open Maps" | device map |
| shortcut | `title` in the request's `shortcuts` (trimmed, case ignored; the stored spelling is used) | Shortcut, name · Input, says(text) (only with text) | "Run shortcut" | device shortcut |

- when-label: `weekdayDayMonth(date)` ("Wed 9 Dec"), plus " · HH:MM" with a time. says(s): whitespace runs become one space, then `clip(…, 60)` (4.12).
- Every button: style `primary`, `icon` null except WhatsApp, id `device:{kind}:{n}` (n from 0 in the turn). `then` is `{op:"log_chase", args:{item_id}}` when `item_id` names an open chase and the kind is message, whatsapp or call; otherwise null.
- Tool errors (returned to the model as an error result, nothing drawn): `missing_field`; `bad_request` (time without a date, a date that does not exist, a bad time, minutes out of range, `item_id` on another kind, or an item that is not an open chase); `not_found` (no person by that name); `no_phone` (call for a person with no number); `unknown_shortcut` (with `details.shortcuts`); `too_many` (a third device action in one turn); `desk_turn` (any device action after a desk tool returned data in the same turn).
- Tool result on success: `{ok:true, kind, shown}` where `shown` is the rows as "Label: value" joined by "; ". It never contains a phone number.
- The server appends each card (one `rows` block, one `buttons` block) after the model's own blocks and before any source block.
- The phone performs it only on his tap (4.16). After it is done or opened, `then` runs, as for `open_url`.

### 4.16 On the phone (no HTTP)

- URL scheme `ace`. Links: `ace://voice`; `ace://open/{brief|today|people|thread}`; `ace://x/shortcut/{ok|cancel|error}` (Shortcuts adds `result` or `errorMessage`).
- Device outcomes, fixed sentences drawn under the card and spoken in voice mode: reminder "Added to Reminders." / "Reminders is off for ACE. Turn it on in Settings."; calendar "Added to your calendar." / "Calendar is off for ACE. Turn it on in Settings."; a failed save "That did not save. Try again."; mail with no way to open "Mail is not set up on this iPhone."; message "Messages is not available on this device."; call "This device cannot place calls."; map or shortcut that does not open "That did not open."; shortcut back "Shortcut finished." (plus ": {result}" cut to 120), "Shortcut cancelled.", "The shortcut failed. Check its name in Shortcuts." A Shortcut's answer is drawn under its card only when it comes back within 10 minutes of his tap on that card, and only once (T53b); any other answer draws nothing.
- App Group `group.com.aasish.ace`, two files: `snapshot.json` (the widget's data) and `inbox.jsonl` (shared text waiting to be filed). No token, key or session is ever written there.
- Voice: a button may be triggered by voice only when its action is `op`, `reply`, `navigate`, or `device` of kind `reminder` or `calendar_block`. Everything else needs a tap.
- New Debug-only launch arguments are listed in each task. A Release build reads none (T38's rule).

### 4.17 Database

Migration `0006_single_owner.sql` (T42): no new table. Two triggers on `auth.users` so that the app has one owner (T42's spec). Tables, policies and grants are unchanged: ten tables, five policies.

---

## 5. Tasks

Shell preamble for every command (4.11): `export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"`. Commands are run from the task's worktree root. Shorthand used in `done-when`:

- **SERVER-OK** = in `server/`: `pnpm exec vitest run` → 0 failed, and at least as many tests as before the task plus the new ones named; `pnpm exec tsc --noEmit` → exit 0; `pnpm exec next build` → exit 0.
- **KIT-OK** = `sh scripts/sync-fixtures.sh && swift test --package-path ios/ACEKit` → 0 failures.
- **UI(Class)** = `cd ios && xcodegen generate --quiet && xcodebuild test -project ACE.xcodeproj -scheme ACE -destination "platform=iOS Simulator,name=$ACE_SIM" -derivedDataPath DerivedData -only-testing:ACEUITests/Class` → `** TEST SUCCEEDED **`.
- **UI-ALL** = the same without `-only-testing`, with the local server up on the task's port → 0 failures.

Rules for every builder: work in your own git worktree with your own simulator (`ACE_SIM`), `ios/DerivedData` and port; commit only the paths in `files:`; never push; never type, read or print a password, key or token of his; never create an account, accept terms, or sign in to OpenAI, Apple, Supabase or Vercel; tests never call OpenAI, the real desk or Supabase Auth; keep his name, company and email out of every outside request; no secret in the app or the repo; never edit `ios/Config/Local.xcconfig` or set `DEVELOPMENT_TEAM`. New screens use the existing tokens (`ACEColor`, `ACEType`, `CardContainer`, `ACEButtonStyle`): slate ground, #1A1918 cards, ivory text, clay accent, Newsreader headlines, Manrope and Inter small text. Where this plan and the SDK disagree on an Apple API name, the SDK wins; say so in your report as a line starting `PLAN PATCH:`.

---

## T39 — Spike: prove the ChatGPT plan flow against the docs, build the OpenAI stand-in, probe the callback in the simulator
route: opus
why-route: unfamiliar API read from live docs, a judgment call on go or no-go, and a simulator experiment
depends-on: none
wave: 1
files: `docs/CHATGPT.md`, `scripts/openai-standin.mjs`, `scripts/openai-standin-check.mjs`, `ios/Probes/Loopback/**`
spec:
1. Read `https://developers.openai.com/siwc/llms-full.txt` (all of it), the Responses API reference for function tools, namespaces, `additional_tools`, tool call and tool result items, `text.format` and reasoning items, and `https://auth.openai.com/.well-known/openid-configuration`. Those reads are the only requests you may make to OpenAI hosts. Never open the authorize address, never call the token endpoint or `api.openai.com/v1/*`.
2. Write `docs/CHATGPT.md` with exactly these headings, each fact followed by the page it came from: `## Verdict` (one line `VERDICT: GO`, `VERDICT: GO-WITH-CHANGES` or `VERDICT: NO-GO`, then three sentences); `## Sign-in`; `## Tokens` (the refresh request field by field, when to refresh, the rule for `earliest_refresh_at`, revoke); `## Requests`; `## Tools` (the exact JSON of one function tool inside a namespace, of a tool call item, of a tool result item); `## Between steps` (with `store:false`, exactly which items of the previous answer must be sent back, whether item ids must be removed, whether `include` is needed); `## Reply format` (is `text.format` with a strict JSON schema accepted with plan tokens; if the docs are silent, say so and give the fallback: the schema stated in `instructions` and checked by the server); `## Errors`; `## iPhone` (step 4's result); `## Differences from STAGE7` (one line each, starting `DIFF:`; write `DIFF: none` when there is none); `## Not provable without his sign-in`.
3. Build the stand-in, a Node 22 script with no dependencies, bound to 127.0.0.1, port from `PORT` (default 4190). It serves, with the shapes of your `docs/CHATGPT.md`: the discovery document and a JWKS (an RSA key made at start); `GET /api/accounts/authorize` (checks every parameter of section 3 including the redirect pattern `^http://127\.0\.0\.1:\d+/auth/callback$`, then answers 302 to the redirect with `code`, `state`, `scope` and, for `dynamic_agent_client`, a new `client_id` `oaiapp_standin_<n>`); `POST /api/accounts/oauth/token` (code exchange with PKCE checked, single-use codes, the same `redirect_uri`; refresh with rotation, a reused refresh token answers 400 `{"error":"refresh_token_reused"}`; ID token RS256 with `iss`, `aud` = the client id, `sub`, `email` `owner@example.com`, `nonce`, `exp`); `POST /api/accounts/oauth/revoke` (200, empty); `GET /v1/models` (`gpt-6.2-sol` and `gpt-6.1-sol` with `visibility:"list"`, one hidden entry); `POST /v1/responses` (bearer must be a live access token, else 401 with code `subscription_sharing_invalid_user`; the body must follow every request rule of section 3, else 400 `subscription_sharing_unsupported_capability` with `param`; then an event stream ending in `response.completed`).
4. The stand-in's model is scripted. If the last input item is a tool result: a final message whose text is the reply JSON with `lines:["Filed."]`. Otherwise take his text (what follows the last `</state>` and a blank line): ends with "?" gives a final reply with `lines:["Stand-in. No answer."]`; starts with "remind me to " (any case) and a tool named `device_action` is declared gives a call to `device_action` with `kind:"reminder"` and `title` the rest, first letter upper-case, final full stop removed; anything else gives a call to `add_item` with `kind:"do"` and `title` the text cut to 140. Every optional argument is sent as `null`.
5. Control routes: `POST /__mode {"mode"}` with `ok`, `limit` (the stream ends in `response.failed` with `subscription_sharing_usage_limit_exceeded`), `unavailable` (HTTP 503 `{"detail":"…"}` before any stream), `expired` (each access token gets one 401 until it is refreshed), `cut` (the stream stops with no last event), `revoked` (refresh answers 400 `{"error":"invalid_grant"}`), `denied` (authorize redirects with `error=access_denied`), `noplan` (the granted scope lacks `chatgpt.tokens.use.direct`), `tools` (every answer is a call to `find_items` with `{"query":"x","include_closed":false}`); `POST /__reset`; `GET /__log` → `{authorize, token, refresh, revoke, models, responses, bad_requests, token_in_url}` (counts; `token_in_url` counts any request whose address held a token).
6. `scripts/openai-standin-check.mjs` starts the stand-in on a free port, walks authorize, exchange, refresh, reuse refused, models, a two-step tool round, and each mode, and prints `standin: <n> checks pass` (exit 0) or the first failure (exit 1). With `--token <stand-in address>` it instead walks the sign-in against a stand-in that is already running and prints one fresh access token and nothing else (later tasks use it in their checks; these tokens are made up and open nothing real).
7. The probe, a separate XcodeGen project under `ios/Probes/Loopback` (not part of the ACE project): one screen with a button; it starts a listener on 127.0.0.1 (port 1455, else any free port; loopback only), opens `ASWebAuthenticationSession` on the stand-in's authorize address, and shows `code:<first six characters>` in a label `probe.result` when the listener receives the callback, then closes the sheet itself. One UI test presses the button, accepts the system's sign-in prompt, and waits 20 seconds for the label. Record under `## iPhone`: pass or fail, every system prompt seen, how the sheet closed, and whether a local-network prompt appeared. If it fails, try `prefersEphemeralWebBrowserSession` both ways and `SFSafariViewController`, and record each. A fail that survives all three is `VERDICT: NO-GO` for the in-app callback (the orchestrator then schedules T57).
done-when: `node scripts/openai-standin-check.mjs` → last line `standin: <n> checks pass` with n ≥ 14, exit 0. `grep -c '^VERDICT: \(GO\|GO-WITH-CHANGES\|NO-GO\)$' docs/CHATGPT.md` → 1. `grep -c '^## ' docs/CHATGPT.md` → 11. `grep -rn 'backend-api' scripts | wc -l` → 0. With the stand-in running (`PORT=4190 node scripts/openai-standin.mjs`, in the background): `node scripts/openai-standin-check.mjs --token http://127.0.0.1:4190` prints one line; and `cd ios/Probes/Loopback && xcodegen generate --quiet && xcodebuild test -project LoopbackProbe.xcodeproj -scheme LoopbackProbe -destination "platform=iOS Simulator,name=$ACE_SIM" -derivedDataPath DerivedData` → `** TEST SUCCEEDED **`, or the verdict line is `NO-GO` and `## iPhone` holds the three recorded attempts.

## T40 — Contract and seams: device actions, relay shapes, links, and the places later tasks plug into
route: opus
why-route: about twenty files across server, package and app; every later task builds on its names
depends-on: none
wave: 1
files: `server/lib/contract/{shapes,endpoints,errors,index}.ts`, `server/lib/contract/contract.test.ts`, `docs/CONTRACT.md`, `contract/fixtures/{messages.device.json,state.device.json}`, `ios/ACEKit/Sources/ACEKit/{Button,ActionRunner,ACEAPI,LiveAPI,FixtureAPI,DeviceAction,DeepLink,Relay}.swift`, `ios/ACEKit/Tests/ACEKitTests/{ActionRunnerTests,DecodingTests,FixtureAPITests,LiveAPITests,DeepLinkTests,DeviceActionTests,RelayTests}.swift`, `ios/ACE/App/{AppModel,ACEApp,ShellView,LaunchOptions,AssistantTransport}.swift`, `ios/ACE/Info.plist`, `ios/ACE/Settings/SettingsView.swift`, `ios/ACE/Screens/Thread/{ThreadScreen,ThreadComposer,MessageViews}.swift`, placeholders `ios/ACE/ChatGPT/{AssistantTransportFactory,ChatGPTSettingsSection,ThreadAssistantNote}.swift`, `ios/ACE/Device/{DevicePerformer,ShortcutsStore,ShortcutsSettingsSection}.swift`, `ios/ACE/Screens/Voice/{VoiceEntryButton,VoiceModeScreen}.swift`, `ios/ACE/Intents/AppHooks.swift`
spec:
Server contract (zod only; no route or assistant code): add `DeviceAction` and the `device` member of `Action` (4.15, with every limit); `AssistantRequest` gains `shortcuts`; add `RelayStartRequest`, `RelayContinueRequest`, `RelayStep` (4.14); `ERROR_STATUS.not_ready = 503`; `HealthResponse` gains `access` and `assistant: "none"` (4.13). Do not touch `ASSISTANT_TOOLS` (T49 does). Append sections 4.13 to 4.17 of this plan to `docs/CONTRACT.md`.
Fixtures: `state.device.json` is a copy of `state.design.json`. `messages.device.json` is a thread of eight pairs (his message, ACE's reply), one per row of the table in 4.15, built by hand from these inputs and that table: (1) reminder "Call the bank", 2026-12-09, 16:00; (2) calendar_block "Deck review", 2026-12-08, 10:30, 45 minutes; (3) mail "Render farm quote", text "Hi Arun, can you send the quote by Thursday?"; (4) message, Ravi, text "Hi Ravi, the invoice is due today. Can you send it?" (phone `919812345678`); (5) whatsapp, Ravi, text "Hi Ravi, quick one on the invoice."; (6) call, Ravi; (7) map "Banyan Residences, Whitefield"; (8) shortcut "Focus: Deep Work", text "90 min". Each reply is one text block ("Ready. Tap to add." for 1 and 2, "Ready. Tap to open." otherwise), then the card's rows block and buttons block. Message ids `dev-u1`, `dev-a1` … `dev-u8`, `dev-a8`. The contract test parses every message with the zod `Message` schema.
ACEKit: `DeviceAction` (a Codable enum matching 4.15, unknown `kind` fails decoding); `ACEAction.device(DeviceAction, then: OpCall?)`, decoded from and encoded to `type:"device"`; `ACEAction.allowsVoice: Bool` (4.16); `DeviceOutcome {done: Bool, note: String?}`; `ActionRunner.init(api:openURL:perform:)` where `perform: @Sendable (DeviceAction) async -> DeviceOutcome` defaults to a closure returning `done:false`, note "Not available yet."; `Step.device(DeviceAction, then: OpCall?)`; `Outcome.device(DeviceOutcome, ActionResponse?)`: `then` runs only when `done` is true. The wa.me rule for `open_url` is unchanged. `DeepLink.parse(_ url: URL) -> DeepLink?` with cases `.voice`, `.open(ScreenName)`, `.shortcut(status: ShortcutStatus, text: String?)` (`ShortcutStatus` `ok`, `cancel`, `error`): scheme and host compared without case; `ace://voice` (any query ignored; any path refused); `ace://open/<screen>`; `ace://x/shortcut/<status>` with `text` from `result` (ok) or `errorMessage` (error), percent-decoded, cut to 500 characters; anything else nil. `ACEAPI.send(text:shortcuts:)` replaces `send(text:)` (LiveAPI sends `shortcuts` only when the list is not empty); FixtureAPI uses `messages.<name>.json` when it exists, else `messages.design.json`. `Relay.swift`: the wire types of 4.14, `RelayStep` (`request(turn: String, body: String)` or `done(AssistantResponse, relayError: String?)`, decoded from the `done` flag) and `RelayResult` (`event(String)` or `transport(httpStatus: Int?, code: String?)`, encoded as 4.14), and two public methods on `LiveAPI` only (not on the `ACEAPI` protocol): `relayStart(text:shortcuts:model:) async throws -> RelayStep` and `relayNext(turn:requestBody:result:) async throws -> RelayStep`. `request_body` is carried as a `String` and never re-encoded.
App seams (each placeholder is a real file that a later task rewrites; the later task edits nothing else of yours):
- `AssistantTransport` (`send(text:shortcuts:) async throws -> AssistantReply`, where `AssistantReply {response: AssistantResponse, relayError: String?}`); `makeAssistantTransport(api:)` in the placeholder returns the server transport (`api.send`). `AppModel.send` and the reply step go through it; `AppModel.lastRelayError` holds the last value.
- `makeDevicePerformer()` in the placeholder returns the default closure. `AppModel` passes it to `ActionRunner`, keeps `deviceNotes: [String: String]` (button id to note) and `MessageViews` draws the note under that buttons block (id `thread.device.note.<buttonID>`).
- `ShortcutsStore.names()` in the placeholder returns `[]`; `AppModel.send` passes it as `shortcuts`.
- `AppModel.isVoicePresented`; `ShellView` shows `makeVoiceModeScreen()` as a full-screen cover. The placeholder screen is the slate ground with id `voice.screen` and a button `voice.end` that closes it. `VoiceEntryButton` (placeholder: an empty view) sits in the composer row left of the mic.
- `AppModel.route(_ link: DeepLink)`: `.voice` shows Thread and sets `isVoicePresented`; `.open` navigates; `.shortcut` stores the outcome sentence of 4.16 as the note of the last shortcut button pressed. `ACEApp` calls it from `.onOpenURL`. Debug-only launch argument `-ACEOpenURL <url>` routes that link once after the first load.
- `ChatGPTSettingsSection` and `ShortcutsSettingsSection` (placeholders: empty views) are placed in `SettingsView` in this order: name, ChatGPT, calendar, shortcuts, connector, desk, account. `ThreadAssistantNote` (placeholder: empty) sits directly above the composer in `ThreadScreen`. `AppHooks.start(_ model: AppModel)` (placeholder: does nothing) is called once from `ACEApp`.
- `Info.plist`: URL type with scheme `ace`; `NSRemindersFullAccessUsageDescription` "ACE adds a reminder only when you tap Add reminder."
Do not build any feature behind a seam.
done-when: SERVER-OK (523 tests plus at least 12 new contract cases). KIT-OK (79 plus at least 30 new). UI-ALL on port 4151 → at least 49 run, 0 failures, including the new `ThreadTests/testDeviceCardsDraw` (launched with `-ACEFixture device`: eight cards are drawn, and a tap on "Add reminder" shows `thread.device.note.device:reminder:0` with "Not available yet."). `plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw ios/ACE/Info.plist` → `ace`.

## T41 — Voice rules in ACEKit: turn-taking, what is spoken, spoken commands
route: sonnet
why-route: three pure files, fully specified, checked by vectors
depends-on: none
wave: 1
files: `ios/ACEKit/Sources/ACEKit/{VoiceTurn,SpokenText,VoiceCommand}.swift`, `ios/ACEKit/Tests/ACEKitTests/{VoiceTurnTests,SpokenTextTests,VoiceCommandTests}.swift`
spec:
`VoiceTurn` (a namespace enum) with public, `Sendable`, `Equatable` types: `Config {duplex: Bool, bargeWords: Int = 2}`; `EndReason` `user`, `quiet`, `failed`; `Phase` `idle`, `listening`, `thinking`, `speaking`, `ended(EndReason)`; `Button {id: String, label: String, voice: Bool}`; `State {phase: Phase, heard: String, buttons: [Button]}` with `init()` giving `idle`, `""`, `[]`; `Event` `start`, `partial(String)`, `final(String)`, `replyReady(speech: String, buttons: [Button])`, `replyFailed`, `speechFinished`, `tap`, `idleTimeout`, `engineFailed`, `end`; `Effect` `startListening`, `stopListening`, `send(String)`, `runButton(String)`, `speak(String)`, `stopSpeaking`; and `static func reduce(_ state: State, _ event: Event, config: Config) -> (State, [Effect])`.
Rules, first match wins:
1. Phase `ended`: nothing changes, no effect, for every event.
2. `end` → `ended(user)`; `engineFailed` → `ended(failed)`; effects `[stopListening, stopSpeaking]` for both.
3. `idle`: `start` → `listening`, heard `""`, `[startListening]`. Anything else: no change.
4. `listening`: `partial(t)` sets heard to `t`. `tap` → no change, `[stopListening]` (the engine then gives its final words). `idleTimeout` → `ended(quiet)`, `[stopListening, stopSpeaking]`. `final(t)`: let `said = VoiceText.tidy(t)`. Empty: stay, heard `""`, `[startListening]`. Else if `VoiceCommand.match(t, buttons)` gives an id: `thinking`, heard `said`, buttons `[]`, `[runButton(id)]`. Else: `thinking`, heard `said`, buttons `[]`, `[send(said)]`. Anything else: no change.
5. `thinking`: `replyReady(speech, buttons)` stores the buttons; empty speech → `listening`, heard `""`, `[startListening]`; otherwise `speaking` with `[speak(speech)]`, or `[speak(speech), startListening]` when `duplex`. `replyFailed` is `replyReady("That did not go through. Say it once more.", [])`. Anything else: no change.
6. `speaking`: `speechFinished` → `listening`, heard `""`, `[]` when duplex else `[startListening]`. `tap` → `listening`, heard `""`, `[stopSpeaking]` when duplex else `[stopSpeaking, startListening]`. `partial(t)` when duplex and `t` has at least `bargeWords` words (split on whitespace) → `listening`, heard `t`, `[stopSpeaking]`; otherwise no change. `final(t)` when duplex: fewer than `bargeWords` words → stay, `[startListening]`; otherwise `[stopSpeaking]` followed by exactly what rule 4 gives for `final(t)`. `final` when not duplex, and anything else: no change.
`VoiceCommand.match(_ utterance: String, _ buttons: [VoiceTurn.Button]) -> String?`: normalise both sides (lower-case; keep letters, digits and spaces; collapse spaces; trim); return the id of the first button with `voice == true` whose normalised label equals the normalised utterance and is not empty; else nil.
`SpokenText.from(_ blocks: [Block], voice: (ACEButton) -> Bool) -> String`: sentences in block order, joined by one space. A `text` block: remove every `==`, collapse whitespace, trim, skip when empty, add "." unless it ends in ".", "?" or "!". A `headline`: newlines become spaces, then as text. `rows`: one sentence per row, "{label}: {value}" or "{label}" when the value is nil or empty, with the same ending rule. `buttons`: let V be the labels of buttons for which `voice` is true: one "Say {a}.", two "Say {a} or {b}.", three "Say {a}, {b} or {c}."; then, for N buttons that are not voice buttons, "One button is on the screen." (N = 1), "Two buttons are on the screen.", "Three buttons are on the screen." `source`: nothing. In every sentence " · " becomes ", ". No blocks: `""`.
Write your own tests for every rule.
done-when: KIT-OK with at least 40 new tests. `grep -c 'import UIKit\|import AVFoundation\|import Speech' ios/ACEKit/Sources/ACEKit/{VoiceTurn,SpokenText,VoiceCommand}.swift` → 0 on each line.

## T42 — Server: act with his session when there is no secret key; one owner in the database
route: opus
why-route: security path (who the server is when it talks to the database), request-scoped state, a trigger on the auth table
depends-on: T40
wave: 2
files: `server/lib/store/{supabase,index}.ts`, `server/lib/auth/{index,session}.ts`, `server/lib/http.ts`, `server/lib/domain/state.ts`, `server/app/api/{health,devices,mcp}/route.ts`, `server/app/api/connector/**/route.ts`, `server/app/api/cron/**/route.ts`, `server/app/api/ops/**/route.ts`, `server/app/api/desk/**`, `server/test/store/session-access.test.ts`, `server/test/http/{not-ready,who-may-call}.test.ts`, `supabase/migrations/0006_single_owner.sql`, `supabase/README.md`
spec:
Access. Export `accessMode(): 'service' | 'session'` from `store/supabase.ts`: `service` when `SUPABASE_SECRET_KEY` is set and not empty, else `session`. Service access is today's code path, untouched: the same client, the same explicit `user_id` on every query. Session access:
1. `handle()` opens a request scope (an `AsyncLocalStorage` holding one mutable object). `requireUser` writes the verified access token into it. Nothing else reads the token.
2. The store's database client is, per request, a client made from `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` that sends `Authorization: Bearer <his access token>`; made at most once per request scope. Every query keeps its explicit `user_id` filter.
3. `verifySession` calls `auth.getUser(token)` on a client made with the publishable key.
4. A store call with no token in scope, and every store method on a server-only table (`devices`, `connector_tokens`, `desk_connections`, `desk_handled`, `desk_gate`) or across users (`listUserIds`), throws a `NotReadyError`, except the two reads the state builder makes for the desk, which answer "no connection" and an empty list. `handle()` turns `NotReadyError` into 503 `not_ready` "This part is not set up yet." The desk routes answer their existing 503 `desk_not_ready`. The assistant's desk tools answer `desk_not_connected`.
5. In session access `GET /api/state` leaves `brief.desk` out, whatever `desk_prompt_dismissed` says.
6. A database answer that says the token is expired or invalid (PostgREST `PGRST301`, `PGRST303`, HTTP 401) becomes `unauthorized`.
7. `GET /api/health` reports `access` (`memory` in memory mode), and `assistant: "none"` when `ACE_ASSISTANT=live` and `ANTHROPIC_API_KEY` is empty (read from the environment here; the reply for that case is T43's). Deep health in session access: 503 `not_ready`.
8. Two requests running at the same moment with different tokens must each use their own client, including work that waits in the per-user queue of the domain. Prove it with a test that injects a fake client factory, records which token each query carried, and runs two interleaved requests.
9. The secret key is still read in exactly one module. No token, key or database message reaches a log line.
One owner. `0006_single_owner.sql`: a security-definer function with an empty search path, not executable by `public`, `anon` or `authenticated`, and two triggers on `auth.users`. A temporary self-test user is an email matching `^selftest-[0-9a-f-]{36}@ace\.invalid$`; such rows always pass and never count. An owner is any other row whose `email_confirmed_at` is set. Before insert: refuse (raise an exception with the message `ace: this app already has its owner`) when an owner exists. Before update, when `email_confirmed_at` changes from null to a value: refuse when another owner exists. Both take one transaction-level advisory lock first, so two sign-ups at once cannot both pass. Running the file twice is harmless. You cannot apply it; the orchestrator does. Describe in `supabase/README.md` what it does and how to remove it.
done-when: SERVER-OK with at least 25 new tests (interleaved-token test, each not-ready route, state without desk card, service access unchanged). `grep -rn 'SUPABASE_SECRET_KEY' server/lib server/app | grep -v '^server/lib/store/supabase.ts' | grep -v '^server/lib/ops/' | wc -l` → 0. `grep -c 'security definer' supabase/migrations/0006_single_owner.sql` → at least 1; `grep -c "search_path = ''" supabase/migrations/0006_single_owner.sql` → at least 1; `grep -ci 'revoke execute' supabase/migrations/0006_single_owner.sql` → at least 1. With the local server on port 4152: `curl -s localhost:4152/api/health` holds `"access":"memory"`.

## T43 — Server: the relay and the OpenAI request translation
route: opus
why-route: security path (what a phone-held turn may and may not change), a new provider format, the stage's required outcome
depends-on: T39, T40
wave: 2
files: `server/lib/assistant/{openai,relay,index,live}.ts`, `server/app/api/assistant/turn/route.ts`, `server/app/api/assistant/turn/continue/route.ts`, `server/test/assistant/{openai,relay,relay-http,not-connected}.test.ts`
spec:
Read `docs/CHATGPT.md` first. Where it differs from this spec on an OpenAI shape, it wins; list each difference in your report as `PLAN PATCH:`.
`openai.ts` (pure, no network, no SDK). Pinned exports: `OPENAI_DEFAULT_MODEL = 'gpt-6.2-sol'`; `FORBIDDEN_FIELDS` (the omit list of section 3 plus `previous_response_id`); `strictParameters(schema)`: a tool's `input_schema` made strict for OpenAI (every property listed in `required` in property order; a property that was optional gets `null` added to its type, and `null` added to its `enum` when it has one; `additionalProperties:false`; descriptions and `format` kept); `toolsForResponses(tools)`: the tools of `tools.ts` as function tools with `strict:true`, grouped in one namespace named `ace` (or as `docs/CHATGPT.md` says); `dropNulls(args)`: the same object without keys whose value is `null`; `requestBodyFor(model, input)`: the object of 4.14 rule 7 with the reply format taken from the same zod schema as the Claude path; `readResponse(response)`: `{kind:'tools', calls:[{call_id, name, args}], echo: unknown[]}` (function calls; `args` parsed from the JSON text, a parse failure becomes a call whose tool result is `bad_request`; `echo` is what `docs/CHATGPT.md` says must be sent back) or `{kind:'final', text}` or `{kind:'refusal'}` or `{kind:'bad'}`.
`relay.ts`. `startTurn` and `continueTurn` implement 4.14 to the letter. The turn's preparation (rollover, open items, people, state block, history of 12) is the Claude path's own: lift it out of `live.ts` into one exported function and use it from both, without changing what the Claude path sends (its tests must pass unchanged). Tools run through the exported `runTool` with the same validation; export the tool environment type from `live.ts` and add an optional `device` list and `shortcuts` list to it (T49 fills them; carry both in the turn's notes now). Desk limits per turn (4 calls) are counted across steps through the turn's notes. The signing secret: `ACE_TURN_SECRET` decoded from base64, at least 32 bytes; memory mode uses the SHA-256 of `ace-dev-turn`. The token is `v1.<payload>.<mac>`, both base64url; compare the MAC in constant time. Stored usage: `{input, output, cache_read, cache_write: 0, model, ms, calls, stop, tools, provider:'chatgpt', error?}` summed over the steps from each answer's `usage`.
Routes: thin, wrapped in `handle`, `requireUser` first, bodies checked with the T40 schemas.
`index.ts`: when `ACE_ASSISTANT=live` and `ANTHROPIC_API_KEY` is empty, `getAssistant()` returns an assistant that stores his message and the fixed reply of 4.13 with no model call (behind the daily cap like the others). The health route is T42's; do not edit it.
Never log, store or return a request body, an event, or a token. The server makes no outbound call in this task.
Tests (mocked phone, no network): a full two-step turn; every refusal of rule 3 with an injected clock; rule 4's cap; rule 6; each failure sentence of rule 9; `null` arguments; an unknown tool name; a refusal; a broken event; a turn signed for another user; desk masks unchanged in a tool result; no phone number in any request body.
done-when: SERVER-OK with at least 45 new tests. `grep -rnE 'api\.openai\.com|auth\.openai\.com|fetch\(' server/lib/assistant/openai.ts server/lib/assistant/relay.ts server/app/api/assistant/turn | wc -l` → 0. `grep -rnE 'refresh_token|id_token|access_token' server/lib/assistant server/app/api/assistant | wc -l` → 0. With the local server on port 4153 and the stand-in on 4391: `curl -s -X POST localhost:4153/api/assistant/turn -H 'authorization: Bearer dev' -H 'content-type: application/json' -d '{"text":"Call the bank"}'` → JSON with `"done":false` and a `request_body` that, posted unchanged to `http://127.0.0.1:4391/v1/responses` with a stand-in access token (`node scripts/openai-standin-check.mjs --token http://127.0.0.1:4391`), is answered 200 (the stand-in's `/__log` then shows `bad_requests: 0`).

## T44 — ACEKit: the ChatGPT sign-in rules, the stream reader and the relay loop
route: sonnet
why-route: pure logic with pinned shapes and vectors; no UI, no device API
depends-on: T39, T40
wave: 2
files: `ios/ACEKit/Sources/ACEKit/ChatGPT/*.swift`, `ios/ACEKit/Tests/ACEKitTests/ChatGPT*Tests.swift`
spec:
Read `docs/CHATGPT.md` first; it wins over this spec on OpenAI shapes (report `PLAN PATCH:` lines). Everything here is pure or works through injected protocols; no `URLSession`, no Keychain, no logging.
- `ChatGPTConfig {authBase: URL, apiBase: URL}` with `static let production` (`https://auth.openai.com`, `https://api.openai.com`).
- `PKCE.verifier(from bytes: Data) -> String` (base64url, no padding) and `PKCE.challenge(for verifier: String) -> String` (base64url of the SHA-256).
- `ChatGPTLinks.encode(_:)`: percent-encode everything except `A-Z a-z 0-9 - . _ ~`, upper-case hex, UTF-8.
- `ChatGPTLinks.authorize(config:clientID:hostID:port:state:nonce:challenge:idTokenHint:loginHint:) -> URL`: parameters in the order of section 3; `client_id` is `dynamic_agent_client` and `agent_name_hint=ACE` is present only when `clientID` is nil; `id_token_hint` and `login_hint` only when given; `redirect_uri` is `http://127.0.0.1:<port>/auth/callback`.
- `ChatGPTLinks.exchangeBody(clientID:code:verifier:port:) -> String` and `refreshBody(...)`: form-encoded, field order as in `docs/CHATGPT.md`.
- `ChatGPTCallback.parse(target: String, expectedState: String) -> ChatGPTCallback` with cases `code(String, clientID: String?, scopes: [String])`, `denied`, `stateMismatch`, `wrongPath`, `malformed`. The path must be exactly `/auth/callback`; `state` is compared before anything else is trusted; scopes split on spaces and `+`; values percent-decoded. `ChatGPTCallback.hasPlanScope(_:)` is true only when the list holds `chatgpt.tokens.use.direct`.
- `IDToken.claims(_ jwt: String)` and `IDToken.check(claims:issuer:audience:nonce:now:)` (issuer, audience, expiry, nonce; errors name which failed). `IDToken.verify(jwt:jwks:)` checks the RS256 signature with the Security framework against a JWKS document; test it with a key made inside the test.
- `ChatGPTCredential` (Codable): `clientID`, `hostID`, `idToken`, `accessToken`, `refreshToken`, `scopes`, `expiresAt`, `earliestRefreshAt?`, `email?`, `savedAt`. `needsRefresh(now:)`: true from 300 seconds before `expiresAt`, but not before `earliestRefreshAt` when that is set. `isTerminalRefreshError(_ code: String)`: true for the six refresh failures of section 3.
- `SSEParser`: `mutating func feed(_ data: Data) -> [SSEEvent]` (`SSEEvent {event: String?, data: String}`): events end at a blank line (`\n\n` or `\r\n\r\n`); several `data:` lines join with "\n"; lines starting ":" are ignored; input may be cut anywhere, also inside a UTF-8 character.
- `ModelRun`: `event(String)` (the data text of the last event; an event is last when its JSON `type` is `response.completed`, `response.failed`, `response.incomplete` or `error`), `http(status: Int, body: String)`, `cut`.
- Protocols: `RelayServer` (`start(text:shortcuts:model:) async throws -> RelayStep`, `next(turn:requestBody:result:) async throws -> RelayStep`), `ModelTransport` (`run(body: String, token: String) async -> ModelRun`), `PlanTokens` (`token() async throws -> String`, `refreshed() async throws -> String`). `RelayStep` and `RelayResult` are T40's types in `Relay.swift`; do not redefine them. Make `LiveAPI` conform to `RelayServer` in an extension here, forwarding to its `relayStart` and `relayNext`.
- `RelayClient.send(text:shortcuts:model:) async throws -> (AssistantResponse, relayError: String?)`: ask `PlanTokens.token()` first (a failure throws `RelayError.notConnected` before the server is called); `start`; then for each request: run it; an HTTP 401 asks `refreshed()` once and runs the same body again; a second 401 or a refresh failure reports `transport(401, "auth")`; any other HTTP status reports `transport(status, code)` where `code` is `error.code` of the body when it matches `^[a-z0-9_]{1,80}$`, else nil; `cut` reports `transport(nil, "stream_cut")`; an event reports `event(text)`. The body is passed on byte for byte. After 6 model runs without `done`, throw `RelayError.tooManySteps`.
Write your own tests for every rule, with fakes for the three protocols.
done-when: KIT-OK with at least 50 new tests. `grep -rnE 'URLSession|SecItem|print\(|NSLog|os_log|Logger' ios/ACEKit/Sources/ACEKit/ChatGPT | wc -l` → 0.

## T45 — ACEKit: links to other apps, what Siri says, the share inbox and the widget's data
route: sonnet
why-route: pure builders and two small file stores, fully specified
depends-on: T40
wave: 2
files: `ios/ACEKit/Sources/ACEKit/{DeviceLinks,IntentSpeech,ShareText,ShareInbox,WidgetSnapshot}.swift`, `ios/ACEKit/Tests/ACEKitTests/{DeviceLinksTests,IntentSpeechTests,ShareTextTests,ShareInboxTests,WidgetSnapshotTests}.swift`
spec:
- `DeviceLinks.encode(_:)`: as `ChatGPTLinks.encode` (write it here too; do not import across). `tel(_ phone: String) -> URL?`: `tel:+<digits>` when the input is 8 to 15 digits, else nil. `mailto(subject:body:) -> URL?`: `mailto:?subject=<enc>&body=<enc>`. `maps(query:) -> URL?`: `https://maps.apple.com/?q=<enc>`, nil for an empty query. `shortcut(name:input:) -> URL?`: `shortcuts://x-callback-url/run-shortcut?name=<enc>` then, only with an input, `&input=text&text=<enc>`, then `&x-success=<enc ace://x/shortcut/ok>&x-cancel=<enc ace://x/shortcut/cancel>&x-error=<enc ace://x/shortcut/error>`; nil for an empty name.
- `IntentSpeech.numberWord(_:)` (1 to 10 as "One" to "Ten", else digits). `IntentSpeech.today(_ state: ACEState) -> String`: let open be today's items that are not done. No items: "Nothing is set for today." Items but none open: "Everything for today is done." Otherwise "{Word} left today: {titles joined by ", "}." Then one space and `brief.summary`. `IntentSpeech.filed` = "Filed for later." `IntentSpeech.signedOut` = "Open ACE and sign in first." `IntentSpeech.failed` = "That did not go through. Try again in ACE."
- `ShareText.title(text: String?, url: URL?) -> String?`: first non-empty line of the text, trimmed; a link is shown as its host without a leading "www." plus its path without a trailing "/", no scheme, query or fragment. Text and link: "{line} · {host}". Text only: the line. Link only: "Read {host and path}". Neither: nil. The result is `clip(…, 140)` (139 characters and "…").
- `ShareInbox(directory: URL)`: `append(title: String, now: Date) throws` adds one JSON line `{id, title, created_at}` to `inbox.jsonl`; `drain() throws -> [Entry]` returns the entries oldest first and empties the file in one atomic step; a line that is not valid JSON is skipped; more than 50 entries keeps the newest 50. `ShareInbox.shared` uses the App Group container of 4.16 and is nil when the container does not exist.
- `WidgetSnapshot` (Codable): `today`, `count`, `countCaption`, `progressLabel`, `items: [{numberLabel, title, done}]`, `writtenAt`. `WidgetSnapshot.from(_ state: ACEState, now: Date)`; `isFresh(now:)` is true when `today` equals the IST date of `now`; `write(to directory: URL)` and `read(from:)` use `snapshot.json`, written atomically.
done-when: KIT-OK with at least 35 new tests. `grep -rnE 'import UIKit|UserDefaults|URLSession' ios/ACEKit/Sources/ACEKit/{DeviceLinks,IntentSpeech,ShareText,ShareInbox,WidgetSnapshot}.swift | wc -l` → 0.

## T46 — Voice mode: the screen, speech out, listening while speaking
route: opus
why-route: audio session and concurrency on unfamiliar APIs, a new screen that must match the design
depends-on: T40, T41
wave: 2
files: `ios/ACE/Voice/{OnDeviceVoiceEngine,SpeechOutput,ConversationAudio,VoiceModeFactory,VoiceModeFakes}.swift`, `ios/ACE/Screens/Voice/{VoiceEntryButton,VoiceModeScreen,VoiceModeModel}.swift`, `ios/ACEUITests/VoiceModeTests.swift`, `docs/DESIGN_QA.md` (one new table)
spec:
- `SpeechOutput` (main actor): `speak(_ text: String) -> AsyncStream<SpeechEvent>` (`started`, `finished`, `cancelled`), `stop()`. `SystemSpeechOutput` uses `AVSpeechSynthesizer` on the app's audio session; voice: the best installed `en-IN` voice (premium, then enhanced, then default), else `en-GB`, else the system default. No download is started.
- `OnDeviceVoiceEngine` gains `init(profile:)` with `dictation` (today's behaviour, unchanged, the default) and `conversation`: category play-and-record, mode voice chat, speaker by default, Bluetooth hands-free allowed, and voice processing (echo cancellation) switched on for the engine's input before it starts. If voice processing cannot be switched on, the engine still works and reports `duplex == false`. Check each name against the iOS 26 SDK.
- `VoiceModeModel` (observable, main actor) owns a `VoiceTurn.State` and performs its effects: `startListening` starts the engine and feeds `partial` and `final` (levels drive the meter); `send` calls `AppModel.send`, then builds the speech with `SpokenText.from(reply blocks, voice: { $0.action.allowsVoice })` and the buttons of that reply, and feeds `replyReady` (a failed send feeds `replyFailed`); `runButton` calls `AppModel.run` and feeds `replyReady` with the device note, or "Done." for an op, or the reply's speech for a reply button; `speak` and `stopSpeaking` drive `SpeechOutput`. It sends `idleTimeout` after 20 seconds of listening with no words, keeps the screen awake while open, and sends `end` when the app stops being active or the screen is closed. It holds no audio after `ended`.
- The screen (replaces the placeholder): full-screen, slate ground with the warm glow; a small-caps state label (`voice.state`: "Listening", "Thinking", "ACE", "Ended"); one Newsreader paragraph (`voice.text`: his words while listening, the reply's first sentence while ACE speaks); the 18-bar meter from the composer (`voice.meter`); the last reply's buttons drawn with the thread's own button views; a clay "End" pill (`voice.end`). A tap anywhere else sends `tap`. `VoiceEntryButton` (replaces the placeholder): a waveform glyph at the composer's icon size, id `thread.talk`, label "Talk"; it is not drawn when the voice engine is unavailable and no fake is asked for.
- Debug-only fakes: `-ACEVoiceMode fake` uses a scripted engine and a silent speech output. `-ACEVoiceScript "<a>|<b>"` gives one utterance per listening start (two partials, then the final, 0.6 seconds apart; nothing once the script is used up). The silent output reports `finished` after 0.3 seconds and writes the sentence to a hidden element `voice.spoken`. `-ACEVoiceDuplex` makes the fake report duplex. In the Simulator without `-ACEVoiceMode fake` the Talk button follows `makeVoiceEngine()`'s existing rule.
- UI tests against the local stub server (port 4156, design seed): (1) Talk, script "Call the bank": `voice.state` passes through "Thinking" and returns to "Listening", `voice.spoken` is "Filed.", the thread holds "Call the bank." and "Filed."; (2) End closes the screen and Thread is back; (3) with `-ACEOpenURL ace://voice` the screen opens on launch; (4) in fixture mode with `-ACEFixtureFail send`, `voice.spoken` is "That did not go through. Say it once more."; (5) a screenshot helper for `scripts/shots.sh voice`.
- Not testable here and to be said plainly in your report: real audio, echo cancellation, cutting in, recognition quality.
done-when: KIT-OK. UI(VoiceModeTests) with the server on 4156 → at least 4 pass. UI-ALL → 0 failures. A Release build for the simulator succeeds and `strings` of the built app binary shows no `ACEVoiceScript`. `grep -rn 'setCategory' ios/ACE/Voice | wc -l` → at most 2.

## T47 — Make your account in the app
route: opus
why-route: handles his password and the sign-up answer of a pinned auth library; a new state of the sign-in screen
depends-on: none
wave: 1
files: `ios/ACE/Auth/*.swift`, `ios/ACE/App/Protocols.swift` (the `SessionStore` protocol only), `ios/ACEUITests/SignInTests.swift`
spec:
- `SessionStore` gains `signUp(email:password:) async throws -> SignUpOutcome` (`signedIn`, `confirmEmail`). `SupabaseSessionStore` calls the library's sign-up; a session in the answer is `signedIn`, none is `confirmEmail`. Errors become `SignUpError`: `alreadyOwned` (the server answered 500, or its message holds "Database error"), `weakPassword`, `tooMany` (429), `other`. The dev and unconfigured stores implement it trivially.
- `SignInView` keeps today's sign-in exactly (ids unchanged) and adds below it a text button `signin.mode` "First time here? Create your account". Create mode: headline "Make it yours.", the same two fields, the password must have at least 10 characters (note "Use at least 10 characters."), button `signin.create` "Create account". After `confirmEmail`: a waiting state `signin.wait` with headline "Check your mail." and the line "Tap the link sent to {email}, then come back. The page it opens can be closed.", a button `signin.confirmed` "I tapped it", and `signin.mode` to go back. While waiting, the app tries to sign in with the pair it still holds in memory: at once on the button, each time the app becomes active, and every 10 seconds at most 12 times. "Email not confirmed" keeps waiting silently; success opens the app. After 60 seconds of waiting show the note "No mail? Use the email of your Supabase account, or ask for the account to be added by hand."
- Sentences (`signin.error` / `signin.note`): `alreadyOwned` "ACE already has its owner. Sign in instead."; `tooMany` "Too many tries. Wait a minute."; `weakPassword` "Use at least 10 characters."; `other` "That did not work. Check the email and try again."
- The password lives only in the view's state, is cleared on success, on leaving the waiting state and when the app has been in the background for 10 minutes; it is never stored, logged or put on the pasteboard.
- `SignInStub` (Debug only) gains `-ACESignUpStub confirm|owned|instant`: `confirm` answers `confirmEmail` and lets sign-in succeed after `signin.confirmed` is pressed; `owned` throws `alreadyOwned`; `instant` answers `signedIn`.
done-when: UI(SignInTests) → the 4 existing tests and at least 4 new ones pass (create then confirm opens the app; owned shows its sentence; a 9-character password is refused before any call; back to sign-in keeps the email and clears the password). A Release build for the simulator succeeds. `grep -rnE 'print\(|NSLog|os_log|Logger|UIPasteboard|UserDefaults' ios/ACE/Auth | wc -l` → 0.

## T48 — App: Continue with ChatGPT, the token on the phone, the relay, the provider switch
route: opus
why-route: OAuth on the device with a listener and a system sheet, Keychain, token refresh under concurrency
depends-on: T39, T40, T43, T44
wave: 3
files: `ios/ACE/ChatGPT/*.swift`, `ios/ACEUITests/ChatGPTTests.swift`
spec:
Read `docs/CHATGPT.md` (`## Sign-in`, `## Tokens`, `## iPhone`) and reuse the probe's working arrangement.
- `LoopbackListener`: `Network.framework`, bound to 127.0.0.1 only, port 1455 or, when taken, any free port; answers exactly `GET /auth/callback…` with a small page in ACE's colours saying "Back to ACE." and 404 for anything else; stops after the first callback or 5 minutes.
- `ChatGPTSignIn` (main actor): makes state, nonce and verifier with `SecRandomCopyBytes`; starts the listener; opens `ASWebAuthenticationSession` (not ephemeral) on `ChatGPTLinks.authorize`; on the callback closes the sheet, parses with `ChatGPTCallback`, exchanges the code (`URLSession`, an ephemeral configuration, no cache, no cookies), fetches the JWKS, verifies and checks the ID token, requires the plan scope, and saves a `ChatGPTCredential`. Outcomes shown as sentences: declined "Sign-in was cancelled."; no plan scope "ChatGPT signed in, but plan use was not allowed. Try again and allow it."; anything else "That did not work. Try again."
- `ChatGPTKeychain`: one generic-password item, service `com.aasish.ace.chatgpt`, this device only, available after first unlock, no iCloud, not in the App Group. It holds the credential JSON. The client id and the host id (`urn:uuid:<lower-case uuid>`, made once) are kept when he disconnects.
- `ChatGPTSession` (an actor, implements `PlanTokens`): `token()` returns a valid access token, refreshing first when `needsRefresh`; one refresh at a time, callers wait for it; the new refresh token replaces the old one in the Keychain before anything else uses it; a terminal refresh error clears the tokens and marks the session disconnected. `disconnect()` stops requests, revokes the refresh token (`docs/CHATGPT.md`), then clears.
- `OpenAITransport` (implements `ModelTransport`): `POST {apiBase}/v1/responses` with the body bytes unchanged, `Authorization: Bearer`, `Accept: text/event-stream`, a 90-second limit, read with `URLSession.bytes` through `SSEParser`. The address is the app's own constant: nothing from the server chooses where the token goes.
- `makeAssistantTransport` (replaces the placeholder): provider `chatgpt` when connected and chosen, else the server transport. The ChatGPT transport is `RelayClient` over `LiveAPI` (it already conforms to `RelayServer`), `OpenAITransport` and `ChatGPTSession`. `relayError` `auth` marks the session as needing sign-in.
- `ChatGPTSettingsSection` (replaces the placeholder), ids under `settings.chatgpt.`: not connected: title "Use your ChatGPT plan", the description of section 3, button `connect` "Continue with ChatGPT". Connected: "Using ChatGPT plan", the account's email, `model` (a picker over the listed models; default the first of `gpt-6.2-sol`, `gpt-6.1-sol` that is listed, else the first), `usage` "Manage usage" (opens `https://chatgpt.com/settings/usage`), `provider` (a two-way choice "ChatGPT plan" / "Server"), `disconnect` "Disconnect". After the first connect, once: a sheet "You're using your ChatGPT plan" with the line "Requests in ACE use your ChatGPT plan. Manage it in ChatGPT settings." and "Got it" (`settings.chatgpt.welcome.ok`).
- `ThreadAssistantNote` (replaces the placeholder): when the provider is ChatGPT, one quiet line "Using ChatGPT plan" (`thread.plan`); after `usage_limit`, "Usage limit reached." with a "Manage usage" link (`thread.plan.usage`); after `not_eligible` or `auth`, the stored reply's sentence is enough, and the line reads "ChatGPT needs attention in Settings."
- Debug-only: `-ACEOpenAIBase <url>` replaces both OpenAI addresses (the stand-in). A Release build ignores it and contains only the two production hosts.
- UI tests with the local server on 4158 and the stand-in on 4198: (1) connect: the button, the system prompt accepted, Settings shows the email `owner@example.com` and `thread.plan` appears; (2) "Call the bank" in Thread gives "Filed." and Today's count of Later grows; the stand-in's log shows `bad_requests: 0` and `token_in_url: 0`; (3) mode `expired`: the same message still gives "Filed." and the log shows one refresh; (4) mode `limit`: the reply is "Usage limit reached." and `thread.plan.usage` shows; (5) mode `revoked` then a message: the reply is the disconnected sentence and Settings shows `connect` again; (6) mode `denied`: "Sign-in was cancelled."; (7) provider set to Server: the stub's "Filed." comes back and the stand-in's `responses` count does not move; (8) disconnect: the log shows one revoke.
done-when: KIT-OK. UI(ChatGPTTests) with both servers up → at least 7 pass. UI-ALL → 0 failures. `grep -rnE 'print\(|NSLog|os_log|Logger|UserDefaults.*(token|Token)|UIPasteboard' ios/ACE/ChatGPT | wc -l` → 0. A Release build for the simulator succeeds; `strings` of its binary: `grep -c 'ACEOpenAIBase'` → 0 and `grep -c 'backend-api'` → 0.

## T49 — Server: the `device_action` tool and its card, on both providers and in the stub
route: opus
why-route: prompt wording, a refusal rule that guards an injection path, edits across the assistant's core files
depends-on: T40, T43
wave: 3
files: `server/lib/assistant/{tools,live,reply,prompt,relay,stub,evals}.ts`, `server/lib/contract/reply.ts`, `server/lib/rules/{device,index}.ts`, `server/app/api/assistant/route.ts`, `server/test/assistant/{device,device-relay}.test.ts`, `server/test/rules/device.test.ts`, `server/lib/assistant/README.md`
spec:
- `rules/device.ts` (pure, exported through `rules/index.ts`): `whenLabel(date, time|null)`, `says(text)`, and `deviceCard(input, ctx) -> {blocks: Block[], shown: string}` implementing the table and bullets of 4.15, where `input` is the validated tool input already resolved (person name, phone, the shortcut's stored spelling, the chase item id or null) and `ctx` gives `n`.
- Tool 11 in `tools.ts` (strict; state the limits in the descriptions) and `ASSISTANT_TOOLS`; the handler in `live.ts`: zod validation with every limit of 4.15; resolves `person_name` case-insensitively against his people; checks `item_id`; refuses with the errors of 4.15, including `desk_turn` when the turn's desk source is set and `too_many` at the third; on success appends the card to the turn's `device` list and returns `{ok:true, kind, shown}`. `buildBlocks` appends the cards after the model's blocks and before any source block. The relay carries the list and the shortcut names through the turn's notes (T43 left room). `POST /api/assistant` accepts `shortcuts` and passes it into the turn.
- The state block gains one line after `today_minutes`: `shortcuts: <names joined by ", ">` or `shortcuts: none`.
- The system prompt gains a short section "The phone": what `device_action` is for; that it only puts a button on the screen and nothing has happened until he taps; never to say a reminder was added, a call made or a message sent; to say "Tap it" (the app says the spoken form itself); to use a Shortcut only from the list in the state; to give a date and time from the dates list; that phone numbers and email addresses are not his to see or state. Keep every existing rule and example. Add two examples (a reminder, a message to a person).
- The stub: a line that starts with "remind me to " (any case) makes the reminder card for the rest of the line (first letter upper-case, final full stop removed, no date) with the text "Ready. Tap to add."; everything else as today.
- `evals.ts`: add three cases (reminder with a time, message to a known person, a Shortcut not in the list is not proposed) to the live eval list; they run only in the live eval, never in `vitest`.
- A test builds the eight cards from the inputs listed in T40 and compares them, block for block, with `contract/fixtures/messages.device.json`.
done-when: SERVER-OK with at least 40 new tests. `grep -c "name: '" server/lib/assistant/tools.ts` → 11 (one line per tool; it prints 10 today). With the local server on 4159: `curl -s -X POST localhost:4159/api/assistant -H 'authorization: Bearer dev' -H 'content-type: application/json' -d '{"text":"remind me to call the bank."}'` → `assistant_message.blocks` holds a rows block with `["Reminder","Call the bank"]` and a button whose `action.type` is `device`. `grep -rn '919812345678' server/test/assistant/device*.test.ts | wc -l` → at least 1 (a test proves the number is in the action and absent from the tool result).

## T50 — App: do the device action on his tap; the list of Shortcuts ACE may run
route: opus
why-route: EventKit writes, MessageUI and URL hand-offs on APIs not yet used in this app; permission states
depends-on: T40, T45
wave: 3
files: `ios/ACE/Device/*.swift`, `ios/ACEUITests/DeviceTests.swift`
spec:
- `makeDevicePerformer()` (replaces the placeholder) returns a closure over `DevicePerformer` (main actor). Each kind returns the `DeviceOutcome` and sentence of 4.16:
  - reminder: ask for full access to Reminders on first use; save an `EKReminder` in the default list with the title, notes, and due date components (date only, or date and time with one alarm at that time).
  - calendar_block: use the calendar access the app already has (ask when not yet decided); save an `EKEvent` in the default calendar for new events from the date and time, in the phone's time zone, for `minutes`; then post `ACENeedsReload`.
  - mail: `MFMailComposeViewController` when it can send, else `DeviceLinks.mailto` through the system; `done` is true when the composer or the link opened.
  - message: `MFMessageComposeViewController` with the recipient `+<phone>` when there is one, and the body; when the device cannot send text, the sentence.
  - call: `DeviceLinks.tel` through the system (iOS asks him before it dials).
  - map: `DeviceLinks.maps`. shortcut: `DeviceLinks.shortcut`; `done` is true when it opened; the result arrives later through `ace://x/shortcut/...` (T40's route).
- Nothing is written, opened or dialled except from this closure, and the closure is called only by `ActionRunner` for a button he pressed (or its spoken label in voice mode). No background use, no batch, no retry.
- `ShortcutsStore` (replaces the placeholder): up to 12 names, each 1 to 40 characters after trimming, no duplicates ignoring case, kept in `UserDefaults` under `ace.shortcuts`. `ShortcutsSettingsSection` (replaces the placeholder), ids under `settings.shortcuts.`: title "Shortcuts", note "Names of your own Shortcuts that ACE may offer to run. It runs one only when you tap.", a field `field` with `add`, the list with a remove control `remove.<index>`, and at 12 the note "Twelve is the limit."
- Debug-only: `-ACEDeviceFake` replaces EventKit and the composers with recorders that succeed and expose the last action as text in a hidden element `device.last` (for example `reminder|Call the bank|2026-12-09|16:00`); `-ACEDeviceDeny` makes the recorders answer as if access were refused.
- UI tests in fixture mode `device`: with `-ACEDeviceFake`, each of the seven device buttons shows its outcome sentence and `device.last` holds the fixture's values; WhatsApp still goes through `open_url`; with `-ACEDeviceDeny`, the two refusal sentences; Settings: add two names, remove one, a thirteenth is refused; and without any fake in the Simulator: "Add reminder" with the system's permission accepted shows "Added to Reminders.".
done-when: KIT-OK. UI(DeviceTests) → at least 8 pass. UI-ALL → 0 failures. `grep -rnE 'EKEventStore|MFM(ail|essage)ComposeViewController' ios/ACE --include='*.swift' -l | grep -v '^ios/ACE/Device/' | grep -v '^ios/ACE/Calendar/' | wc -l` → 0. A Release build for the simulator succeeds; `strings` of its binary: `grep -c 'ACEDeviceFake'` → 0.

## T51 — iPhone controls: Siri phrases, the control, the widget, Share to ACE
route: opus
why-route: three targets, signing settings with a fallback, App Intents and WidgetKit not yet used in this app
depends-on: T40, T45, T46
wave: 3
files: `ios/project.yml`, `ios/Config/Shared.xcconfig`, `ios/ACE/ACE*.entitlements`, `ios/ACE/Intents/*.swift`, `ios/ACEWidgets/**`, `ios/ACEShare/**`, `ios/ACEUITests/ControlsTests.swift`, `ios/README.md`
spec:
- Intents in the app target (`ios/ACE/Intents`), each with a title and a one-line description: `AskACEIntent` ("Ask ACE": opens the app and routes `ace://voice`); `AddToACEIntent` ("Add to ACE", one text parameter with the prompt "What should I add?"): without opening the app, `add_item {kind:"do", title: the text trimmed and cut to 140}` through `LiveAPI` with the stored session, answering `IntentSpeech.filed`, `signedOut` or `failed`; `TodayInACEIntent` ("Today in ACE"): fetches the state and answers `IntentSpeech.today`; `OpenACEIntent` (a screen parameter: Brief, Today, People, Thread). `ACEShortcuts` (the app shortcuts provider) with phrases that all contain the app name: "Ask ACE", "Talk to ACE"; "Add to ACE"; "What's on today in ACE", "Today in ACE"; "Open Today in ACE". No intent sends, deletes or pays; none reads the ChatGPT token; `AddToACEIntent` never calls the assistant.
- `AppHooks.start` (replaces the placeholder): after every state load (`ACEDidLoadState`) write `WidgetSnapshot` to the App Group and reload the widget's timelines; on every load drain `ShareInbox` and file each entry with `add_item {kind:"do", title}` (an entry whose call fails is appended back); on sign-out delete `snapshot.json`.
- Target `ACEWidgets` (bundle id `com.aasish.ace.widgets`): a widget "Today's three" in small (the Brief count over its caption) and medium (title "Three things.", up to three rows with number label, title and a tick when done, then the progress label); it reads `snapshot.json`; when the file is missing or not fresh it shows "Open ACE" over "Nothing loaded today."; a tap opens `ace://open/today` (small: `ace://open/brief`). And a Control Center control "Talk to ACE" that runs `AskACEIntent` (the intent's file is compiled into both targets). Colours and fonts as the app (bundle the three fonts in the extension).
- Target `ACEShare` (bundle id `com.aasish.ace.share`): accepts one text or one web link; shows the title `ShareText.title` gives, in an ACE-styled sheet with "Add to ACE" and "Cancel"; on Add appends to `ShareInbox` and shows "Saved. ACE files it the next time you open it."; with no App Group container it shows "Share to ACE is off in this build." It makes no network call and reads no Keychain item.
- Signing: one build setting `ACE_APP_GROUP` (`YES` by default in `Shared.xcconfig`) picks the entitlements files: with `YES` the app and both extensions carry `group.com.aasish.ace`; with `NO` none does. It combines with `ACE_PUSH` (four files for the app). All code reaches the group through `ShareInbox.shared` and one container lookup that may be nil, so a build without the group runs and degrades as Decision 25 says. Write in `ios/README.md` the one line he adds to `Local.xcconfig` if his free team refuses the group.
- Debug-only: `-ACEShareSeed <text>` appends one inbox entry at launch (for the drain test).
- UI tests: `-ACEOpenURL ace://open/people` opens People; `-ACEShareSeed "Read the lease"` with the local server: Later grows by one and the inbox file is empty afterwards; the snapshot file exists after a load and holds three items (read through a Debug-only hidden element `hooks.snapshot`).
done-when: UI(ControlsTests) with the server on 4161 → at least 3 pass. UI-ALL → 0 failures. `xcodebuild -project ios/ACE.xcodeproj -scheme ACE -configuration Release -destination "generic/platform=iOS Simulator" -derivedDataPath ios/DerivedData build` → succeeds, and the built app holds `PlugIns/ACEWidgets.appex` and `PlugIns/ACEShare.appex`. The same with `ACE_APP_GROUP=NO` appended → succeeds, and `codesign -d --entitlements - <app>` shows no `application-groups`. `grep -rnE 'SecItem|Keychain|URLSession' ios/ACEWidgets ios/ACEShare | wc -l` → 0. An unsigned device build (`CODE_SIGNING_ALLOWED=NO`, `generic/platform=iOS`) succeeds.

## T52 — Cross-feature checks on the simulator, the demo, and his setup guide
route: opus
why-route: tests that span four features and system prompts; a guide he must be able to follow alone
depends-on: T46, T48, T49, T50, T51
wave: 4
files: `ios/ACEUITests/StageSevenTests.swift`, `scripts/{demo.sh,shots.sh}`, `docs/{SETUP.md,DEPLOY.md}`, `README.md`
spec:
- `StageSevenTests` with the local server (4162) and the stand-in (4192): (1) voice with the scripted engine "remind me to call the bank|Add reminder" and `-ACEDeviceFake`: the first spoken sentence ends "Say Add reminder.", the second is "Added to Reminders.", and `device.last` starts `reminder|Call the bank`; (2) the same through the ChatGPT provider after a connect: the reminder card arrives through the relay and the stand-in's log shows `bad_requests: 0`; (3) script "What is waiting?": the spoken sentence is the stub's "Stub mode. No answer yet." and the state returns to "Listening"; (4) Share then voice: launched with `-ACEShareSeed "Read the lease"`, Later grows by one before the first spoken turn and the turn still completes.
- `scripts/demo.sh`: `ACE_DEMO=stage7` also starts the stand-in and launches with the fake voice engine, so the whole stage can be shown on the Mac. `scripts/shots.sh`: targets `voice`, `chatgpt` (the settings section) and `device` (a card).
- `docs/SETUP.md`: his steps, click by click, in plain words, in this order: put ACE on the iPhone; create your account and tap the link in the mail; Settings, Continue with ChatGPT; allow the microphone, speech, Reminders and Calendar when asked; optional: add the control, the widget, the Action Button, your Shortcuts' names, the weekly limit in ChatGPT. For each step: what he sees, what to do if it does not work, and what to tell the orchestrator. No password, key or token appears in it.
- `docs/DEPLOY.md`: the new settings (4.13), session access, what works without the secret key, and the order of T54.
done-when: UI(StageSevenTests) with both servers up → at least 3 pass. UI-ALL → 0 failures. `ACE_DEMO=stage7 ACE_PORT=4162 sh scripts/demo.sh` → exit 0. `grep -ciE 'sb_secret_|sk-|password:' docs/SETUP.md` → 0.

## T53 — Final review of the risky paths
route: fable
why-route: the review of a large, security-relevant change before anything is published
depends-on: T39 to T52
wave: 5
files: `docs/REVIEW.md` (a new section "Stage 7"), fixes in whichever file a finding names, each with a test
spec: Read line by line and state for each whether it holds, with file and line: (1) no OpenAI token, authorize address with a token hint, or request body reaches the server's logs, the repo, the App Group, `UserDefaults` or the pasteboard; (2) the phone sends its token only to its two built-in hosts, and nothing the server returns can change that; (3) a forged or replayed `continue` cannot act for another user, pass the step cap, or skip a mask; (4) session access: every query carries his own token, two requests never share a client, the server-only tables stay closed, and service access is byte-for-byte the old path; (5) the single-owner triggers: the first confirmed account wins, a second can neither be made nor confirmed, self-test users still work, a typed-wrong email does not lock him out; (6) a device action runs only from a tap or the exact spoken label of a Reminders or Calendar button, a Shortcut only from his list, and no desk text can cause a device card; (7) the extensions hold no credential and make no call; (8) Release builds read no launch argument and contain no stand-in address; (9) the standing rule: no code path sends, deletes or pays. Fix what is wrong, with a test; list what is left open as O14 onward with a proposed fix and who decides.
done-when: `grep -c '^## Stage 7' docs/REVIEW.md` → 1 and it holds nine numbered statements each ending "holds" or "fixed in <commit>" or "open as O<n>". SERVER-OK, KIT-OK, UI-ALL → 0 failures.

## T54 — Publish the server and check it
route: sonnet
why-route: fixed commands with fixed expected answers
depends-on: T53; the orchestrator has applied `0006_single_owner.sql` through its own database connection
wave: 6
files: `docs/DEPLOY.md` (the dated result lines only)
spec: From a clean tree (`git status --porcelain server` prints nothing). (1) `openssl rand -base64 32 | vercel env add ACE_TURN_SECRET production --sensitive --scope sthyra1` (the value is never displayed or written to a file; if the pipe is refused, stop and report). (2) `vercel env ls production --scope sthyra1` lists `ACE_TURN_SECRET`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `ACE_STORE`, `CRON_SECRET`; neither `SUPABASE_SECRET_KEY` nor `ANTHROPIC_API_KEY` is required. (3) In `server/`: `vercel deploy --prod --scope sthyra1`. (4) Check, with `B=https://ace-inky-six.vercel.app`. Never sign in; never send a real token.
done-when: `curl -s $B/api/health` → `"store":"supabase"`, `"access":"session"`, `"assistant":"none"`. `curl -s -o /dev/null -w '%{http_code}' $B/api/state` → 401. `curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/assistant/turn -H 'content-type: application/json' -d '{"text":"x"}'` → 401. `curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/dev/reset` → 404. `curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $(cat .secrets/ops)" $B/api/cron/brief` → 503. `curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/assistant/turn/continue -H 'authorization: Bearer dev' -H 'content-type: application/json' -d '{}'` → 401.

## T55 — (you) Put ACE on the iPhone, make your account, connect ChatGPT, try it
route: you
why-route: only he can sign in, hold the phone and speak
depends-on: T54
wave: 7
files: none
spec: Follow `docs/SETUP.md`. About 15 minutes. Hand back: "it runs", or the sentence the app showed, or a photo of the screen.
done-when: he reports that a spoken sentence was filed and answered aloud on his ChatGPT plan, or names the step that stopped him.

## T56 — (only if needed) Server-side OpenAI with an API key
route: opus
why-route: a second provider on the server; built only on a trigger
depends-on: T43; trigger: OpenAI refuses plan use for this app or his plan (T55 reports `not_eligible`, or the consent never offers plan use) and he chooses to pay per use
wave: none
files: `server/lib/assistant/{openai-server,index}.ts`, `server/test/assistant/openai-server.test.ts`
spec: `ACE_ASSISTANT=openai` with `OPENAI_API_KEY` in Vercel (his step): the same `requestBodyFor` and `readResponse`, driven by the server with `fetch`, the same tools, caps and reply rules, a 25-second budget. This is not his ChatGPT plan; it is billed per use.
done-when: SERVER-OK with a mocked `fetch`; `grep -c 'OPENAI_API_KEY' server/lib/assistant/openai-server.ts` → at least 1 and nowhere else.

## T57 — (only if needed) Sign in on the Mac, hand the session to the phone
route: opus
why-route: a credential hand-off; built only on a trigger
depends-on: T39, T48; trigger: T39's verdict is NO-GO for the in-app callback, or T55 shows the phone's browser cannot reach the callback
wave: none
files: `scripts/chatgpt-login.mjs`, `ios/ACE/ChatGPT/ChatGPTImport.swift`
spec: A script he runs himself in Terminal: the documented desktop sign-in with the callback on the Mac, then it shows the credential once as a QR code in the Terminal window and deletes its own copy. The app scans it (the desk's scanner), saves it in the Keychain and refreshes at once, which makes the Mac's copy useless. No agent runs the script or sees its output. Still his plan, still only on the phone.
done-when: the script against the stand-in prints a QR whose text decodes to a `ChatGPTCredential`; a UI test imports that text through the paste path and a message gives "Filed.".

---

## 6. Waves

| Wave | Tasks | Notes |
|---|---|---|
| 1 | T39, T40, T41, T47 | No overlapping files. Simulators: T39, T40, T47 (start T47 when one frees; the Mac has 16 GB and about 15 GB of free disk). |
| 2 | T42, T43, T44, T45, T46 | T43 and T44 start only after T39's verdict is GO or GO-WITH-CHANGES. T42 and T43 share no file (`health` is T42's; `index.ts` and `live.ts` are T43's). One simulator: T46. |
| 3 | T48, T49, T50, T51 | T49 is the only one in `server/`. T48, T50 and T51 each rewrite only their own placeholders and folders. Three simulators: run two at a time. |
| 4 | T52 | |
| 5 | T53 | |
| 6 | T54 | After the orchestrator applies `0006`. |
| 7 | T55 | His. |

If T39 says NO-GO for the in-app callback: T57 joins wave 3 and T48 keeps everything but the sign-in sheet. If T39 says the docs close plan use to this kind of app outright: stop and put it to him with T56 and the interest form; do not build around it.

Notes for running the build: remove `ios/DerivedData` of merged worktrees before starting a wave (each is 2 to 3 GB); never `simctl shutdown all` while builders share the Mac; a task that publishes or applies a migration is the orchestrator's or T54's, never another builder's.

---

## 7. His steps

**Removed from the path to a working app**
- Creating his sign-in in the Supabase dashboard and switching sign-ups off (T13 part B). He makes the account in the app; the database keeps one owner.
- Creating a Claude Console account and a Claude API key (T18, first half). Still possible later if he wants the Claude path as well.
- Pasting two keys into Vercel before first use (T18, second half). None is needed for the core app and the ChatGPT assistant.

**Still his**
- Free disk space on the Mac if it is still short (about 15 GB free today).
- Plug in the iPhone, pick his Apple team in Xcode, press Run (T21). With a free personal team the app must be re-installed every 7 days.
- Later, each only when he wants that part: paste the one database secret key into Vercel (needed for the Claude connector, notifications, the desk and the self-test); the Apple membership and push key (T2, T26); the connector in Claude (T25); the desk code (T35).

**New**
- In the app, once: type an email and a password, tap the link in the confirmation mail, come back.
- In the app, once: Settings, Continue with ChatGPT, sign in, allow plan use. Again only if he disconnects it or does not open ACE for 30 days.
- Allow Reminders the first time he adds one (microphone, speech and calendar were already asked for).
- Optional, a minute each: add "Talk to ACE" to Control Center or the Action Button; add the widget; type the names of the Shortcuts ACE may run; set ACE's weekly limit in ChatGPT, Settings, Usage.
- Optional, one switch: turn off "Allow new users to sign up" in Supabase. The database already refuses a second owner; this is a second lock.

---

## 8. What stays unproven until he acts

Proven here without him, against stand-ins and in the simulator: our side of the sign-in (PKCE, addresses, the callback, token storage, refresh, revoke, every documented error), the whole relay loop with masks and caps, the device cards and their links, Reminders and Calendar writes in the simulator, the voice rules and the voice screen with a scripted engine, the intents' logic, links, the widget's data, the share inbox, builds of both extensions, session access with a fake database client, and (by the orchestrator, in rolled-back transactions) the single-owner triggers and the five policies under a user's role.

Only his own sign-in or his phone can prove:
1. That OpenAI lets this app register and shows the plan-use consent in the phone's sign-in sheet, and that the sheet can reach the callback on the phone.
2. That his plan may be used this way, which models his account lists, and how the real service treats our tool and reply formats.
3. That the confirmation mail reaches him (Supabase's built-in mail is limited to a few an hour and may only deliver to the project's own team addresses), and how the real sign-up answers when the owner already exists.
4. Session access against the live database with a real session.
5. Real audio: echo cancellation, cutting in, recognition of his English, the voice's quality, Bluetooth and the car.
6. Signing with a free personal team: the App Group, two extensions, the control, the widget, the Action Button, Siri phrases.
7. Mail, Messages, Phone, WhatsApp, Maps and Shortcuts hand-offs on a real iPhone.
8. What happens after 30 days without use.

Fallbacks if the plan route does not work from the iPhone, in order: (A) T57, sign in on the Mac and hand the session to the phone (still his plan); (B) he files OpenAI's interest form for a registered client (slow, his decision); (C) T56, an OpenAI API key on the server (works at once; not his plan, billed per use); (D) the Claude path that is already built.

---

## Open questions

1. **OpenAI's plan-usage pages are written for open-source and locally run tools; ACE is a private app on your own phone, and the pages do not mention iPhone.** Proposed default: go ahead. Only your own account signs in, the token never leaves your phone, and no ChatGPT private address is used. If OpenAI refuses or later closes it, the fallbacks of section 8 apply in order. Say stop if you would rather ask OpenAI first.
2. **If the confirmation mail does not arrive, how should your account be confirmed?** Proposed default: you add the user in the Supabase dashboard with "auto confirm" (the old T13 step, two minutes); the app then signs in with it. The alternative, on your word only: the orchestrator marks the one account you just made as confirmed, directly in the database.
3. **In voice mode, may saying a button's words stand for the tap on "Add reminder" and "Add to calendar"?** Proposed default: yes for those two (they stay on your phone and you can delete them). Mail, Messages, WhatsApp, calls, Maps and Shortcuts always need a tap.
4. **When the ChatGPT plan answers, desk facts the model may see go to OpenAI instead of Anthropic** (project state, dates, names, the contract value and invoice amounts; never tax ids, emails, phone numbers or addresses). Proposed default: allow, with the same fixed list. Say no and desk questions are answered only on the Server provider.

## Plan revisions

A builder's `PLAN PATCH:` line that the orchestrator accepts is recorded here with its date and the task blocks it changes. Where a line here and a task block disagree, the line here wins.

### 2026-12-08, after T39 (the spike; `docs/CHATGPT.md` is the pinned source for every OpenAI shape)

Verdict of the spike: GO-WITH-CHANGES. The orchestrator checked it: the stand-in passes 24 own checks and 59 independent ones, the real discovery document matches, and the loopback probe passes in the simulator against the stand-in. Accepted changes:

1. **Stand-in port is 4391, not 4190** (T43, T44, T48, T49, T52 and every check). 4190 is on the Fetch blocked-port list: WebKit and Node's `fetch` refuse it. `scripts/openai-standin.mjs` now defaults to 4391. No hop through the app's listener is needed or allowed in T48: the sheet opens the stand-in's authorize address directly.
2. **Omit list** (section 3, T43 `FORBIDDEN_FIELDS`): add `service_tier`.
3. **Between steps** (4.14, T43): send back every item of the last answer's `output` unchanged and in order (reasoning items with `encrypted_content`, ids kept), then one `function_call_output` per call. Take items from `response.completed`. No `include` field.
4. **Tools** (T43, T49): function tools sit inside one `{type:"namespace", name:"ace", description, tools:[…]}`; strict mode needs every property in `required`, optional ones typed `[…, "null"]`. A call item may carry `namespace`; match tools by `name`.
5. **ID token** (T44): `aud` may be a string or an array; accept the issued client id in either.
6. **Errors** (T43, T44): a failure body may have no `error` object (`{"detail":"…"}`); 401 maps to `auth`, everything unknown to `failed`. `subscription_sharing_usage_unavailable` can arrive inside `response.failed` after the stream starts. Extra codes in `docs/CHATGPT.md` "Errors" all fall under 4.14 rule 9.
7. **Model list** (T44, T48): the answer is `{"models":[{slug, display_name, visibility}]}`; the picker shows `display_name` and sends `slug`.
8. **Refresh and revoke** (T44): refresh sends `grant_type=refresh_token`, the issued `client_id`, `refresh_token`, `resource`, and no `scope`; refresh tokens rotate, so store the new one before using the new access token. Revoke sends `token`, `token_type_hint=refresh_token`, `client_id`; an empty 200 is success.
9. **Plan not enabled** (T44 builds the link, T48 the button): when OpenAI answers that plan use is off, the app offers "Use your ChatGPT plan" again, which repeats the sign-in with the issued client id, the full scope set and `prompt=consent`.
10. **Sign-in sheet** (T48): `ASWebAuthenticationSession` with `prefersEphemeralWebBrowserSession = false` and a callback scheme that never arrives; the app's listener (bound to 127.0.0.1 only) takes the code, the app calls `cancel()` on the sheet and treats the `canceledLogin` that follows as normal.
11. **Reply format** (T43): send `text.format` (json_schema), keep the server's own check of the reply, and fall back to the schema stated in `instructions` if OpenAI refuses the field.
12. **Who may use it** (Open question 1, unchanged default): OpenAI's Quickstart says plan usage is "available to all open-source partners and selected private clients". Only his real sign-in in T55 proves ACE is let in; T57, the interest form and T56 stay the fallbacks in that order.

### 2026-12-08, after T40 (contract and seams)

13. `HealthResponse.access` is optional in the contract until T42's route sends it; T42 makes the route send it and may then make it required.
14. Seam signatures the later tasks build on: `makeDevicePerformer()` is `@MainActor` and returns `ActionRunner.Perform`; `ShortcutsStore` is a `@MainActor enum` with `static func names() -> [String]`; `makeAssistantTransport(api:)` is `@MainActor` and called once when `AppModel` is made, so a switching transport reads the setting on each `send`; `ChatGPTSettingsSection` and `ShortcutsSettingsSection` draw their own `SettingsSectionDivider()`; device button ids are `device:{kind}:0` and their notes live in `AppModel.deviceNotes`; `-ACEOpenURL` is routed after the first successful load.
15. The Shortcut "ok" sentence is `Shortcut finished: {result}` (result cut to 120 characters), `Shortcut finished.` with no result.

### 2026-12-08, machine limit

16. At most two simulator tasks run at a time (three drove the Mac to a standstill in wave 1). In every wave, tasks that need no simulator start at once; of those that need one, two run and the next starts when one frees.

### 2026-12-08, after T48 (ChatGPT sign-in on the phone)

17. The loopback listener is a plain BSD socket bound to 127.0.0.1, not Network.framework (T48's plan patch 1): `NWListener` could not be bound to the loopback address alone in the simulator, and the rule that it listens on no other address matters more than the API used. The orchestrator's hidden check asks the Mac's LAN address for the callback port and must get no answer.
18. The "revoked" UI test calls the stand-in's `POST /__reset` before it starts (T48's plan patch 2), so a token minted by an earlier test cannot make it pass or fail.

## Build log (orchestrator)

Wave 1, 2026-12-08. Every line below is what the orchestrator ran itself, not the builder's report.

- [x] T41 (sonnet) `ba1f3cc`, merged `cb69b20` — package tests 79 existing plus 75 new; 15 hidden checks (match table, spoken text, turn sequences S1 to S17); two planted bugs caught (duplex cut-in, voice flag ignored). For the review: a one-word answer during speech in duplex mode is not taken (S17).
- [x] T47 (opus) `f95c909`, merged `b852150` — `SignInTests` 9 pass on `ACE-T11` (4 old unchanged, 5 new: create then confirm, owned, short password refused before any call, instant, back keeps the email and clears the password); Release build for the simulator succeeds; no `ACESignUpStub`, `ACESignInStub` or stub password in the Release binary; no logging, pasteboard or `UserDefaults` in `ios/ACE/Auth`; the password lives only in the view's state; automatic tries are 12 at most, 10 s apart. Builder's notes kept for T52: iOS offers its own "Save Password?" sheet; a second sign-up with a confirmed address may show "Check your mail." for nothing.
- [x] T39 (opus) `605683a`, plus orchestrator change `3e09468` (stand-in default port 4391), merged `52c7774` — `openai-standin-check.mjs` 24 pass; 59 independent checks of the stand-in (discovery, authorize refusals, single-use code, PKCE with the RFC 7636 vector, RS256 ID token, refresh rotation, bearer and bad-body checks); the real discovery document matches the pinned endpoints; quoted facts found on the live pages; the probe's UI test passes on `ACE-T39` with the sheet opening the stand-in directly on 4391 (`authorize: 1` in its log); while the probe's listener was up on 127.0.0.1:1455, the Mac's network address refused the port on 81 of 81 tries. No call was made to any OpenAI host except documentation reads and the public discovery document. Verdict GO-WITH-CHANGES; changes recorded in "Plan revisions".
- [x] T40 (opus) `a0b1b92`, merged `0dee564` — server 36 files, 544 tests (535 plus 9 hidden contract checks), `tsc` 0, `next build` 0; package 133 tests in 14 suites (122 plus 11 hidden: link table, spoken-allowed table, runner then-rules, unknown kind refused, relay body carried byte for byte); two planted bugs caught (`call` allowed by voice; `voice` accepted on any host); UI-ALL on `ACE-T40` against port 4151: 49 run, 6 skipped, 0 failures, first run; 4 hidden UI checks of `-ACEOpenURL` (People opens; voice opens over Thread and End closes it once; a path after `voice` and a foreign scheme are ignored); a Release build launched with `-ACEFixture design -ACEOpenURL ace://voice` shows the sign-in screen.
- Note for T46 and T48: `strings` on a Swift binary does not show string literals of 15 bytes or fewer (they are stored inline), so `strings | grep ACEVoiceScript` and `grep ACEOpenAIBase` cannot fail. The check that counts is launching the Release build with the argument and seeing it ignored.
- Machine: three simulators at once stalled the Mac (load average above 600). Two at most from here. `ACE-T39` deleted; worktrees t39, t40, t41, t47 removed after merge.

Wave 2, 2026-12-08. Same rule: what the orchestrator ran itself.

- [x] T45 (sonnet), merged `6cbaaee` — links to other apps, what Siri says, the share inbox and the widget's data in ACEKit; package tests and hidden link and share checks pass; planted bugs caught.
- [x] T44 (sonnet) `c1445b4`, merged `23c827a` — ChatGPT sign-in rules, stream reader and relay loop in ACEKit. 245 package tests in 21 suites, of which 15 are hidden (PKCE, authorize links, token bodies, callback table, terminal refresh errors, the stream parser fed in chunks, ID-token checks against the stand-in's keys with forged payload, forged signature, `alg` none, HS256, RS512 and a wrong key, refresh timing, the relay loop against the orchestrator's own fakes). Two planted bugs caught.
- [x] T42 (opus) `66e636f`, merged `3660cb9` — session access with no secret key and one owner in the database. Server 613 tests in 37 files, `tsc` 0, `next build` 0. 37 end-to-end checks against a fake Supabase (every database call carries the caller's own token and the publishable key; two people interleaved never see each other's rows; ten service-only routes answer 503 `not_ready` and three desk routes 503 `desk_not_ready` with no database call; a stale token gives 401). A planted shared-client bug was caught (6 failures). `0006_single_owner.sql` dry-run on the real database inside one transaction that rolled back: every step passed and its plant was caught. The migration is NOT applied yet (wave 6).
- [x] T43 (opus) `5e6de35` and follow-up `ba5cdd2`, merged `0b29141` — the relay and the OpenAI request translation. On merged main: server 718 tests in 41 files, `tsc` 0, `next build` 0 with both relay routes. 7 hidden translation checks, 76 hidden relay checks against the local server and the stand-in (`bad_requests: 0`, `token_in_url: 0`), 11 checks of the follow-up (no enum without a type in the sent schema; `invalid_json_schema` gives one retry with the schema in the instructions and no `text`; a second refusal ends the turn; another 400 does not retry). Planted bugs caught: body-hash check removed (4 failures), step never advancing (2 failures). Claude-path test files untouched.
- [x] T42 and T43 together, on merged main, server with no secret key, the fake Supabase as its database, `ACE_ASSISTANT=live`, no Anthropic key: health says `access: session`, `assistant: none`; without `ACE_TURN_SECRET` the relay answers 503 `not_ready`, writes nothing, and the rest of the app works (7 checks); with a test secret a full relayed turn (tool call, then the reply) writes the item and both messages as the caller's rows with the caller's token, another person cannot continue the turn and sees nothing, and the model token never reaches the server or the database (24 checks). Plant caught: turn-owner check removed (3 failures).

Open notes for the final review (T53) and the setup guide (T52):

1. A replayed relay step runs again: the server keeps no turn state by design. The phone must never retry a relay post by itself (T48 brief says so).
2. The self-test address pattern passes the one-owner trigger for anyone who signs up with it. Harmless only while "Confirm email" stays on in Supabase Auth; the setup guide must say to keep it on.
3. `needsRefresh` is false while `earliestRefreshAt` is in the future even if the token has expired; the forced refresh on a 401 covers it.
4. JWKS keys are not checked for a minimum size.
5. A failure of `tokens.refreshed()`, cancellation included, is reported as an auth failure.
6. The tools of a fifth model answer run before the turn fails with `TooManyCalls`.
7. The reply-format fallback cannot see `error.param`; it goes by the code alone (`subscription_sharing_unsupported_capability`, `invalid_json_schema`).
8. When the one-owner trigger refuses a sign-up, Supabase Auth probably answers 500 "Database error saving new user"; the sign-up screen must show a plain sentence for it.
9. `HealthResponse.access` is still optional in the contract.
10. A network failure in the middle of a relayed turn leaves the tools done and no stored reply. This is inherent to the relay.
11. `server/test/desk/mask.test.ts` has a 250 ms speed limit that fails when the Mac is loaded (load average above 30 with two simulator builds); it passes alone. T52 should make it robust.
12. `ACE_TURN_SECRET` (base64, 32 bytes or more) is required on a Supabase deployment for the relay; it is set in wave 6, generated and piped straight into Vercel.

Wave 3, 2026-12-08.

- [x] T49 (opus) `5ff9c8b`, merged `820efbf` — the `device_action` tool and its card on the Claude path, the relay and the stub. Server 818 tests in 44 files (100 new), `tsc` 0, `next build` 0, tool count 11. 101 hidden checks through the relay and the stub (every refusal of 4.15; the eight cards; `says()` at 60 and 61 characters; ids across relay steps; block order with a source block; the phone number present only inside the button's action and in no request body, tool result or replayed history; a model-written device button never drawn; `shortcuts` limits and a name that tries to forge a state line; a tampered turn token refused). Planted bugs caught: the desk-turn refusal removed (6 of the builder's tests fail), a call card with an empty number in place of `no_phone` (2 hidden checks fail; the block validation also refused the card). Outside `files:` and accepted: `server/lib/assistant/index.ts` (`TurnOptions {shortcuts}` passed through `reply`), and the tool and eval counts in four existing tests.
- Notes for T53 from T49: the signed turn token the phone holds between relay steps carries the resolved card inputs, a person's number included (it never appears in a `request_body`); a card made before a later desk read in the same turn is not drawn although its tool result said ok; the three device eval cases sit in `EVAL_CASES` and so also run in the scripted-mock test.
- [x] T46 (opus) `e731ba7`, merged `7d1cf35` — voice mode: the screen, speech out, the conversation audio session, Debug fakes. On the branch merged with main: package 288 tests in 24 suites plus 75 XCTest; `VoiceModeTests` 5 pass and the screenshot helper; 6 hidden UI checks pass on `ACE-T40` against port 4156 (a scripted utterance is filed and "Filed." is spoken and the state returns to Listening; the stub's sentence for a question; two utterances sent once each; End then a second open; leaving the app ends voice mode; a tap while listening sends nothing). Plant caught: voice mode kept alive when the app is left. UI-ALL 66 run, 4 skipped (push), 0 failures. A Release build launched with `-ACEFixture design -ACEVoiceMode fake -ACEVoiceScript … -ACEOpenURL ace://voice` shows the sign-in screen. `setCategory` appears twice; the dictation path is unchanged; the only logging is the Debug-only path note from T22, which never carries words; no audio or text is written to disk. The screenshot matches the design language (slate ground, clay small caps, Newsreader paragraph, the 18-bar meter, clay End pill with glow).
- Orchestrator fix `0461f6b`: `SignInTests.testBackToSignInKeepsEmailAndClearsPassword` now answers iOS's "Save Password?" sheet before tapping (it covered the button on `ACE-T40`; the test failed there on main too).
- Notes for T55 from T46 (only the phone can show these): whether the echo canceller hears `AVSpeechSynthesizer` as its reference (if ACE cuts itself off on the loudspeaker, turn duplex off); cutting in; the chosen voice; Bluetooth; the 20-second quiet end; the orange dot going off on Home.
- Note for T53 from T46: the builder set its work aside with `git stash` once (the stash list is empty now); during its first test run the UI tests fell back to port 4127 and reset the demo server to the design seed once and sent one message there. Every later brief says to pass `TEST_RUNNER_ACE_LIVE_URL` as an environment variable.
- [x] T50 (opus) `abb48f8`, merged `3f734c3` — the device action done on his tap (Reminders, Calendar, Mail, Messages, Phone, Maps, a Shortcut from his list) and the list of Shortcuts ACE may run in Settings. On the branch merged with main, on `ACE-T11` against port 4160: package 288 tests in 24 suites; `DeviceTests` 8 pass; 10 hidden UI checks pass (each kind reaches the performer with the fixture's exact values; a Shortcut outside his list is refused; WhatsApp does not go through the performer; the refusal sentences; the list's rules of 12 names and 40 characters; a damaged stored list is cleaned on read). Against the real simulator: one reminder per tap in the Reminders store (due 2026-12-09 16:00 Asia/Kolkata, not all-day, one alarm), one calendar event 2026-12-08 10:30 to 11:15 in the Calendar store, Maps opens, Mail, Messages and Phone show their fixed sentences. Whole UI suite 68 run, 7 skipped (4 push, 3 screenshot helpers), 1 failure that passes alone (`ThreadTests.testPendingShowsPulsingMark`, load average above 200 from other apps). Release build succeeds and holds no `FakeDevice` or test switch. Two planted bugs (the list check removed; minutes used as seconds) are caught by four tests, two of them the builder's own.
- Outside `files:` and accepted: `ThreadTests.testDeviceCardsDraw` now launches with `-ACEDeviceFake`.
- One hidden check first failed for a reason in the test, not the app: it tapped "Allow Full Access" while iOS 26's permission sheet was still sliding in. The helper now waits and taps again if the sheet is still up.
- Notes from T50 for T52, T53 and T55:
  13. After "Added to Reminders." or "Added to your calendar." the button stays live, so a second tap adds a second item (`MessageViews.swift`, `press`: a device button does not lock). Decide in T53: lock after a success, or keep.
  14. Three sentences still say ACE only reads meeting times (`ios/ACE/Info.plist` calendar usage string, `CalendarPrompt.line`, the status line in Settings), though ACE now adds a block on his tap. The system prompt on a first "Add to calendar" tap shows that sentence. T52 rewrites them.
  15. `LiveLocalTests` and other older live tests fall back to port 4127 when `ACE_LIVE_URL` is not set. T52 makes them skip instead.
  16. `ThreadTests.testPendingShowsPulsingMark` depends on a 3-second fixture delay and fails under heavy load. T52 makes it tolerant.
  17. The phone refuses a Shortcut that is not in his list ("That did not open."), a second lock on top of the server's.
  18. `-ACEDeviceDeny` works only together with `-ACEDeviceFake`. A test that taps the fixture's Shortcut must first add "Focus: Deep Work" in Settings or hand the list in with `-ace.shortcuts`.
  19. Only the phone can show: the real Mail and Messages composers, the `mailto` fallback, a real call, a real Shortcut run and its return, the reminder's alarm.
- [x] T48 (opus) `1e5d28b`, merged `1302037` — Continue with ChatGPT in Settings: the browser sheet, PKCE, the loopback callback, the token in the Keychain (this device only), the relay transport, the provider switch and the one-time notice. On the branch merged with main, on `ACE-T40`, server on 4159 and the OpenAI stand-in on 4391: UI-ALL 77 run, 70 passed, 7 skipped (4 push, 3 screenshot helpers), 0 failures. Release build for the simulator succeeds; `ACEOpenAIBase`, `ACEChatGPTReset`, `ACEDeviceFake` and `ACEDeviceDeny` are in the Debug app and not in the Release app; no `backend-api` in the Release app. Hidden UI checks pass (state checked before any exchange, the server-side provider never reaches the stand-in, nothing answers on the LAN address). Three planted bugs caught: the state check removed, the provider ignored, the listener on every address.
- Notes from T48 for T52, T53 and T55:
  20. Apple's AppSSO debug log shows the authorize address with `state`, `nonce` and the challenge. It holds no code, no verifier and no token. T53 confirms this on a fresh log.
  21. A request with a wrong `state` ends the listener, so a stray local request can make one sign-in attempt fail (he taps again). Hardening for T53 to weigh: ignore it and keep waiting until the right one or the timeout.
  22. Only the phone can show: OpenAI's real sign-in page admitting ACE, the real browser sheet handing the callback to the loopback port, the Keychain item surviving a restart, and the plan line with his real plan.
  23. After T59 and before T65 the package test "every fixture decodes" needs the skip described in STAGE8's build log (note 2 there).
- [x] T51 (opus) `5e8d334`, merged `bf12253` — iPhone controls: four App Intents with Siri phrases ("Ask ACE", "Talk to ACE", "Add to ACE", "What's on today in ACE", "Today in ACE", "Open {screen} in ACE"), the Home Screen widget, the Control Center control "Talk to ACE", Share to ACE (text and one web link), the App Group `group.com.aasish.ace` behind the switch `ACE_APP_GROUP`. Run by the orchestrator on the branch merged with main, on `ACE-T40`, server on 4159:
  - Package tests 423. `ControlsTests` 6 run, 1 skipped (the group-off test), 0 failures. `grep -rnE 'SecItem|Keychain|URLSession' ios/ACEWidgets ios/ACEShare | wc -l` gives 0.
  - Release build for the simulator succeeds and holds `PlugIns/ACEWidgets.appex` (`com.aasish.ace.widgets`, `com.apple.widgetkit-extension`) and `PlugIns/ACEShare.appex` (`com.aasish.ace.share`, `com.apple.share-services`), all version 0.1.0. With `ACE_APP_GROUP=YES` the app and both extensions carry `com.apple.security.application-groups` = `group.com.aasish.ace`; with `NO` none does. An unsigned device build (`CODE_SIGNING_ALLOWED=NO`) succeeds with both extensions. `ACEShareSeed`, `hooks.snapshot` and `hooks.inbox` are in the Debug app and not in the Release app. No entitlements file names a keychain group.
  - By hand: ten hand-written lines in the group's `inbox.jsonl` (four good, one of them 300 characters and one with Hindi and a rupee sign; six junk: not JSON, a blank title, no id, a bad time, a cut line, an empty line). One launch filed exactly the four (the long one cut to 140, the padded one trimmed), Later went from 3 to 7, the inbox file was gone, `snapshot.json` held 3 items for 2026-12-07 and no token. A second launch filed nothing.
  - Two planted bugs, each caught: a failed entry not appended back (`testFailedEntryIsKept`), the snapshot kept on sign-out (`testSignOutRemovesSnapshot`). Restored: both pass.
  - UI-ALL on the branch: 83 tests, one failure, `ChatGPTTests.testNoPlanSavesNothingThenConnects`. Not T51's: the app files that differ from T48's merge are T51's own, and main alone also fails it (passed once, failed once). See T48b below.
- How to read an entitlement in a simulator build (the signature holds none): thin the binary to arm64 with `lipo`, then `/usr/bin/segedit <binary> -extract __TEXT __entitlements <out>`. `segedit` on the fat binary says nothing.
- Notes from T51 for T52, T53, T55 and Stage 8:
  24. `openAppWhenRun` is deprecated in this SDK; the intents use `supportedModes` (the metadata still shows `openAppWhenRun` for the two that open the app).
  25. The drain files every inbox entry as a "do" item by its title, chats included. Stage 8's T70 gives chat entries their own path.
  26. After a load the app writes the snapshot, then drains the inbox, then writes the snapshot again if anything was filed.
  27. Never drawn in the simulator, so only the phone can show: the widget's faces on the Home Screen, the Control Center control, the share sheet from Safari, Siri hearing the phrases, the Action Button, and whether his free team signs the App Group (if it does not, `ACE_APP_GROUP=NO` builds and the widget and Share show their "off" faces).
- T48b (opus), started 2026-12-09: the one-time ChatGPT notice does not appear when the flag flips while the sign-in sheet is still sliding away. Evidence from the failing run: the app stays active and Settings shows "Using ChatGPT plan" with the account, the web sheet is still on its way out, and the notice never comes. A screen recording has no frames while the screen is still, so `ffmpeg -ss` jumps to the next keyframe; pick frames with `select='between(t\,a\,b)'`.
- [x] T48b (opus), commit `9493cf3`, merged `d3b241e` — the one-time ChatGPT notice shows only after the sign-in sheet is really gone. Cause: UIKit refuses to present while `SFAuthenticationViewController` is still presented, so the notice was dropped whenever the flag flipped during the sheet's slide-out. Fix, in `ios/ACE/ChatGPT/ChatGPTSignIn.swift` only (21 lines added): the presenter is read before `sheet.start()`, and after `sheet.cancel()` the sign-in waits (`waitUntilClosed(on:)`, a check every 50 ms, at most 2 s) until the presenter has no presented controller and no transition running. Run by the orchestrator on `ACE-T40`:
  - `ChatGPTTests/testNoPlanSavesNothingThenConnects` passes 15 runs of 15 (before the fix it failed about one run in two). Whole `ChatGPTTests`: 9 tests, 0 failures. `SettingsTests`: 4 run, 1 skipped, 0 failures. Package tests 423. The Release build for the simulator succeeds. Only the one file changed.
  - Planted bug (the wait removed): the looped test passed six times and failed on the seventh with "the one-time notice". Restored. `xcodebuild -run-tests-until-failure` prints "Executed 0 tests" in its summary for such a run; the per-case lines in the log are the record.
  - Cost: a sign-in takes up to about 0.6 s longer before the notice or the connected state shows (the sheet's own slide-out).
- T53 (fable), started 2026-12-09 ahead of T52, because both simulators were busy with Stage 8 and a review needs none: its nine statements are about code that is all in main; T52 adds tests, scripts and the guide only and gets a short read when it lands. The builder uses no simulator (package and server tests, compile-only builds); the orchestrator runs UI-ALL on the branch before merging. Files other builders hold are off limits to it; a finding there comes back as a `HAND-OFF:` line.
- [x] T53 (fable), commits `6c231af`, `87d62a6`, `b977265`, with the orchestrator's `4e2455a`; merged `2355c71` — the final review of Stage 7's risky paths, `docs/REVIEW.md` section "Stage 7": nine statements, each with how it was established (read, test, or listed for the phone or production).
  - Hold (six): 1 no OpenAI token, authorize address with a token hint, or request body reaches the server's logs, the repo, the App Group, `UserDefaults` or the pasteboard; 2 the phone sends its token only to its two built-in hosts and nothing the server returns can change that; 3 a forged or replayed `continue` cannot act for another user, pass the step cap or skip a mask; 4 session access; 7 the extensions hold no credential and make no call; 9 no code path sends, deletes or pays.
  - Fixed on the branch (two), each a real defect:
    - Statement 8, `6c231af`: a Release build reads no `-ACE…` argument, but `UserDefaults` reads `-key value` launch arguments ahead of what the app stored, in every build. A Release build started with `-ace.shortcuts '("X")'` took that as the list of Shortcuts ACE may run, and three `ace.chatgpt.*` keys were obeyed the same way. It needs a paired Mac and his unlocked phone. Fix: `LaunchDefaults.dropArguments()` (ACEKit) replaces the launch-argument domain with an empty one, and the Release branch of `LaunchOptions.current` calls it before anything else reads a default. Debug builds are unchanged.
    - Statement 6, `87d62a6`: the sentence under a device card was kept by button id alone, and button ids start again in every reply, so after one tap on "Add reminder" every later reminder card showed "Added to Reminders." though he had not tapped it; and a card that had added its reminder stayed live, so a second tap added it twice (note 13). Fix: `DeviceCardNotes` (ACEKit) keeps the sentence by message and button and marks a card written once ACE itself added its reminder or calendar block; `AppModel.run(_:in:)` does nothing for a written card and the button is drawn off. Mail, Messages, a call, Maps and a Shortcut stay live. Thread and voice mode pass the same message id.
  - Open (one): statement 5, the single-owner triggers, as O14 below.
  - The hand-offs the review left for files it did not own, done by the orchestrator in `4e2455a`: `DeviceTests` asserts that a card which added its reminder or calendar block is off; `docs/DEPLOY.md` says one owner and when sign-ups are open. The third (the account steps in `docs/SETUP.md`) is in T52's brief.
  - Run by the orchestrator on the branch merged with main: package 461 tests (9 new) and the 75 XCTest tests, 0 failures. On `ACE-T11`, server on 4153: `DeviceNoteTests`, `DeviceTests`, `ThreadTests`, `VoiceModeTests`: 27 tests, 1 skipped (the screenshot), 0 failures.
  - Five planted bugs, each caught. In a copy of the package: the drop emptied (3 tests fail); the notes keyed by button alone (2 fail); every kind of card marks written (5 cases fail); a failed write marks written (1 fails). In the app: `BlockView` handing every card the same key (`DeviceNoteTests` fails).
  - Not run here: UI-ALL on the merged tree. It runs with T69's verification, which starts from this merge.
- The orchestrator's decisions on T53's open findings (Fable 5.2):
  - O14 (Medium; the first confirmed account wins, whoever it is): no code. The steps go into `docs/SETUP.md` (T52): he makes his account as the first thing after installing, signs in at once with his own password, then switches "Allow new users to sign up" off; "Confirm email" stays on. The orchestrator checks the count of `auth.users` before and after (count only, never an address). Checked 2026-12-09: 0 accounts, 0 confirmed; the project's public sign-in settings show email only, confirmation required, anonymous and phone sign-in off.
  - O15 (Low; the self-test address shape is open to anyone): no code. The `app_metadata` mark cannot be tested before the deploy and could break the live self-test; with "Confirm email" on such an account never gets a session, and switching sign-ups off closes it.
  - O16 (Low; a desk answer's words are replayed in later turns with the device tool open): for the owner, with O4. A card still needs his tap and shows what it will do; a Shortcut must be on his list. Stage 8's replay patch (`21c3e89`) already turns angle brackets in replayed text into plain characters.
  - O17 (Low; any app can write a Shortcut sentence under his last Shortcut card) and O20 (Low; a written card is live again after a restart): one small task, T53b, below.
  - O18 (Low; a stray local request ends one sign-in attempt), O19 (Note; a replayed relay step runs again for the session holder), O21 (Note; a Release build made with no production address falls back to a localhost address the system refuses), O22 (Low; a refresh that could not be reached at the moment of a 401 signs him out of ChatGPT): accepted and recorded. None lets anything leave the phone or act without his tap. O22 is the one he could notice: on a bad connection he may be asked to sign in to ChatGPT again.
- Still for the phone or production, from the review (P13 to P21): Apple's sign-in log on a fresh run; fix 1 on iOS (a Release build started with `-ace.shortcuts` shows an empty list; the drop was run on the Mac only); session access on the published server; OpenAI's real page admitting ACE; the written-card lock on the phone; the `strings` search on the archive that goes on his phone; one day of the server log; `ACE_TURN_SECRET` set (name and length only).
- T53b (sonnet), added 2026-12-09 from O17 and O20. files: `ios/ACEKit/Sources/ACEKit/{ShortcutWait,DeviceCardNotes}.swift`, their two test files, `ios/ACE/Device/DeviceWrittenStore.swift`, the lines of `ios/ACE/App/AppModel.swift` that hold `lastShortcutCard` and `deviceNotes`, `ios/ACEUITests/DeviceNoteTests.swift`. spec: a Shortcut's answer (`ace://x/shortcut/...`) is taken once and only within 10 minutes of his tap on that Shortcut's card (`ShortcutWait`, a pure type with the clock passed in; any status uses the wait up); the cards that added a reminder or a calendar block are kept across restarts with their sentence (`UserDefaults` key `ace.device.written`, the last 200, nothing read or written in fixture mode, Debug-only `-ACEDeviceWrittenReset`). This changes one sentence of 4.16: a Shortcut's result is drawn under its card only when it comes back within 10 minutes of the tap, and only once. done-when: package tests at least 12 above main, 0 failures; `DeviceNoteTests`, `DeviceTests`, `ThreadTests` 0 failures; the Release build has no `ACEDeviceWrittenReset`; `grep -rn 'lastShortcutCard' ios/ACE | wc -l` gives 0.
- [x] T53b (sonnet), commit `d3b88f5`, merged `df878ea` — a Shortcut's answer counts once and only within ten minutes of his tap; a card that added its reminder or calendar block stays off after a restart. `ShortcutWait` (ACEKit, a pure type with the clock passed in: `start(message:button:now:)`, `take(now:)` forgets the card whatever the answer and returns it only from 0 to 600 seconds after the tap) replaces `lastShortcutCard`; `DeviceCardNotes` keeps the cards that wrote (`WrittenCard`, the last 200, `kept`, `init(kept:)`); `DeviceWrittenStore` (`UserDefaults` key `ace.device.written`; nothing read or written in fixture mode; Debug-only `-ACEDeviceWrittenReset`). Message ids on the server are random, so a kept card never meets another message with its id.
  - Run by the orchestrator. Package: 478 tests (17 new) and the 75 XCTest tests, 0 failures. Five planted bugs in a copy of the package, each caught: an answer does not forget the card, so a second answer is taken too (2 tests fail); no ten-minute window (3 fail); the kept list never drops the oldest (2 fail); a done reminder is written for this run but not kept (4 fail); cards read at launch are listed but not written (5 fail).
  - On `ACE-T40`, server on 4172: `DeviceNoteTests`, `DeviceTests`, `ThreadTests`: 23 tests, 0 failures. Planted in the app (the kept list is never saved; a stray Shortcut answer is written under every message's first Shortcut card): `testWrittenCardStaysOffAfterRestart` and `testStrayShortcutAnswerDrawsNothing` fail. The Release build for the simulator succeeds and its binary has none of `ACEDeviceWrittenReset`, `ACEDeviceFake`, `ACEOpenURL`. `grep -rn 'lastShortcutCard' ios/ACE | wc -l` gives 0.
  - One sentence of 4.16 changed with it (above, in the device outcomes). Live tests that tap a reminder or calendar card pass `-ACEDeviceWrittenReset`.
- [x] T52 (opus), commit `2a0a433`, merged `26b81b9` — Stage 7 cross-checks on the simulator, the stage 7 demo and the owner's guide. `ios/ACEUITests/StageSevenTests.swift`: a reminder by voice with "Add reminder" said back; the same through the ChatGPT plan and the relay (the OpenAI stand-in's log: `responses` 2, `bad_requests` 0, `token_in_url` 0); a spoken question answered by the stub and listening again; a shared one-line item filed before the first spoken turn, which still completes; a screenshot test for `scripts/shots.sh`. `scripts/demo.sh`: `ACE_DEMO=stage7` with `ACE_OPENAI_PORT` (default 4391) and `ACE_VOICE_SCRIPT`; an unknown mode exits 2. `scripts/shots.sh`: targets `voice`, `chatgpt`, `device`. `docs/SETUP.md` (new, for the owner, six steps): put ACE on the iPhone; make the account first and sign in at once (O14); switch "Allow new users to sign up" off, leave "Confirm email" on; connect ChatGPT; the permissions; the optional extras. `docs/DEPLOY.md` and `README.md` carry Stage 7's lines.
  - Run by the orchestrator on the branch merged with `main` (chat sharing, T53b and the copy fixes in), `ACE-T40`, server on 4162, the OpenAI stand-in on 4192: `StageSevenTests` 4 passed, 1 skipped (the screenshot), 0 failures. Two planted bugs in the app (a spoken button is not run; a shared one-line item is dropped in the drain): `testVoiceReminderSaidBack`, `testVoiceReminderThroughChatGPT` and `testSharedEntryThenVoiceTurn` fail, and so does `ControlsTests.testSharedEntryIsFiledOnce`, which is the check Stage 8's T70 entry points to. `ACE_DEMO=stage7 ACE_PORT=4162 ACE_OPENAI_PORT=4192 ACE_SIM=ACE-T40 sh scripts/demo.sh` exits 0 with the app running; port 4127 appears in the script only as the default of `ACE_PORT`. `grep -ciE 'sb_secret_|sk-|password:' docs/SETUP.md` gives 0; the guide was read in full and asks him for no secret.
  - The builder's own combined run of its classes on its branch: 36 tests, 3 skipped, 0 failures, after a first run spoiled by the Mac sleeping. UI-ALL on the tree with all of Stage 7 and Stage 8 is T71's first done-when (Stage 8).
  - Left by T52 and placed: `ChatGPTTests.tearDown` left its ChatGPT record behind (it launched on Brief, where the reset is never read): fixed by the orchestrator in `18cfde9`. Note 14 (the three calendar sentences): fixed by the orchestrator in `bb24611`. Notes 15 and 16 (two test classes fall back to port 4127; `testPendingShowsPulsingMark` is fragile under load) go to Stage 8's T71; note 11 (the 250 ms limits in `server/test/desk/mask.test.ts`) to T72.
