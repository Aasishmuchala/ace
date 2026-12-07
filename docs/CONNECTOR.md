# The ACE connector

ACE serves a remote MCP endpoint so Claude (Claude Code, claude.ai, the Claude phone app) can read his day and add or change items. It has the eight tools of contract 4.9 and nothing else: no tool sends, deletes or pays.

- URL: `https://<production-url>/api/mcp` (locally `http://localhost:4127/api/mcp`)
- Auth: header `Authorization: Bearer ace_…` (a connector key). Nothing else is accepted: no OAuth, no key in the URL, not the app's own sign-in. Every refusal is HTTP 401 with `WWW-Authenticate: Bearer`, so clients do not start an OAuth flow.
- Locally (memory store only) the dev token works: `Authorization: Bearer dev`.
- Transport: Streamable HTTP, stateless. `POST` JSON-RPC with `Content-Type: application/json` and `Accept: application/json, text/event-stream`; no session id. A caller that accepts only `application/json` gets a plain JSON answer. `GET` answers 405.

## Make a key

In the ACE app: tap the "ACE" wordmark, then "Connector", then "Create key". Name it (for example "Claude") and tap Copy. The key is shown once; ACE keeps only a fingerprint (SHA-256) of it. Revoke it there at any time; it stops working on the next request.

Server endpoints behind those buttons (app session required, a connector key is refused): `POST /api/connector/token` `{label}` → `{id, token}`; `GET /api/connector/tokens`; `DELETE /api/connector/token/{id}`.

## Claude Code

```
claude mcp add --transport http --scope user ace https://<production-url>/api/mcp --header "Authorization: Bearer <paste the key>"
```

Then start `claude` and ask: "Use ace. What are my three today?" Check with `claude mcp list` (ace should show as connected). Remove with `claude mcp remove ace`.

Local try-out against `scripts/dev.sh`:

```
claude mcp add --transport http ace-local http://localhost:4127/api/mcp --header "Authorization: Bearer dev"
```

## claude.ai (and the Claude phone app)

1. Open `https://claude.ai/customize/connectors`, click "Add", then "Add custom connector".
2. Server URL: `https://<production-url>/api/mcp`. Name: ACE.
3. Sign-in: choose "API key" and paste the key. If the form shows "No sign-in" and "Request headers" instead, choose that and add the header `authorization` with value `Bearer <the key>`.
4. Click "Add". In a new chat: "Use ACE. Add a decision: approve the March shoot budget."

The ACE thread then shows "Connector added: …"; every change Claude makes shows as "Connector added" or "Connector changed".

## Tools

| Tool | Does |
|---|---|
| `ace_get_day` | today's three, open decisions, chases due, free and needed minutes, the Brief summary and day line |
| `ace_list_items` | one bucket (`today`, `tomorrow`, `decide`, `chase`, `later`, `all_open`), optional `person` |
| `ace_list_people` | per person: what they owe him, what he owes them |
| `ace_add_item` | adds a `do`, `decide` or `chase` |
| `ace_update_item` | changes title, short title, person, due date, estimate, window |
| `ace_schedule_item` | moves a `do` to today, tomorrow or later |
| `ace_close_item` | `done`, `dropped`, `yes` or `no` (destructive hint) |
| `ace_hand_off` | a `do` becomes a chase owed by a person |

Items come back as `id, kind, title, person, due_date, day, slot, status, slip_count, needs_choice, est_minutes, source`. Phone numbers are never returned.

## Check it

```
node scripts/mcp-smoke.mjs <url> <key>
```

runs `initialize`, `tools/list` and one call of each tool and prints pass or fail per step (ten steps). It adds one test item, hands it off and drops it; today's three are not touched.
