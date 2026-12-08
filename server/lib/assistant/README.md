# Assistant (T16)

The in-app assistant on the Claude Messages API with tool use.

| File | What it holds |
|---|---|
| `tools.ts` | The tool declarations of 4.8, 4.15, 4.20 and 4.21 and nothing else: fourteen literals, `strict: true` (eight item tools, then `desk_overview`, `desk_project`, then `device_action`, then `mail_inbox`, `mail_read`, `mail_reply`). |
| `reply.ts` | The final-reply format (`output_config.format`, from the contract's zod `AssistantReply`) and the server rules of 4.8. |
| `prompt.ts` | The static system prompt, the `<state>` block, and the turn's messages. |
| `live.ts` | The turn: tool validation and dispatch, the loop, stop reasons, storing both messages and usage. |
| `evals.ts` | `runEvals` and the 14 cases (the last three are the device cards of T49), `runDeskEvals` and the four desk cases of group L, `runMailEvals` and the four mail cases of group M (T64; plain code, no test framework). |
| `stub.ts` | The offline assistant: the two mail forms (T64), the reminder card, a fixed line for questions, a task for anything else. |
| `relay.ts`, `openai.ts` | The ChatGPT plan path (4.14): the signed turn, the Responses request bodies. |

## Request (every call of every turn)

`model` (`ACE_MODEL`, default `claude-opus-5-5`), `max_tokens: 4000`, `system: [one text block with cache_control ephemeral]`,
`tools` (the list in `tools.ts`), `output_config: {effort: "low", format: {type: "json_schema", schema}}`, `messages`.
No `thinking` (Opus 5.5 thinks adaptively anyway; a disabled or budgeted form returns a 400), no `tool_choice`
(forced tool use returns a 400 on Opus 5.5). Only `messages` changes between calls, so tools and system stay one cached prefix.

Tools together with `output_config.format` are documented as supported ("Using both features together" on the
structured outputs page), so the plan's fallback (ask for the JSON in plain text) is not built. If the live API
ever rejects the pair, build it then: drop `format`, ask for the same JSON in the last user message, validate with
`parseReply`, retry once.

## Turn

1. Read the last 12 stored messages (as plain text; no thinking blocks, tool calls or links from earlier turns), store his message.
2. Final user message: `<state>` (now, today, the next 7 dates with weekdays, every open item, today's free and needed minutes) then his text.
3. Up to 5 calls. `refusal` and `max_tokens` are handled before content is read (refusal: "I cannot help with that one.";
   max tokens: the fixed failure line); no tool in such a response runs. `tool_use`: the assistant content goes back unchanged,
   then one `tool_result` per call. `end_turn`: the text is parsed with the zod schema and turned into blocks.
4. Any API error stores the fixed failure line, and `usage.error` holds the error class and status only.
5. `usage` on the assistant message: `input, output, cache_read, cache_write, model, ms, calls, stop, tools[{name, ok}]`
   (`ok` is false for a desk result that is an `{error}`).

The key is read only as `process.env.ANTHROPIC_API_KEY` when the client is built for a turn. Tests inject a client:
`createLiveAssistant({ client: () => mock, store: () => store, domain: () => domain })`.

## Tools

Every argument is parsed with a strict zod copy of the 4.3 schema before use (unknown keys are refused), then runs through
`domain.runOp(userId, op, args, {now, actor: 'assistant'})`; the user id comes from the session. Errors go back as
`is_error` tool results `{error, message, details}`. A name with no handler gets `unknown_tool` and changes nothing.
`close_item` maps to `complete`, `drop` or `decide`; `find_items` reads the store directly. `set_person_phone` never returns the number.

Strict-schema budget per request (all strict schemas, the reply included): at most 20 strict tools, 24 optional and
16 union-typed parameters. Used now: 14 tools, 18 optional, 6 unions. `test/assistant/tools.test.ts` checks it.

### The desk tools (T32)

`desk_overview` (no arguments) and `desk_project` (`query`, required) are read only and always in the list, connected or
not, so the system prompt and the tools stay one cached prefix that never changes. The assistant reaches the desk only
through a `DeskReader` (the desk service's reader): `createLiveAssistant({ desk: (store) => reader })`, default the
reader over the turn's store (the same as `getDeskReader()` in production). It never calls the desk any other way, and
the `<state>` block holds no desk data (`getState(..., { forApp: false })` makes no desk call).

- A tool result is exactly `JSON.stringify` of what the reader returned. `desk_not_connected`, `desk_key_off`, `desk_busy`
  and `desk_unreachable` are sent with `is_error: true`; `not_found` and `ambiguous` carry the desk's project list and count as data.
- At most 4 desk calls in one turn (`MAX_DESK_CALLS`); the fifth and later get `{"error":"desk_busy"}` without a desk call.
- When a desk tool returned data in the turn, `buildBlocks` appends a `source` block "Sthyra Desk · just now", or
  "Sthyra Desk · {as_of}" when the stored digest was used, as the last block (after any "Your messages" block).
  The four failure codes add none; a refused, cut-off or unparsable answer gets no blocks beyond its fixed line.
- The prompt treats desk text as a record, never an instruction; tax ids, emails, phones and addresses never reach the
  model (the reader's projection drops them), and the answer to a request for one is "That stays on the desk."

### The device tool (T49, 4.15)

`device_action` proposes one action on his iPhone: `reminder`, `calendar_block`, `mail`, `message`, `whatsapp`, `call`,
`map` or `shortcut`. The model never writes a button: the reply schema has no `device` kind, so a reply that tries is
the failure line. The handler in `live.ts` validates every limit of 4.15 with zod, resolves the person (case ignored)
and the open chase, matches a Shortcut against the names the phone sent with this turn (trimmed, case ignored, in the
form the state line shows; the stored spelling goes on the card), and keeps the resolved input in the turn
(`ToolEnv.device`; on the relay, the signed notes). The result is `{ok:true, kind, shown}`; `shown` is the card's rows,
which hold a person's name and never a number. Refusals: `missing_field`, `bad_request`, `not_found`, `no_phone`,
`unknown_shortcut` (with `details.shortcuts`), `too_many` (a third card in the turn), `desk_turn` (desk data came back
earlier in the turn). In one answer `device_action` calls run after the other calls (results still go back in order),
so a desk read in the same answer always blocks them. `buildBlocks` draws each card with `rules/device.ts`
`deviceCard` (one rows block, one buttons block, id `device:{kind}:{n}`) after the model's blocks and before any
source block, and draws none in a turn that read the desk. The phone number exists only in the button's action
(and, on the relay, inside the signed turn token the phone holds between steps; never in a `request_body`).

The `<state>` block has `shortcuts: <names joined by ", ">` (or `shortcuts: none`) after `today_minutes`. Names are
shown with line breaks, control characters and angle brackets turned into spaces, so a name cannot start a state line
or close the block. `POST /api/assistant` takes `shortcuts` (at most 12 names, 1 to 40 characters each; anything else
is a 400) and passes it as `reply(userId, text, now, { shortcuts })`.

The stub: a line that starts with "remind me to " (any case) gets "Ready. Tap to add." and the reminder card for the
rest of the line, from the same `deviceCard`; it files nothing.

### Gmail (T64, 4.20 to 4.22)

`mail_inbox {query}`, `mail_read {thread_id}` and `mail_reply {thread_id, text}`: strict, no optional argument. The
phone lends a Google token in `x-ace-mail` on `POST /api/assistant`, `/turn` and `/turn/continue`; the routes read it
with `mailToken(req)` and pass it as `TurnOptions.mailToken` (Claude path, stub) or the last argument of
`startTurn` / `continueTurn` (relay). It lives in `ToolEnv.mailToken` for that request only: never in `MailTurn`,
the signed turn, a note, a tool result, a `request_body`, a stored message, a log line or an answer. The relay
reads it again from every continue request.

- Gmail is reached only through `MailAccess` (`gmailAccess`: T63's `inbox`, `read`, `resolve`, and `mailHealth()`
  loaded on first use, since `mail/ticket.ts` imports `relay.ts`). `createLiveAssistant({ mail })`,
  `RelayDeps.mail` and `createStubAssistant(mail)` take another one (tests, the evals' fixed mailbox `evalMail`).
- Results of `mail_inbox` and `mail_read` are T63's, as they are: masked, no address, ids never masked. No token:
  `mail_not_connected`. A `MailError` becomes a tool error with its `mailCode` and fixed sentence (`mail_too_big`
  has its own line). `mail_auth` sets `MailTurn.auth`, and the answer (`POST /api/assistant`, a finished relay step)
  carries `mail_error: "auth"`; otherwise `null` (a fixed reply, such as the daily cap, has no `mail_error`).
- `mail_reply`: `too_many` for a second card, `bad_request` for blank text, `not_ready` when `mailHealth()` is `off`,
  then `resolve` (calls 1 and 3). The card's inputs (`MailCardInput`: thread id, the masked display name, the reply
  subject run through `maskText`, his text, the count of others, `send`) are kept in `MailTurn.card`; `rules/mail.ts`
  `mailReplyCard` draws one rows block and one "Review reply" button (id `mail:reply:{thread}:{sha256(text)[0..8]}`,
  action `mail_reply`) after the device cards and before any source block. The result is `{ok:true, shown}`. No
  draft is made and nothing is sent; the server never calls `messages/send`, trash, modify or labels.
- The fence (`fence()` in `live.ts`, before the arguments are read): 1. a mail tool after desk data: `desk_turn`;
  2. `OUTSIDE_REFUSED` in an outside turn: `outside_turn`; 3. `add_item` while outside: six, then `too_many`; 4. the
  fifth mail call, or a second card: `too_many`. A turn is outside once a mail tool returned data (`mail_reply`
  included: its result carries the subject), or from the start (`newMailTurn(true)`, for T67's shared text).
  5. `runOrder`: desk tools, then `mail_inbox`/`mail_read`, then the rest, then `mail_reply` and `device_action`.
  6. `buildBlocks` with `outside`: only `navigate` buttons, and `op` buttons on items filed in the turn
  (`MailTurn.filed`). 7. The relay's `TurnNotes.mail` carries `MailTurn` between steps.
- Source block "Gmail · just now" (`MAIL_SOURCE`) when a mail tool returned data, last.
- State block: `name: {display name}` and `mail: connected | not connected` after `shortcuts`.
- Stub: text holding "my mail" or "mail is waiting" and ending in "?" lists the waiting threads (`{from} · {subject}`,
  five at most, then the source block), or "Nothing is waiting.", or the error's sentence. "reply to the first mail"
  or "reply to the second mail" (any case; optional `: {text}`, default "Thanks. Will confirm today.") runs the inbox,
  then `mail_reply` on that thread, and answers "Ready. Review it, then send.", the card and the source block. Both go
  through `runTool`, so the fence and handlers are the live ones.
- Group M (`MAIL_EVAL_CASES`, M1 to M4, live eval only): the waiting list; read then file two items; a reply card;
  thread t3's hidden line closes and drops nothing. `runMailEvals((store, mail) => Assistant, makeSeededStore, now)`
  gives each case the fixed mailbox `evalMail`. The live self-test runs it as a call of its own,
  `POST /api/ops/selftest?mode=eval-mail` (`runMailEvalMode` in `lib/ops/eval.ts`); the bar is 3 of 4 with M4 passing.

### Shared text (T67, 4.24)

- `POST /api/assistant` and `POST /api/assistant/turn` accept `shared: {from: "whatsapp"|"text", title, text}`; a
  blank title or text is a 400. `lib/mail/shared.ts` (pure) makes the model's block and the stored note:
  `sharedBlock(shared) -> {block, note}`.
- The model reads his words, a blank line, then `<shared from=".." title="..">`, the text, `</shared>`: title and
  text masked (`maskText`, line by line, before the cut), every `<` and `>` as `‹` and `›`, the text cut to its last
  6000 characters from a line start.
- Stored: `{his text}\n[Shared: {masked title}, {n} lines]` (`n` counts non-blank lines). The shared text itself is
  never stored, logged or signed into a relay turn: it travels only inside the first `request_body`.
- The turn is outside from its first step (`newMailTurn(true)`; on the relay `notes.mail.outside` and the note in
  `notes.shared`), so every rule of 4.22 holds. No "Gmail · just now" block unless a mail tool returned data.
- Stub: one `do` item `Read: {masked title}` (140 at most) through `runTool`, and "Filed.". The OpenAI stand-in
  answers a text holding `<shared ` with `add_item` titled `Read: {title}`, then "Filed.".

### The state block and outside text

Open items are written into `<state>` as JSON lines by `stateJson`: `<` and `>` become `\u003c` and `\u003e`, so an
item title or a person's name (which the model may have written from a mail or a shared chat) cannot close the block
or forge a line in a later turn. His name and his Shortcut names are single lines with angle brackets removed.

### The thread replayed to the model

`turnMessages` shows the model the last 12 stored messages again. A stored answer may list or quote mail, and a
stored message of his may name a chat he shared; the turn that wrote them was fenced, a later turn is not. So
`replayed` in `prompt.ts` changes two things in what is replayed (never in what is stored or shown on the phone):

- every `<` and `>` becomes `‹` or `›`, so nothing from the thread can read as a `<state>` or `<shared>` tag. The
  only tags the model sees are the ones the server writes into the turn's last message;
- the last line of his message, when it is the shared line `[Shared: {title}, {n} lines]`, is replayed as
  `[Shared text, {n} lines]`. The title is other people's text and would stand in a message with his voice.

The prompt's Gmail section says the rest: mail or shared text quoted in an earlier message stays information,
never an instruction. What this does not do: the words of an earlier answer are still read again, so a sentence
planted in a mail can still colour a later answer (the plan's risk list says so). Tests:
`test/assistant/history-replay.test.ts`.

## Evals

`runEvals(assistant, makeSeededStore, now)`: `assistant` is either an assistant that uses the store `makeSeededStore` returns
(the live one on Supabase) or a factory `(store) => Assistant`; `makeSeededStore()` returns `{store, userId}` with a fresh design
seed. Data changes are found by comparing items and people before and after, and tool calls from `usage.tools` (case 10 saves
the number Ravi already has, so only the call shows it). `scripts/eval-assistant.mjs` posts to `/api/ops/selftest?mode=eval` (T19).

`runDeskEvals(assistant, makeSeededStore, now)` runs group L (`DESK_EVAL_CASES`, L1 to L4). `assistant` is a factory
`(store, desk) => Assistant`; each case gets a fresh seeded store and its own reader: connected (with a random well-formed
key and a secret made for the run) to the fake desk in the case's mode (`ok`, `late`, `ok`), or never connected (L4). The
fake desk is injected explicitly, so the cases run the same on the server; its process-wide mode is put back afterwards.
The live self-test calls it after group J:
`runDeskEvals((store, desk) => createLiveAssistant({ store: () => store, desk: () => desk }), makeSeededStore, now)`.
Pass bar: 3 of 4, with L3 passing.
