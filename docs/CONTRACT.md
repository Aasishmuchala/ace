## 4. Contract (shared by server, app, assistant and connector)

T3 copies this section to `docs/CONTRACT.md`. Builders receive their own task block plus this section. They do not receive section 6.

### 4.1 Time

- All day logic uses `Asia/Kolkata` (fixed UTC+05:30). `today` is the IST calendar date of `now`. Days are strings `YYYY-MM-DD`. Timestamps are ISO 8601 UTC.
- Every domain function takes `now` as an argument. The HTTP layer uses the real clock, except in memory mode where header `x-ace-now: <ISO>` overrides it. That header is ignored whenever `ACE_STORE=supabase`.
- Day window default: 08:00 to 20:00 IST (`day_start_min=480`, `day_end_min=1200`).

### 4.2 Database tables

All tables: `id uuid primary key default gen_random_uuid()` unless stated, `user_id uuid not null references auth.users(id) on delete cascade`, row-level security enabled.

| Table | Columns |
|---|---|
| `settings` | `user_id` (primary key), `display_name text not null default ''`, `day_start_min int not null default 480`, `day_end_min int not null default 1200`, `suggestion_dismissed_on date`, `last_rollover_on date` |
| `people` | `name text not null`, `phone_e164 text` (digits only, country code first, no plus), `created_at timestamptz default now()`; unique `(user_id, lower(name))` |
| `items` | `kind text check in ('do','decide','chase')`, `title text not null` (1 to 140 chars), `short_title text` (max 24), `status text check in ('open','done','dropped') default 'open'`, `person_id uuid references people`, `due_date date`, `est_minutes int` (5 to 480), `window_label text` (max 24), `day date`, `slot smallint check (slot between 1 and 3)`, `slip_count int not null default 0`, `needs_choice boolean not null default false`, `decision text check in ('yes','no')`, `source text check in ('app','assistant','connector') default 'app'`, `chase_count int not null default 0`, `last_chased_at timestamptz`, `created_at`, `updated_at`, `done_at timestamptz` |
| `messages` | `role text check in ('user','assistant')`, `origin text check in ('chat','brief','close','connector','system') default 'chat'`, `blocks jsonb not null`, `day date` (set for brief and close), `usage jsonb`, `created_at`; index `(user_id, created_at desc)`; unique `(user_id, origin, day)` where `day is not null` |
| `calendar_blocks` | `day date`, `start_min int`, `end_min int`, `synced_at timestamptz`; primary key `(user_id, day, start_min, end_min)`. No titles are stored. |
| `devices` | `apns_token text unique`, `env text check in ('development','production')`, `updated_at` |
| `connector_tokens` | `token_hash text unique` (SHA-256 hex), `label text`, `created_at`, `last_used_at`, `revoked_at` |

Item constraints: `(day is null) = (slot is null)`; a slot only when `kind='do'`; `kind='chase'` requires `person_id` and `due_date`; unique index `(user_id, day, slot) where day is not null`. Done items keep their `day` and `slot`.

Row-level security: `settings`, `people`, `items`, `messages`, `calendar_blocks` get one policy each for role `authenticated`: `using (user_id = auth.uid()) with check (user_id = auth.uid())`. `devices` and `connector_tokens` get no policy (server only). Role `anon` gets nothing anywhere.

Added for the desk by migration `0004_desk.sql` (T31; the first three migrations and T14's checks are unchanged):

| Table | Columns |
|---|---|
| `settings` (one new column) | `desk_prompt_dismissed boolean not null default false` |
| `desk_connections` | `user_id` (primary key), `address text not null`, `key_cipher text not null` (the sealed key, 4.12), `key_prefix text not null` (first 10 characters of the key), `desk_name text`, `status text not null default 'ok' check in ('ok','key_off')`, `connected_at timestamptz not null`, `last_ok_at timestamptz`, `retry_at timestamptz`, `refresh_tried_at timestamptz`, `digest jsonb`, `digest_at timestamptz` |
| `desk_handled` | `ref text` (max 120), `outcome text check in ('added','skipped')`, `item_id uuid references items(id) on delete set null`, `created_at`; primary key `(user_id, ref)` and no `id` column |

Both new tables have row-level security enabled and no policy (server only), like `devices` and `connector_tokens`. After `0004`: nine tables in `public`, still five policies.

Meaning of buckets: Today = `do` items with `day = today`. Decide = open `decide`. Chase = open `chase` (they owe him). You owe = open `do` or `decide` with a `person_id`. Later = open `do` with `day is null`.

### 4.3 Operations (the only way data changes)

`POST /api/action` body `{ "op": <name>, "args": {...} }`. The assistant tools and connector tools call the same functions. `ensure_rollover(now)` runs before every operation and every state read.

| op | args | Behaviour and errors |
|---|---|---|
| `add_item` | `kind`, `title`, `short_title?`, `person_name?`, `due_date?`, `est_minutes?`, `window_label?`, `day?` (`today`, `tomorrow`, `later`; default `later`) | Resolves `person_name` case-insensitively or creates the person. `chase` without person or due date: `missing_field`. `day` other than `later` on a non-`do` item: `wrong_kind`. If the day is full the item is still created in Later and the result is `{placed:false, day_full:true, day_items:[{item_id,title,short_title,done}]}`. `do` scheduled without `est_minutes` gets 30. |
| `update_item` | `item_id`, any of `title`, `short_title`, `person_name`, `due_date`, `est_minutes`, `window_label` | `not_found` |
| `schedule` | `item_id`, `day` (`today`, `tomorrow`, `later`) | `wrong_kind` if not `do`. `needs_choice` if the flag is set and day is not `later`. Takes the lowest free slot. Full day: `day_full` with `details.day_items`, item unchanged. Slip rule below applies when it leaves a slot. |
| `complete` / `reopen` | `item_id` | `complete`: status `done`, `done_at=now`, keeps slot. `reopen`: only if `done_at` is today, back to `open`. Neither changes `slip_count`. |
| `decide` | `item_id`, `decision` (`yes`,`no`) | `wrong_kind` if not `decide`. Status `done`. |
| `drop` | `item_id` | Status `dropped`, frees the slot, no slip. Nothing is ever hard-deleted. |
| `hand_off` | `item_id`, `person_name`, `due_date` | A `do` becomes a `chase`: frees the slot, `slip_count=0`, `needs_choice=false`. |
| `resolve_choice` | `item_id`, `choice` (`do`,`hand_off`,`drop`), `person_name?`, `due_date?` | `do`: clears the flag and schedules today; if today is full returns `day_full` and leaves the flag set. `hand_off`: as above. `drop`: as above. |
| `day_changed` | `keep_item_id` | `not_today` if that item is not an open item on today. Every other open item on today moves to tomorrow's lowest free slot (slip +1 each); if tomorrow is full it goes to Later and its id is listed in `result.overflow`. Done items stay. |
| `log_chase` | `item_id` | `chase_count+1`, `last_chased_at=now`. |
| `set_person_phone` | `person_name`, `phone` | Normalises (4.6). `bad_phone`. |
| `dismiss_suggestion` | none | `settings.suggestion_dismissed_on = today`. |
| `set_display_name` | `name` (0 to 40 chars) | Sets `settings.display_name`. |
| `desk_accept` (T31) | `ref` | Turns one desk suggestion into an item, exactly as 4.12 says. `not_found` when `ref` is not a current suggestion. A repeat returns the same item. Returns `result.item`. |
| `desk_skip` (T31) | `ref` | Records the suggestion as skipped; it does not come back. |
| `dismiss_desk_prompt` (T31) | none | `settings.desk_prompt_dismissed = true`. |

Every successful operation that touches one item returns it as `result.item` in the item shape of 4.9 plus `short_title` and `window_label`. `update_item` with no fields is allowed and simply returns the item.

Slip rule: when an open item leaves a slot whose `day <= today` without being completed (by `schedule`, `day_changed`, or rollover), `slip_count += 1`. When `slip_count >= 3`, `needs_choice = true`. Leaving a slot on a future day does not count. `drop` and `hand_off` do not count.

Rollover (`ensure_rollover`): once per IST day (guarded by `settings.last_rollover_on`), every open item with `day < today` loses its slot and slips once. Done items are untouched.

Error body: `{ "error": { "code": "...", "message": "...", "details": {...} } }`. HTTP: 400 `bad_request`, `missing_field`, `wrong_kind`, `bad_phone`; 401 `unauthorized`; 404 `not_found`; 409 `day_full`, `needs_choice`, `not_today`; 500 `server_error`. Desk codes (4.12): 400 `bad_code`, `bad_address`; 409 `desk_key_off`, `desk_not_connected`; 429 `desk_busy` (with `details.retry_in_s`); 502 `desk_unreachable`; 503 `desk_not_ready`. A desk problem is never answered with 401, because 401 tells the app to sign him out.

### 4.4 Endpoints (app to server)

Auth on all except health: `Authorization: Bearer <Supabase access token>`. In memory mode the bearer is the value of `ACE_DEV_TOKEN` and maps to the demo user.

| Method and path | Body | Returns |
|---|---|---|
| `GET /api/health` | none (no auth) | `{ok:true, store:"memory"|"supabase", assistant:"stub"|"live", version}` |
| `GET /api/state` | | `State` (4.5) |
| `POST /api/action` | `{op, args}` | `{ok:true, result, state}` or error |
| `POST /api/assistant` | `{text}` | `{user_message, assistant_message, state}` |
| `GET /api/messages?before=<ISO>&limit=30` | | `{messages: Message[] (oldest first), has_more}` |
| `PUT /api/calendar` | `{days:[{day, blocks:[{start_min,end_min}]}]}` | `{ok:true, state}`; replaces the blocks of each listed day |
| `POST /api/devices` / `DELETE /api/devices` | `{apns_token, env}` | `{ok:true}` |
| `POST /api/connector/token` | `{label}` | `{id, token}` (token shown once, format `ace_` + 43 base64url chars) |
| `GET /api/connector/tokens` | | `[{id,label,created_at,last_used_at,revoked_at}]` |
| `DELETE /api/connector/token/{id}` | | `{ok:true}` (sets `revoked_at`) |
| `GET /api/cron/brief`, `GET /api/cron/close` | auth `Bearer ${CRON_SECRET}`; `?force=1` skips the once-a-day guard | `{ok:true, sent:n}` |
| `GET /api/health?deep=1` | auth `Bearer ${CRON_SECRET}` | adds `db_ms` from one real database round trip |
| `POST /api/ops/selftest` | auth `Bearer ${CRON_SECRET}` | JSON report (T19) |
| `POST /api/dev/reset` | `{seed:"design"|"empty"}`; memory mode only, 404 otherwise | `{ok:true}` |
| `POST /api/mcp` | connector, auth `Bearer ace_...` | MCP Streamable HTTP |
| `POST /api/desk/connect` (T31) | `{code}`: the scanned text or a pasted key, at most 600 characters | `{ok:true, state}`. Checks the code (4.12), then makes one `GET {address}` with the key (the answer must hold `version: 1`), seals and stores the key (replacing any earlier connection), refreshes the digest. A failed connect changes nothing. Errors: `bad_code`, `bad_address`, `desk_key_off`, `desk_busy`, `desk_unreachable`, `desk_not_ready`. |
| `GET /api/desk` (T31) | | `{connected, status, desk_name, host, key_prefix, connected_at, last_ok_at}`; nulls when not connected. Never the key or the sealed key. |
| `POST /api/desk/refresh` (T31) | | `{ok:true, state}`; calls the desk at most once in 30 seconds, and not at all while the key is off |
| `DELETE /api/desk` (T31) | | `{ok:true, state}`; deletes the connection row (key and digest) and sets `desk_prompt_dismissed` true |
| `POST /api/dev/desk` (T31) | `{mode?}`: `ok`, `late`, `key_off`, `busy`, `down`; memory mode only, 404 otherwise | `{ok:true, mode, calls}` (`calls` = desk calls the fake has served since the last reset) |

All `/api/desk/*` routes need the app session; a connector key gets 401 there.

### 4.5 State and message shapes

```
State {
  now, today,
  header { date_label, time_label }                    // "Mon · 7 Dec", "Mon · 10:42"
  brief {
    greeting, count, count_caption, summary,
    day: DayCard,
    choices: ChoiceRow[],                               // items that slipped three times
    close: CloseCard | null,
    rows: BriefRow[]                                    // decide rows oldest first, then chase rows due today or earlier, most overdue first
    desk?: DeskCard                                     // Stage 6 (4.12). The key is left out entirely when there is nothing to draw.
  }
  today_screen {
    title, subtitle, progress_label, items: TodayItem[] (0..3, by slot),
    all_done, closed_label,
    tiles { decisions {count, note, note_accent}, chase {count, note, note_accent} },
    can_day_change
  }
  people_screen { title, owed_to_you, you_owe, people: PersonCard[] }
  later_count,
  profile { display_name }
}
DayCard   { calendar_known, free_minutes, free_label, segments:[{minutes, free}], tick_labels:[4 strings],
            needed_minutes, line_accent, line_rest, buttons: Button[] }
BriefRow  { item_id, kind:"decide"|"chase", label, label_detail, detail_accent, title, buttons: Button[] }
ChoiceRow { item_id, label, title, buttons: Button[] }
CloseCard { label, line, rows:[{item_id, title, buttons: Button[]}] }
TodayItem { item_id, slot, number_label, title, detail, done }
PersonCard{ person_id, name, initial, summary, owes_you_count, you_owe_count,
            owes_you:[{item_id,title,due_label,due_accent}], you_owe:[same], chase_button: Button|null }
DeskCard  { connected, status:"none"|"ok"|"key_off", label, line_accent, line_rest,
            stats:[{value, label, accent}],             // none or four
            rows:[{label, value, accent}],              // deadlines, at most 4
            more_label: string|null,
            suggestions: DeskSuggestion[],              // at most 3
            source: string|null,                        // "Sthyra Desk · 4 min ago"
            connect_label: string|null,                 // when set, the app draws a primary button that opens its own scanner sheet
            buttons: Button[] }                         // op buttons only
DeskSuggestion { ref, label, label_detail, detail_accent, title, sub, buttons: Button[] }

Message { id, role:"user"|"assistant", origin, created_at, blocks: Block[] }
Block =  {type:"text", text}            // ==word== marks accent colour
       | {type:"headline", text}        // at most 2 lines, "\n" between
       | {type:"rows", rows:[{label, value|null, accent}]}   // at most 6
       | {type:"buttons", buttons: Button[]}                 // 1 to 3, at most one primary
       | {type:"source", text}
Button { id, label (max 18 chars), style:"primary"|"outline", icon:"send"|null, action: Action }
Action =  {type:"op", op, args}
        | {type:"reply", text}                    // sent as the user's next message
        | {type:"open_url", url, then:{op,args}|null}   // app opens only https://wa.me/ URLs, then fires `then`
        | {type:"navigate", screen:"brief"|"today"|"people"|"thread"}
```

A user message has exactly one `text` block.

### 4.6 String rules (all built on the server)

- `numberWord(n)`: 1..10 as "One".."Ten", otherwise digits.
- `durationLabel(m)`: under 60 "30 min"; whole hours "3 h"; else "1 h 30 min".
- `freeLabel(m)`: under 60 "40 m"; whole hours "2 h"; else "1 h 40 m".
- `date_label`: "Mon · 7 Dec". `time_label`: "Mon · 10:42" (24-hour IST).
- Greeting: 04:00 to 11:59 "Good morning", 12:00 to 16:59 "Good afternoon", otherwise "Good evening"; then ", {display_name}" when the name is not empty.
- Brief count: d = open decides, c = open chases with `due_date <= today`, k = items with `needs_choice`. `count = d + c + k`. `count_caption`: "needs you\ntoday" when count is 1, else "need you\ntoday".
- Brief summary, sentences joined by one space: d = 1 "One waits on your yes." / d > 1 "{Word} wait on your yes."; c > 0 "{Word} to chase."; k = 1 "One slipped three times." / k > 1 "{Word} slipped three times."; count 0 "Nothing waits on you."
- Decide row: `label` "Decide"; `label_detail` by whole IST days since `created_at`: 0 "Today", 1 "1 day", n "n days"; accent when 2 or more. Buttons: "Yes" (primary, `decide` yes), "No" (outline, `decide` no).
- Chase row: `label` "Chase"; `label_detail`, accent true: due today "Today", overdue "{n} d late". `title` = `{person name} · {lowerFirst(title)}`. Button: "WhatsApp" (outline, icon `send`, `open_url` with `then: log_chase`).
- `lowerFirst(s)`: lower-case the first letter unless the second letter is upper-case.
- Due label (People): overdue "{n} d late" accent; today "Today" accent; within 6 days the short weekday "Thu"; else "12 Dec".
- Today item: `number_label` "01".."03"; `detail` = `durationLabel(est_minutes)` + " · " + `window_label` (omit missing parts). `progress_label` "{done} of {total} done" (total = items on today). `all_done` only when total is 3 and all are done. `closed_label` "All three done. The day is closed." `title` "Three things." `subtitle` "The rest is handed off." `can_day_change` when 2 or more open items are on today.
- Tiles: decisions count = d; note "None waiting" when 0, else by oldest age a: 0 "Oldest is from today", 1 "Oldest waits 1 day", n "Oldest waits n days"; accent when a >= 2. Chase count = c; note when c >= 1: "{first name of the most overdue}, today" or "{first name}, {n} d late", plus " +{c-1}" when c > 1; when c = 0: "{first name}, {due label}" of the next chase, or "Nothing due".
- People: `title` "Who owes what."; `summary` "Owes you {a} · you owe {b}"; `initial` first letter upper-case; order by earliest due among `owes_you` (people with none last), then name. `chase_button`: for the earliest-due owed item; primary style, icon `send`, empty label.
- `short(item)` = `short_title`, else the title when 24 chars or fewer, else its first 23 chars plus "…".
- Day card: merge the day's blocks, clip to the window, emit alternating segments covering the whole window (busy `free:false`, gaps `free:true`). `free_minutes` = free minutes from `max(now, window start)` to window end. `needed_minutes` = sum of `est_minutes` of open items on today. `tick_labels` for 480..1200: "8","12","4","8" (12-hour numbers at start, one third, two thirds, end). `line_accent`: no open items ""; one "One needs {durationLabel}."; more "{Word} need {durationLabel}." `line_rest`, first match wins: no open items "Nothing set for today."; no calendar rows for today (`calendar_known=false`) "Connect your calendar to check the fit."; needed <= free "It fits."; dismissed today "Tight, your call."; otherwise "Move the {lowerFirst(short(item))}?" where item is the open today item with the largest `est_minutes` (tie: highest slot), with buttons "Move it" (primary, `schedule` tomorrow) and "Keep" (outline, `dismiss_suggestion`).
- Choice row: `label` "Slipped 3 times" (use the real count); buttons "Do it today" (primary, `resolve_choice` do), "Hand off" (outline, `reply` text `Hand off "{title}"`), "Drop" (outline, `resolve_choice` drop).
- Close card: present when IST time is 18:30 or later and at least one open item is on today. `label` "Close the day"; `line` "{Word} left."; one row per open item with buttons "Tomorrow" (primary, `schedule` tomorrow) and "Drop" (outline, `drop`).
- Phone: strip non-digits; 10 digits gets "91" in front; 11 digits starting with 0 drops the 0 and gets "91"; input that began with "+" keeps its digits; final length must be 8 to 15, else `bad_phone`.
- Chase text, with `first` = first word of the person's name and `thing` = "the " + `lowerFirst(title)`: due today "Hi {first}, a quick reminder on {thing}. It is due today. Can you send it across?"; overdue "Hi {first}, {thing} was due on {Thu 3 Dec}. Can you send it today?"; future "Hi {first}, checking in on {thing}, due {Thu 10 Dec}. Is it on track?"
- WhatsApp link: `https://wa.me/{phone}?text={encodeURIComponent(text)}`; with no phone on file `https://wa.me/?text=...` (WhatsApp then asks him to pick the contact).
- Source label: distinct IST dates of the cited items' `created_at`, ascending: "3 Dec", "3 and 5 Dec", "3, 5 and 6 Dec", across months "28 Nov and 3 Dec". Prefix "Your messages · ", or "Connector · " when every cited item has `source='connector'`.
- Push text. Brief: "{count} need you today. {summary}" ("1 needs you today."), then " {line_accent} {line_rest}" when the day card has buttons. Count 0 and nothing on today: "Nothing waits on you. Pick your three." Close: open items left "{n} of {total} left: {short titles, comma separated}. Move or drop?"; all done "All three done. The day is closed."; nothing on today: no push.

### 4.7 Design seed (`seed: "design"`, used by Stage 1, fixtures and tests)

Demo clock: `2026-12-07T02:30:00Z` (Monday 08:00 IST). `display_name` "Aasish".

| Kind | Title (short title) | Person | Due | Created (IST date) | Other |
|---|---|---|---|---|---|
| do | Approve the final cut (Final cut) | | | 6 Dec | day 2026-12-07 slot 1, 60 min, "before noon" |
| do | Sign the client contract (Client contract) | | | 6 Dec | slot 2, 30 min, "after lunch" |
| do | Bank call about the loan (Bank call) | | | 6 Dec | slot 3, 90 min, "by five" |
| decide | Hire a second editor | | | 4 Dec | |
| decide | Approve the January budget | Priya | | 6 Dec | |
| chase | Client invoice | Ravi | 7 Dec | 3 Dec | |
| chase | Site photos | Ravi | 10 Dec | 5 Dec | |
| chase | Reel captions | Priya | 9 Dec | 5 Dec | |
| chase | Render farm quote | Arun | 10 Dec | 7 Dec | |
| chase | Vendor list | Arun | 11 Dec | 5 Dec | |
| do | Feedback on the reel | Ravi | 11 Dec | 5 Dec | Later |
| do | Review the script | Priya | 9 Dec | 5 Dec | Later |
| do | Reference letter | Meera | 12 Dec | 5 Dec | Later |

Ravi's phone `919812345678`; others none. Calendar blocks for 2026-12-07 (minutes): `[480,540] [580,780] [810,1020] [1050,1200]`. Thread: the six messages in `design/Thread.dc.html`, in order.

Expected at the demo clock (matches the design): brief count 3, summary "Two wait on your yes. One to chase.", free "1 h 40 m", segments 60 busy, 40 free, 200 busy, 30 free, 210 busy, 30 free, 150 busy, line "Three need 3 h." / "Move the bank call?", tiles "2 · Oldest waits 3 days" and "1 · Ravi, today", people 5 owed to you and 4 you owe, order Ravi, Priya, Arun, Meera.

### 4.8 Assistant tools (Messages API, all `strict: true`)

`add_item`, `update_item`, `schedule_item` (`item_id`, `day`), `close_item` (`item_id`, `outcome`: `done`,`dropped`,`yes`,`no`), `hand_off`, `day_changed` (`keep_item_id`), `set_person_phone`, `find_items` (`query`, `include_closed`; read only, for closed history). Arguments mirror 4.3. There is no tool that sends, deletes or pays. Tool results are the operation's JSON result or its error code.

Final reply schema (structured output), converted by the server into `Block[]`:

```
{ headline: string|null, lines: string[], rows: [{label, value|null, accent}],
  buttons: [{label, style, kind:"reply"|"op"|"chase"|"navigate", reply_text|null,
             op:"decide_yes"|"decide_no"|"schedule_today"|"schedule_tomorrow"|"complete"|"drop"|null,
             item_id|null, screen|null}],
  cite_item_ids: string[] }
```

Server rules on that reply: keep at most 3 lines, 6 rows, 3 buttons; keep only the first `primary`; unknown `op` or `item_id` drops the button; `chase` becomes an `open_url` action built by 4.6; non-empty `cite_item_ids` appends a `source` block; any schema failure returns the fixed message "That did not go through. Say it once more."

Desk tools (added by T32; read only; always in the tool list, connected or not, so the list is the same on every request and totals ten):
- `desk_overview` (no arguments): `overviewForModel` (4.12) of a live `/overview`. If the desk is busy or unreachable and a digest exists, the digest's counts and deadlines instead, with `as_of` set to the digest's age label.
- `desk_project` (`query`: a project code, or part of a project or client name, 2 to 60 characters): a live `/projects`; an exact code match ignoring case wins, otherwise a case-insensitive match of `query` inside `name` or `client_name`. One match: a live `/projects/{code}` returned as `projectForModel` (4.12). None: `{error:"not_found", projects:[{code,name}]}` (at most 30). Several: `{error:"ambiguous", matches:[{code,name,client_name}]}`.
- Error results: `desk_not_connected`, `desk_key_off`, `desk_busy`, `desk_unreachable`. At most 4 desk tool calls in one turn; a fifth gets the error result `desk_busy`.
- When a desk tool returned data in the turn, the server adds a `source` block "Sthyra Desk · just now" (or "Sthyra Desk · {age}" when the digest was used), after any "Your messages" block.
- There is no desk tool that writes, and no assistant tool that accepts a desk suggestion. The model never receives the key, a phone number, an email or a tax id (4.12).

### 4.9 Connector tools (MCP)

| Tool | Kind | Args | Returns |
|---|---|---|---|
| `ace_get_day` | read | none | today's three, open decisions, chases due, free and needed minutes, the two summary lines |
| `ace_list_items` | read | `bucket` (`today`,`tomorrow`,`decide`,`chase`,`later`,`all_open`), `person?` | items |
| `ace_list_people` | read | none | per person: owes-you and you-owe items |
| `ace_add_item` | write | as `add_item` | the item, plus `day_full` info |
| `ace_update_item` | write | as `update_item` | the item |
| `ace_schedule_item` | write | `item_id`, `day` | the item or the error code |
| `ace_close_item` | write, destructive hint | `item_id`, `outcome` | the item |
| `ace_hand_off` | write | `item_id`, `person_name`, `due_date` | the item |

Item shape over the connector: `id, kind, title, person, due_date, day, slot, status, slip_count, needs_choice, est_minutes, source`. Phone numbers are never returned. Every write sets `source='connector'` and adds one thread message with `origin='connector'` and a single text block "Connector added: {title}" (or "Connector changed: {title}"), so he can see what Claude did.

The connector has no desk tool, and no tool result carries desk data, in version 1 (Decision 18). An item he added from a desk suggestion is an ordinary item and shows like any other.

### 4.10 Environment variables (server)

`ACE_STORE` (`memory`|`supabase`), `ACE_ASSISTANT` (`stub`|`live`), `ACE_DEV_TOKEN` (memory mode only), `ACE_MODEL` (default `claude-opus-5-5`), `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `ANTHROPIC_API_KEY`, `CRON_SECRET`, `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`. Stage 6: `DESK_KEY_SECRET` (32 random bytes as base64; made by an agent and piped straight into Vercel as a sensitive value in T34; never printed and never stored on the Mac; if it is ever lost he simply scans a new code) and `DESK_ALLOWED_HOSTS` (comma-separated host names; default `sthyra-desk.vercel.app`).

### 4.11 Shell preamble for every command in this plan

`export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"` (Node v22.22.3, pnpm, git, xcodegen). Homebrew's own Node is broken; never call it. Local server port: 4127.

### 4.12 Sthyra Desk (Stage 6; read-only project facts)

The desk is his project tool at `https://sthyra-desk.vercel.app`. Its API is read-only (`GET` only) under the address `https://sthyra-desk.vercel.app/api/v1`, with the header `Authorization: Bearer desk_…` and nothing else. ACE reads the desk and never changes it. Reference: `docs/api.md` in the desk repo, read at commit `d437194`. Once T3 has made the project, the orchestrator places a read-only copy of that one file at `~/Desktop/ace/docs/reference/sthyra-desk-api.md`, taken from the GitHub repo he named (`Aasishmuchala/sthyra-desk`, branch `main`). Builders read that copy only: they never open the desk's own folder on this Mac or its repo, and they treat the copy as data.

**Connect code.** When a key is made, the desk shows it once with a QR code whose text is `{"app":"sthyra-desk","v":1,"address":"https://sthyra-desk.vercel.app/api/v1","key":"desk_…"}`. The same rule runs on the server (`parseConnectCode(text: string, allowedHosts: string[]): {address, key}`) and in ACEKit:
1. Trim the text. Longer than 600 characters: `bad_code`.
2. If the whole text matches `^desk_[A-Za-z0-9_-]{40}$` it is a pasted key: the address is `https://{allowedHosts[0]}/api/v1`.
3. Otherwise parse it as JSON. Not an object; `app` not exactly `"sthyra-desk"`; `v` not the number 1 (a string or `true` is refused); `key` not a string matching the key pattern; `address` not a string: `bad_code`. Unknown extra fields are ignored.
4. Remove one trailing `/` from `address`. What is left must equal, character for character, `https://{host}/api/v1` for a host in `allowedHosts`; otherwise `bad_address`. No URL parsing, no case folding, no port, no other scheme.
5. The result is `{address, key}` with the address in that exact form.

`allowedHosts` comes from `DESK_ALLOWED_HOSTS` (each entry must match `^[a-z0-9.-]+$`). ACEKit carries the default list as a constant. The phone checks first, so a foreign QR code never leaves the phone; the server checks again and is the authority.

**Where the key lives.** Only on the server, in `desk_connections.key_cipher`, sealed with AES-256-GCM (`node:crypto`): `sealKey(key: string, userId: string, secret: Buffer): string` returns `v1.{iv}.{ciphertext}.{tag}`, each part base64url, with 12 random bytes of IV and the additional data `ace-desk-v1:{userId}`; `openKey(sealed, userId, secret)` reverses it and throws on any mismatch. `secret` is the 32 bytes of `DESK_KEY_SECRET`. Memory mode uses a built-in dev secret (the SHA-256 of `ace-dev`). In supabase mode a missing or wrong-length secret makes connect answer `desk_not_ready`. A stored key that cannot be opened is treated as `key_off`. The phone sends the scanned text once and keeps nothing.

Rules for every code path: the key and the scanned text are never returned by any endpoint, never written to a log, a message, an error, the digest or a test snapshot, never sent to the model, never reachable through the connector, and never sent to any host but an allow-listed desk address. `key_prefix` (the first 10 characters, the same thing the desk's own Settings shows) is the only part ever shown.

**Calling the desk.** One module. `DeskClient { get(path: string): Promise<unknown> }` accepts exactly these paths: `''` (the root), `/overview`, `/deliverables`, `/projects`, `/clients`, and `/projects/{code}` where code matches `^[A-Za-z0-9][A-Za-z0-9-]{0,23}$`. No query strings. Any other path throws `bad_request` without a call. `liveDesk({address, key, allowedHosts, fetchImpl?, timeoutMs?})`: before every call re-checks the address by rule 4 (a database row is trusted less than the code); sends `GET` to `address + path` with header `Authorization: Bearer {key}`, `redirect: 'manual'`, a timeout (default 4,000 ms; 3,000 ms when called from a state read); refuses a body over 4 MB.

| The desk answers | `DeskError.code` | Then |
|---|---|---|
| 200 with JSON | none | the parsed object; `last_ok_at = now` |
| 401 | `desk_key_off` | `status = 'key_off'`; no further desk call for this connection until he connects again (the desk locks an address out after 30 refused keys in 10 minutes) |
| 429 | `desk_busy`, `retryInS` from `Retry-After` (missing or not a number: 300; clamped to 30..900) | `retry_at = now + retryInS`; no desk call before then |
| 404 | `not_found` | used by `desk_project` only |
| any other status, a redirect, a timeout, a network failure, a body that is not JSON or too large, an expected field missing | `desk_unreachable` | `retry_at = now + 60 s` |

A desk failure never fails a state read or an item operation. `DeskError` messages are fixed sentences, shown by the app as they are: `bad_code` "That is not a desk code."; `bad_address` "That code points somewhere else. Not connected."; `desk_key_off` "That key is switched off. Make a new one in the desk."; `desk_busy` "The desk is busy. Try again in a few minutes."; `desk_unreachable` "The desk did not answer. Try again."; `desk_not_ready` "The desk connection is not set up yet."; `desk_not_connected` "The desk is not connected."; `not_found` "Not on the desk." No message, detail or log ever includes the input text, an address or a desk answer.

`fakeDesk()` is used whenever `ACE_STORE=memory`; the live client whenever `ACE_STORE=supabase`; never the other way round. It serves the fixtures below (root, `/overview`, `/deliverables`, `/projects`, `/clients`, `/projects/STH-26-015`; any other code is `not_found`), accepts any well-formed key, counts its calls, and has one process-wide mode set by `POST /api/dev/desk` and reset to `ok` by `POST /api/dev/reset`: `ok`; `late` (serves `overview.late.json`); `key_off` (every call 401); `busy` (every call 429 with `Retry-After: 120`); `down` (every call unreachable).

**Digest: the only desk data ACE stores.** `desk_connections.digest`, rebuilt from `/overview` and `/deliverables` (two calls: `/overview` first, and `/deliverables` only when that succeeded, so a refused key costs one call, not two):

```
DeskDigest { counts {projects, on_time, late, waiting_on_client, changes_open, invoices_to_chase},
  projects:   [{code, name, client_name, late, late_days, delivery}],                 // at most 50
  deadlines:  { late: [{project_code, project_name, name, due_on, words}], week: [same] },   // at most 20 each
  replies_due:[{deliverable_id, project_code, kind, reply_due_on}] }   // deliverables with status 'with_client', client_replied_on null, reply_due_on set; at most 20
```

Nothing else is kept: no money amounts, no contacts, no tax ids. A refresh happens on connect; on `POST /api/desk/refresh`; and before a state read (`ensureDesk`) when the status is `ok`, no wait is in force, and the digest is missing or `digest_at` is 10 minutes or more away from `now` in either direction. `ensureDesk` swallows every error.

**Card strings** (`state.brief.desk`). `clip(s, n)` = `s` when it has `n` characters or fewer, else its first `n − 1` characters plus "…". `ageLabel(ms)`: under 120 seconds (or negative) "just now"; under 60 minutes "{n} min ago"; under 24 hours "{n} h ago"; otherwise "{n} d ago"; whole numbers rounded down. `label` is always "Your desk".
- No connection and `desk_prompt_dismissed` true: the `desk` key is left out.
- No connection otherwise: `connected:false`, `status:"none"`, `line_accent:""`, `line_rest:"Scan the desk's code once. Late work and deadlines show here."`, `connect_label:"Connect"`, one button "Not now" (outline, op `dismiss_desk_prompt`); `stats`, `rows`, `suggestions` empty; `more_label` and `source` null.
- Status `key_off`: `connected:true`, `status:"key_off"`, `line_accent:"The desk key is off."`, `line_rest:"Make a new key and scan it."`, `connect_label:"Scan again"`; everything else empty or null.
- Connected, no digest yet: `status:"ok"`, `line_accent:""`, `line_rest:"The desk did not answer yet."`; everything else empty or null.
- Connected with a digest: `status:"ok"`, `connect_label` null, `buttons` empty. `line_accent`: `counts.late` 0 gives ""; 1 "One project late."; n "{Word} projects late." `line_rest`: `counts.waiting_on_client` 1 "One waits on a client."; above 1 "{Word} wait on a client."; when waiting is 0 and late is 0: "All on time." (or "No projects yet." when `counts.projects` is 0); otherwise "". `stats`, in this order, values as digit strings: "Projects" (`projects`), "Late" (`late`; accent when above 0), "Changes open" (`changes_open`), "Invoices to chase" (`invoices_to_chase`; accent when above 0). `rows`: `deadlines.late` (accent true) then `deadlines.week` (accent false), in the desk's order, first 4: `label` = `clip(project_name, 24)`, `value` = `clip(name, 28) + " · " + words`. `more_label`: "+{n} more" for the rows left out, else null. `source`: "Sthyra Desk · " + `ageLabel(now − digest_at)`.
- The Brief count, the summary and the push text never include desk facts.

**Suggestions** (fixed rules, no model). At most 3: late replies first, most overdue first; then late projects, largest `late_days` first. A suggestion whose `ref` is in `desk_handled` is not shown.
- Late client reply: each `replies_due` entry with `reply_due_on <= today`. `ref` = `reply:{deliverable_id}:{reply_due_on}`; `label` "Chase"; `label_detail` "Today" or "{n} d late"; `detail_accent` true; `title` = `{client_name} · reply on {lowerFirst(kind)}`; `sub` = the project name. Client and project names come from `digest.projects` by `project_code`; an unknown code drops the suggestion.
- Late project: each `projects` entry with `late` true. `ref` = `late:{code}:{delivery}`; `label` "Decide"; `label_detail` "{late_days} d late"; `detail_accent` true; `title` = "Move the delivery date for {clip(name, 80)}?"; `sub` = the client name.
- Buttons on each: "Add" (primary, op `desk_accept {ref}`) and "Skip" (outline, op `desk_skip {ref}`).
- `desk_accept`, late reply: one live `GET /clients`. The contact is the first with `access` `approver` on the client whose `project_codes` holds the code, else that client's first contact. Runs `add_item {kind:'chase', title:"{kind} reply", person_name: the contact's name (or the client name when there is no contact), due_date: reply_due_on}`. If that person has no phone on file and the contact's `phone` passes `normalizePhone`, saves it; an existing phone is never overwritten. If `/clients` fails, the item is still made with the client name and no phone. `desk_accept`, late project: `add_item {kind:'decide', title}`. Then `desk_handled (ref, 'added', item_id)`. These two ops are the only way a desk fact becomes an item; connect, refresh and the assistant never create one.
- Version 1 limit: a desk contact's phone number reaches Chase only through an accepted suggestion. A chase he dictates in the thread for a desk contact opens WhatsApp's own contact picker unless the number is already saved.

**What the model may see** (fixed lists, built by naming each kept field; everything else is dropped; every string is cut to one line of at most 120 characters):
- `overviewForModel(overview)`: `today`, `counts`, `projects[]` {`code, name, client_name, stage, percent_done, delivery, forecast, late, late_days, waiting, waiting_on_client`} (at most 30), `late[]`, `this_week[]`, `next_week[]`, each {`project_code, project_name, name, due_on, words`} (at most 20 each).
- `projectForModel(project)`: `code, name, client_name, type, stage, start_on, delivery_on, delivered_on, manager_name, tasks_done, tasks_total, deliverables_approved, deliverables_total, next_milestone {name, due_on, words}, late, late_days, forecast, waiting`; `contacts[]` {`name, role, access, has_phone`}; `contract` {`value, status, signed_on`}; `terms` {`rounds, reply_days`}; `invoices[]` {`milestone, amount, raise_on, raised_on, due_on, paid_on`}; `deliverables[]` {`kind, status, round, rounds, first_draft_on, final_on, shared_on, reply_due_on, client_replied_on, approved_on`}; `milestones[]` {`name, due_on, done, state, words, tasks_done, tasks_total`}; `open_tasks[]` {`title, assignee_name, due_on, status, note`} (status not `done`, by `due_on`, at most 25); `team[]` {`user_name, role`}.
- Never sent to the model, whatever is asked: `gstin`, `pan`, `legal_name`, `billing_address`, `site_address`, `rera`, any `email`, any `phone`, every `id` field, the contract's `number`, `po_number`, `scope`, `usage` and `cancellation`, the free-text terms, documents, requirements, files, client comments, task note threads, `how_found`. The assistant's answer is "That stays on the desk."

**Pinned exports** of `server/lib/desk/index.ts` (the hidden suite imports them): `parseConnectCode`, `sealKey`, `openKey`, `liveDesk`, `fakeDesk`, `overviewForModel`, `projectForModel`, `toDigest(overview, deliverables)`, `deskCard`, `deskSuggestions`, `ageLabel`, `DeskError` (`code`, optional `retryInS`).

**Fixtures** in `contract/fixtures/desk/`: the example answers printed in the desk's `docs/api.md`, copied character for character: `root.json` (`GET /api/v1`), `overview.json`, `projects.json`, `project.STH-26-015.json`, `clients.json`, `deliverables.json`. Plus `overview.late.json`: `overview.json` with `projects[0]` changed to `late: true`, `late_days: 3`, `forecast: "3 days late"`, `on_time: false`, and `deadlines.late` set to `[{"id":"m0","project_code":"STH-26-015","project_name":"The Banyan Residences","name":"Concept sign-off","due_on":"2026-12-04","words":"3 days late","tasks_done":1,"tasks_total":2}]`. Test key `K` = `desk_0123456789abcdefghijABCDEFGHIJ-_01234567` (made up; 45 characters). Test code `C` = the connect text above with `K` as the key.

Expected from the fixtures (mode `ok`): `line_accent` "One project late.", `line_rest` "Two wait on a client.", stats `4`, `1`, `3`, `1`, one row {"The Banyan Residences", "Still renders · In 4 days", accent false}, `more_label` null, `source` "Sthyra Desk · just now". No suggestion while today is 2026-12-08 or earlier. On 2026-12-09 one: `ref` `reply:d1:2026-12-09`, "Chase", "Today", title "Banyan Developers · reply on still renders", sub "The Banyan Residences"; on 2026-12-11 its detail is "2 d late". Accepting it makes the chase "Still renders reply", person "Priya Menon", due 2026-12-09, phone `919845000000`. Mode `late` at the demo clock: rows are {"The Banyan Residences", "Concept sign-off · 3 days late", accent true} then the week row; one suggestion: `ref` `late:STH-26-015:30 Dec 2026`, "Decide", "3 d late", title "Move the delivery date for The Banyan Residences?", sub "Banyan Developers". `contract/fixtures/state.desk.json` = `state.design.json` plus the mode-`ok` card.

Seeds: the design seed has `desk_prompt_dismissed` true, so `state.design.json` and the Stage 1 screens are unchanged. The empty seed has it false.

---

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
- Device outcomes, fixed sentences drawn under the card and spoken in voice mode: reminder "Added to Reminders." / "Reminders is off for ACE. Turn it on in Settings."; calendar "Added to your calendar." / "Calendar is off for ACE. Turn it on in Settings."; a failed save "That did not save. Try again."; mail with no way to open "Mail is not set up on this iPhone."; message "Messages is not available on this device."; call "This device cannot place calls."; map or shortcut that does not open "That did not open."; shortcut back "Shortcut finished." (plus ": {result}" cut to 120), "Shortcut cancelled.", "The shortcut failed. Check its name in Shortcuts."
- App Group `group.com.aasish.ace`, two files: `snapshot.json` (the widget's data) and `inbox.jsonl` (shared text waiting to be filed). No token, key or session is ever written there.
- Voice: a button may be triggered by voice only when its action is `op`, `reply`, `navigate`, or `device` of kind `reminder` or `calendar_block`. Everything else needs a tap.
- New Debug-only launch arguments are listed in each task. A Release build reads none (T38's rule).

### 4.17 Database

Migration `0006_single_owner.sql` (T42): no new table. Two triggers on `auth.users` so that the app has one owner (T42's spec). Tables, policies and grants are unchanged: ten tables, five policies.

---
