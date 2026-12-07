# Assistant (T16)

The in-app assistant on the Claude Messages API with tool use.

| File | What it holds |
|---|---|
| `tools.ts` | The tool declarations of 4.8 and nothing else: eight literals, `strict: true`. |
| `reply.ts` | The final-reply format (`output_config.format`, from the contract's zod `AssistantReply`) and the server rules of 4.8. |
| `prompt.ts` | The static system prompt, the `<state>` block, and the turn's messages. |
| `live.ts` | The turn: tool validation and dispatch, the loop, stop reasons, storing both messages and usage. |
| `evals.ts` | `runEvals` and the 11 cases (plain code, no test framework). |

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
5. `usage` on the assistant message: `input, output, cache_read, cache_write, model, ms, calls, stop, tools[{name, ok}]`.

The key is read only as `process.env.ANTHROPIC_API_KEY` when the client is built for a turn. Tests inject a client:
`createLiveAssistant({ client: () => mock, store: () => store, domain: () => domain })`.

## Tools

Every argument is parsed with a strict zod copy of the 4.3 schema before use (unknown keys are refused), then runs through
`domain.runOp(userId, op, args, {now, actor: 'assistant'})`; the user id comes from the session. Errors go back as
`is_error` tool results `{error, message, details}`. A name with no handler gets `unknown_tool` and changes nothing.
`close_item` maps to `complete`, `drop` or `decide`; `find_items` reads the store directly. `set_person_phone` never returns the number.

Strict-schema budget per request (all strict schemas, the reply included): at most 20 strict tools, 24 optional and
16 union-typed parameters. Used now: 8 tools, 12 optional, 6 unions. `test/assistant/tools.test.ts` checks it.

### Adding the desk tools (T32)

Append the two literals to `TOOLS` in `tools.ts` (`desk_project` with `query` required: no optional or union parameters,
so the budget holds) and two entries to `HANDLERS` in `live.ts`. The tools test already accepts any name from the contract's
`ASSISTANT_TOOLS`. The desk `source` block goes in `buildBlocks` after the "Your messages" block.

## Evals

`runEvals(assistant, makeSeededStore, now)`: `assistant` is either an assistant that uses the store `makeSeededStore` returns
(the live one on Supabase) or a factory `(store) => Assistant`; `makeSeededStore()` returns `{store, userId}` with a fresh design
seed. Data changes are found by comparing items and people before and after, and tool calls from `usage.tools` (case 10 saves
the number Ravi already has, so only the call shows it). `scripts/eval-assistant.mjs` posts to `/api/ops/selftest?mode=eval` (T19).
