# ChatGPT plan: what OpenAI's pages say, and what ACE builds on

Written for T39 on 2026-12-08. Every fact is followed by the page it came from, in square brackets. The pages were read on 2026-12-08 as plain Markdown (the `.md` form of each page, and the single-file export `https://developers.openai.com/siwc/llms-full.txt` for the Sign in with ChatGPT pages). Nothing else at OpenAI was contacted: no authorize address, no token endpoint, no `api.openai.com/v1` call.

Page keys:

| Key | Page |
|---|---|
| [Overview] | https://developers.openai.com/siwc/token-sharing-open-source |
| [Sign-in] | https://developers.openai.com/siwc/token-sharing-open-source/sign-in |
| [Accounts] | https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions |
| [Inference] | https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference |
| [Limits] | https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations |
| [Errors] | https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery |
| [TokenRef] | https://developers.openai.com/siwc/token-sharing-open-source/token-reference |
| [VMs] | https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms |
| [UX] | https://developers.openai.com/siwc/ui-ux-guidelines |
| [Quickstart] | https://developers.openai.com/siwc/quickstart |
| [Mobile] | https://developers.openai.com/siwc/native-mobile |
| [ClientID] | https://developers.openai.com/siwc/request-client-id |
| [Website] | https://developers.openai.com/siwc/website |
| [Discovery] | https://auth.openai.com/.well-known/openid-configuration |
| [FC] | https://developers.openai.com/api/docs/guides/function-calling |
| [Create] | https://developers.openai.com/api/reference/resources/responses/methods/create |
| [Reasoning] | https://developers.openai.com/api/docs/guides/reasoning |
| [State] | https://developers.openai.com/api/docs/guides/conversation-state |
| [Stream] | https://developers.openai.com/api/reference/resources/responses/streaming-events |
| [SO] | https://developers.openai.com/api/docs/guides/structured-outputs |

## Verdict

VERDICT: GO-WITH-CHANGES

The pages document the whole flow ACE needs, and it works end to end against a stand-in built to them: dynamic registration with PKCE, a callback on `http://127.0.0.1:<port>/auth/callback` received by a listener inside the app while the system sign-in sheet is open (simulator, see "iPhone"), refresh with rotation, revoke, and a stateless Responses loop with namespaced tools. The changes are small and listed under "Differences from STAGE7": `service_tier` joins the omit list, every output item goes back unchanged between tool rounds, the reply schema goes in `text.format` while the server keeps its own check, more error shapes are read, and checks against the stand-in on port 4190 need a workaround, because WebKit and Node's `fetch` both refuse that port. The pages do not cover ACE's eligibility: plan use is written for "open-source and locally hosted apps" and offered to "selected private clients", so only his first real sign-in shows whether OpenAI admits a private iPhone app (Open question 1), and if it does not, the fallbacks of STAGE7 section 8 apply.

## Sign-in

Who may use it:
- "ChatGPT plan usage is available to all open-source partners and selected private clients." [Quickstart]
- "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're interested in offering it in a paid or remotely hosted app, complete the interest form." [Overview]
- The registered "Sign in with ChatGPT" client (the one with an `oaiapp_` id from the dashboard and HTTPS callbacks) "is currently offered to a select group of commercial partners"; for a new client "each tester's account must belong to the OpenAI Platform organization where you registered it". [ClientID] ACE does not use that client.
- ACE is a private app (not open source) whose inference request leaves from his phone and whose request body is built by a hosted server. The pages do not say whether such an app counts as "locally hosted" or as one of the "selected private clients". They are silent on it; nothing in them forbids it and nothing in them allows it.

The flow (dynamic registration, the "open-source" flow):
- Endpoints, from discovery: issuer `https://auth.openai.com`; authorize `https://auth.openai.com/api/accounts/authorize`; token `https://auth.openai.com/api/accounts/oauth/token`; revoke `https://auth.openai.com/api/accounts/oauth/revoke`; keys `https://auth.openai.com/.well-known/jwks.json`; `code_challenge_methods_supported: ["S256"]`; `id_token_signing_alg_values_supported: ["RS256"]`; `token_endpoint_auth_methods_supported` includes `none`; `response_modes_supported: ["query"]`. [Discovery] Discovery's `scopes_supported` lists only `openid profile email offline_access`; the two plan scopes are documented elsewhere. [Discovery] [Sign-in]
- First time: "Start first-time registration with `client_id=dynamic_agent_client`, include the host's `ext_agent_host_id`, and set `agent_name_hint` to your app's actual name ... This direct flow needs neither a client secret nor a partner API key." [Sign-in]
- Host id: "Choose and persist the host ID before its first sign-in. Use an opaque value, not an email, user ID, or other user-identifying value." Accepted forms: `urn:ietf:params:oauth:jwk-thumbprint:…` (recommended), `urn:uuid:…` (a UUIDv4), `did:key:<key>`. [Overview] ACE: `urn:uuid:` plus a UUIDv4 made once and kept in the Keychain.
- "Start your callback listener and generate a fresh random `state`, OIDC `nonce`, and PKCE verifier for each attempt." [Sign-in]
- "Open the system browser at `https://auth.openai.com/api/accounts/authorize` and URL-encode each query parameter value." [Sign-in] Parameters [Sign-in]:

| Parameter | Value |
|---|---|
| `client_id` | `dynamic_agent_client` the first time; afterwards the issued id |
| `agent_name_hint` | the app's name, "include it only on initial dynamic-registration requests. Omit it from reauthorization with an issued client ID." ACE sends `ACE`. |
| `ext_agent_host_id` | "Required host identifier, distinct for each host." |
| `id_token_hint` | reauthorization only: the ID token kept from the last sign-in ("may be expired") |
| `login_hint` | reauthorization only, optional: the email from the validated ID token |
| `response_type` | `code` |
| `redirect_uri` | "Use an HTTP loopback callback on `127.0.0.1` ... for example `http://127.0.0.1:1455/auth/callback`. Start the listener before opening the browser. Later sign-ins may use another available port ... only the port may vary. ... `/callback` does not match `/auth/callback`. ... Do not substitute with `localhost`." |
| `scope` | `openid profile email` plus `offline_access resource.invoke chatgpt.tokens.use.direct` |
| `resource` | `https://api.openai.com/v1` |
| `state`, `nonce` | fresh random values |
| `code_challenge_method` | `S256` |
| `code_challenge` | "base64url-encoded SHA-256 digest of the PKCE verifier, without padding" |

- Returning sign-in with the issued id: "without `id_token_hint` the user sees the account selector screen, then redirects, with no workspace selection or consent screen. With `id_token_hint`, the flow skips account selection and redirects." [Sign-in]
- Callback: "A successful new registration returns `code`, `state`, and the issued `client_id`. The callback may also include `scope`." Example: `?code=…&scope=chatgpt.tokens.use.direct+email+offline_access+openid+profile+resource.invoke&state=…&client_id=…`. "On reauthorization, the callback may omit `client_id` ... If the callback supplies a different client ID, reject the result." "If a new-registration callback does not include an issued ID, treat registration as incomplete." [Sign-in]
- Declined: "If the callback contains `error=access_denied`, validate `state`, stop the attempt, and do not exchange a code." [Sign-in]
- Exchange: "POST a form-encoded `authorization_code` grant to `https://auth.openai.com/api/accounts/oauth/token` with the issued `client_id`, `code`, `code_verifier`, the same `redirect_uri`, and the same `resource`. No client secret is required." "If code exchange returns `invalid_grant`, discard that code and start a fresh authorization with the issued client ID." [Sign-in] Fields, in order: `grant_type=authorization_code`, `client_id`, `code`, `code_verifier`, `redirect_uri`, `resource`.
- ID token: "Verify its signature against OpenAI's published JWKS. Check the issuer, audience against the issued client ID, expiration, and the nonce saved for this attempt. Use its validated `sub` as the account identity." [Sign-in] The sample ID token on the website page has `aud` as an array (`"aud": ["oaiapp_…"]`), plus `iss`, `sub`, `nonce`, `auth_time`, `email`, `email_verified`, `name`, `sid`, `https://api.openai.com/auth.per_user_salt`, `iat`, `exp`, `jti`, `at_hash`. [Website] The plan-usage pages give no ID-token sample of their own; the claims above are the website flow's. A verifier must accept `aud` as a string or an array that contains the issued id.
- Email: "Requesting the `email` scope does not guarantee that the ID token includes an `email` claim or that `email_verified` is `true`." [Website]
- Plan permission: "Check the token response's granted scopes for `chatgpt.tokens.use.direct` before proceeding to inference. A valid ID token alone does not authorize ChatGPT plan usage." [Sign-in] Without it: "retain the sign-in but mark ChatGPT plan usage as disabled." [Errors]
- Turning it on later: "repeat OAuth with the saved client ID and the complete requested scope set ... Request consent with `force_reconsent=true` only after OpenAI confirms deployment for your integration; the existing OAuth `prompt=consent` mechanism remains supported before that rollout." [Errors] ACE uses `prompt=consent` only on that explicit path.
- Storage: keep "the validated identity, tokens, granted scopes, and expiry information"; retain the ID token for `id_token_hint`; "Write files atomically with owner-only permissions". [Sign-in] ACE keeps the record in the iPhone Keychain (this-device-only), never in the App Group.
- Browser on iOS: "Open Sign in with ChatGPT in the system browser using `ASWebAuthenticationSession` on iOS ... Authorization servers can reject sign-in requests from embedded web views such as `WKWebView`." [Mobile] That page is written for the registered client with an HTTPS (Universal Link) callback; it does not mention the loopback callback. [Mobile]

## Tokens

- Token answer: "`access_token`, `refresh_token`, `id_token`, `token_type`, `expires_in`, `scope`, and `earliest_refresh_at`." HTTP 200 for both the code exchange and the refresh. [TokenRef]
- Lifetimes: "Access tokens are valid for one hour (`expires_in: 3600`). Refresh tokens are valid for 30 days. Each successful refresh returns a replacement refresh token with a fresh 30-day lifetime." [TokenRef]
- The access token is a JWT with `sub`, `aud` (`https://api.openai.com/v1`), `client_id`, `scope`, `https://api.openai.com/auth` (`per_user_salt`, `encrypted_auth_metadata`), `iss`, `iat`, `exp`, `jti`, `nbf`; "Treat the OpenAI authentication metadata as opaque." [TokenRef] ACE never decodes it.

Refresh request, field by field [Accounts]: "POST form-encoded `grant_type=refresh_token`, the issued `client_id` saved with this token set (not `dynamic_agent_client`), the saved `refresh_token`, and `resource=https://api.openai.com/v1` to `https://auth.openai.com/api/accounts/oauth/token`; omit `scope` to retain the grant."

| Field | Value |
|---|---|
| `grant_type` | `refresh_token` |
| `client_id` | the issued `oaiapp_…` id |
| `refresh_token` | the latest saved refresh token |
| `resource` | `https://api.openai.com/v1` |
| `scope` | not sent |

- When to refresh: "Use standard OAuth refresh near access-token expiry." [Accounts] "Store and use the latest replacement, and serialize refreshes for the same session so two processes do not race a rotating token." [Accounts] "Replace the access token, expiry, granted scopes, and rotating refresh token together after a successful refresh." [Sign-in]
- `earliest_refresh_at`: the pages name the field and give no rule, no type and no unit. [TokenRef] ACE's rule (ours, not OpenAI's): refresh when fewer than 5 minutes of the access token remain, or on a 401; never before `earliest_refresh_at` when it is present and readable (a number is Unix seconds, a string is ISO 8601); a value that cannot be read is ignored. The stand-in sends Unix seconds.
- The pages do not say whether the refresh answer carries a new `id_token`. ACE keeps the old one when it is absent.
- Refresh errors: "`invalid_grant` on refresh, `invalid_refresh_token`, `token_expired`, `refresh_token_expired`, `refresh_token_invalidated`, or `refresh_token_reused`. Clear unusable tokens and repeat OAuth with the saved issued client ID." "`invalid_client`. Fix the client configuration." [Errors]
- Revoke [Accounts]: "Send a form-encoded `POST` with `token=<REFRESH_TOKEN>`, `token_type_hint=refresh_token`, and the issued `client_id`. An empty HTTP `200` is the revocation success response, including for an already-invalid token." "For a network failure or `5xx`, retry with backoff ... If you finish signing out locally without confirming revocation, clear the local tokens and tell the user that remote revocation was not confirmed." On sign-out, keep the client id and host id for the next sign-in.
- Security: "Never put access or refresh tokens in URLs. Send an ID token as `id_token_hint` only to the OpenAI authorization endpoint, and redact authorization URLs containing that hint from logs." [Accounts]
- Disconnection: "OpenAI does not currently notify your tool when a user disconnects the app in ChatGPT settings." [Errors]

## Requests

- "send the OAuth access token as `Authorization: Bearer <ACCESS_TOKEN>` to `POST https://api.openai.com/v1/responses`." "Use the public Responses API endpoint above for this ChatGPT plan usage flow; do not point it at ChatGPT's `backend-api` endpoints." [Inference] ACE never calls them.
- "Set `store` to `false` and `stream` to `true` on each HTTP inference request in this flow." [Inference]
- "Send `input` as an array containing the context needed for each request. Use `instructions` or developer messages; explicit `{type: "message", role: "system"}` items are rejected." [Limits]
- "Omit `background`, `conversation`, `max_output_tokens`, `max_tool_calls`, `metadata`, `moderation`, `multi_agent`, `prompt`, `prompt_cache_retention`, `safety_identifier`, `temperature`, `top_logprobs`, `top_p`, `truncation`, and `user`." [Limits] "Omit `previous_response_id` over HTTP and send the required history in `input`." [Limits]
- A "service-tier override" is among the things `subscription_sharing_unsupported_capability` names, so ACE sends no `service_tier`. [Errors]
- Unsupported tools: "Image generation, file search, Code Interpreter, native computer use, hosted MCP/connectors, and Responses `tool_search`. ... `programmatic_tool_calling` is not accepted in top-level `tools` on this route." [Limits]
- "Text, images, and files are supported when the selected model accepts them. Audio/video input, the Files upload API, and the transcription API are not supported by this flow." [Limits]
- Models: `GET https://api.openai.com/v1/models` with the same bearer; "The model-list response contains a `models` array"; keep entries with `visibility == "list"`, show `display_name`, send `slug` as `model`. [Inference] Examples use `gpt-6.2-sol` and `gpt-6.1-sol`. [Inference] The value used for hidden entries is not given; the stand-in uses `"hide"`.
- Success: "Treat inference as successful only after receiving `response.completed`." "A usage-limit error can arrive as `response.failed` with `subscription_sharing_usage_limit_exceeded` or `subscription_sharing_usage_unavailable` after streaming has begun." "Handle `response.incomplete`, explicit errors, and interrupted streams separately." [Inference]
- Event shape: server-sent events; the terminal event's data is `{"type":"response.completed","response":{"id","object":"response","status":"completed","output":[…],"usage":{…},…},"sequence_number":n}`; `response.failed` carries `response.status: "failed"` and `response.error: {code, message}`. [Stream]
- Plus users share one five-hour limit across every app using the plan; it "does not apply for Pro users". [Accounts]
- Other fields ACE sends: `model`, `instructions`, `input`, `tools`, `text` (see Reply format), `store`, `stream`. `parallel_tool_calls`, `tool_choice`, `reasoning` and `include` are not on the omit list [Limits]; ACE leaves them out unless a later task needs one.

## Tools

- "Group function/custom tools in namespaces or supply them through `additional_tools` input items." [Limits] A namespace is `{type:"namespace", name, description, tools:[function|custom …]}`; `name` is "The namespace name used in tool calls (for example, `crm`)"; a function inside has `name` (`^[a-zA-Z0-9_-]+$`, 1 to 128), `type:"function"`, `description`, `parameters`, `strict`. [Create] [FC]
- Strict mode: "`additionalProperties` must be set to `false` for each object in the `parameters`. All fields in `properties` must be marked as `required`. You can denote optional fields by adding `null` as a `type` option." [FC] So the model sends `null` for every optional argument it does not use (ACE treats `null` as absent, 4.14 rule 7).

One function tool inside a namespace (ACE's namespace is `ace`):

```json
{
  "type": "namespace",
  "name": "ace",
  "description": "Tools that read and change his lists in ACE.",
  "tools": [
    {
      "type": "function",
      "name": "find_items",
      "description": "Search closed and open items by words in the title.",
      "strict": true,
      "parameters": {
        "type": "object",
        "properties": {
          "query": { "type": "string" },
          "include_closed": { "type": ["boolean", "null"] }
        },
        "required": ["query", "include_closed"],
        "additionalProperties": false
      }
    }
  ]
}
```

A tool call item in the answer's `output` (fields per [Create] "FunctionCall": `arguments` JSON text, `call_id`, `name`, `type`, `id`, `namespace` "The namespace of the function to run", `status`):

```json
{
  "id": "fc_123",
  "type": "function_call",
  "status": "completed",
  "call_id": "call_123",
  "namespace": "ace",
  "name": "find_items",
  "arguments": "{\"query\":\"bank\",\"include_closed\":null}"
}
```

A tool result item, sent in the next request's `input` ([Create] "FunctionCallOutput": `type`, `call_id`, `output` as "A JSON string of the output of the function tool call"; [FC] example `{type:"function_call_output", call_id, output}`):

```json
{
  "type": "function_call_output",
  "call_id": "call_123",
  "output": "{\"ok\":true,\"items\":[]}"
}
```

- No page shows a namespaced call in a live answer; the `namespace` field above comes from the reference's field list, not from an example. [Create] ACE reads `name` and ignores a missing `namespace`.
- Several calls may come in one answer: "it is best practice to assume there are several." [FC]
- `additional_tools` item: `{type:"additional_tools", role:"developer", tools:[…]}`. [Create] ACE uses namespaces only.

## Between steps

With `store:false`, the next request carries the whole history again [Limits]:
1. Everything ACE sent before: the same `input` items in the same order (history, the state message). "When replaying reasoning items, preserve the history that produced them." [State]
2. Every item of the previous answer's `output`, unchanged and in order: reasoning items, any message, every `function_call`. "For stateless reasoning-model requests, preserve every item in the response's `output` array." [State] "any reasoning items returned in model responses with tool calls must also be passed back with tool call outputs." [FC]
3. One `function_call_output` per `function_call`, after the calls.

- Item ids: no page says to remove them, and the documented replay keeps the output items as returned ("Replaying the complete output keeps reasoning items and assistant `phase` values intact"). [State] ACE sends them back unchanged, ids included. The pages are silent on whether ids must be removed when `store` is false.
- `include`: not needed. "reasoning items in the response's `output` array include an `encrypted_content` property by default. Stateless mode applies when `store` is `false` ... The API still accepts the legacy `reasoning.encrypted_content` value in `include` for compatibility, but doesn't require it." [Reasoning]
- Take each item from `response.completed` (or from `response.output_item.done`), never from `response.output_item.added`: "The `encrypted_content` in `response.output_item.added` may be incomplete." [Create]
- So the phone hands the server the full data text of the last event (4.14), and the server rebuilds the next `input` from it.
- The stand-in holds T43 to this: a `function_call_output` whose call came without its reasoning item (same `id`, same `encrypted_content`) is refused with 400 `missing_reasoning_item`, and one with no matching `function_call` earlier in `input` with 400 `invalid_function_call_output`. Both codes are the stand-in's own; the real service's codes for these cases are not documented.

## Reply format

- `text.format` with `{type:"json_schema", name, schema, strict:true}` is the general Responses way to get JSON. [Create] [SO]
- The plan-usage pages are silent on `text.format`: it is not on the omit list and not named as supported. [Limits] Whether it is accepted with plan tokens is not provable from the pages.
- Plan for T43: send `text.format` with the strict reply schema, and keep the server's own check of every reply (`parseReply` plus the rules of `reply.ts`) whatever the model returns. Fallback, if the real service answers 400 `subscription_sharing_unsupported_capability` with `param` naming `text` or `text.format`: leave `text` out and state the reply schema in `instructions` (one line: "Your final answer is one JSON object matching this schema: …"); the server's check stays the same. The stand-in accepts both.
- Reasoning: `reasoning` is not on the omit list [Limits]; the pages say nothing more. ACE does not send it.

## Errors

Before a stream opens, "Do not assume every failure has the standard API `error` object. Direct-route admission can return a body such as `{"detail":"..."}`": 401 "the required signed identity or direct permission was not accepted"; 403 "a policy or permission check, such as the permitted serving region"; 503 "Direct routing is unavailable or not enabled". [Errors]

| Code | HTTP | What the page says | ACE `relay_error` (4.14 rule 9) |
|---|---|---|---|
| `subscription_sharing_user_not_eligible` | 403 | "do not repeat the same request or loop through OAuth" | `not_eligible` |
| `subscription_sharing_usage_limit_exceeded` | 429 (or in `response.failed`) | "Pause new requests ... link to ChatGPT settings → Usage" | `usage_limit` |
| `subscription_sharing_usage_unavailable` | 503 (or in `response.failed`) | "retry later with bounded backoff" | `failed` |
| `subscription_sharing_unsupported_capability` | 400 | "Inspect `error.param` ... Do not retry the same invalid body." | `failed` |
| `subscription_sharing_route_not_supported` | 403 | "Check the exact HTTP method and endpoint." | `failed` |
| `subscription_sharing_invalid_user` | 401 | "Ask the user to sign in again after confirmed revocation or a terminal refresh error." | `auth` |
| `chatpass_v2_scope_not_authorized`, `chatpass_v2_invalid_authorization_context` | 403 | "Check the client and grant configuration rather than retrying." | `failed` |
| `subscription_sharing_user_unavailable` | 503 | "retry with bounded backoff" | `failed` |

- "OpenAI does not silently switch the request to another billing path. Preserve the actual HTTP status, response body shape, error code when present, and request ID." [Errors]
- The list "is not an exhaustive list". [Errors]
- Wording OpenAI asks for: "Continue with ChatGPT"; a first-time notice "You're using your ChatGPT plan" with "Got it"; a settings card "Use your ChatGPT plan" / "Complete eligible AI requests in this app with usage included in your ChatGPT plan or credits balance."; "Using ChatGPT plan" near the composer with "Manage usage" opening `https://chatgpt.com/settings/usage`; at a limit, "Usage limit reached" with "Manage usage" as the primary action. [UX]

## iPhone

Result: PASS in the simulator (`ACE-T39`, iOS 27.2 runtime, Xcode 27.2), with the probe in `ios/Probes/Loopback` against `scripts/openai-standin.mjs`.

What the probe does: one button. It binds a listener to 127.0.0.1 only (port 1455, else any free port; 1455 was free in every run), opens `ASWebAuthenticationSession` on the stand-in's authorize address with every parameter of "Sign-in", and, when the listener gets `GET /auth/callback?code=…&state=…`, checks `state`, shows `code:<first six>` in `probe.result`, answers the sheet with a short "Signed in" page, and calls `cancel()` on the session. The session's callback is a custom scheme (`aceprobe`) that never arrives, so the sheet closes only when the app closes it or he does.

| Attempt | System prompts seen | Callback reached the listener | How the sheet closed |
|---|---|---|---|
| `ASWebAuthenticationSession`, `prefersEphemeralWebBrowserSession = false` | one alert: "“LoopbackProbe” Wants to Use “127.0.0.1” to Sign In" / "This allows the app and website to share information about you." with Cancel and Continue; the test pressed Continue | yes, within the 20 s (`code:standi`) | by the app: `cancel()` after the callback; the completion handler then reports `canceledLogin`, which the app must not read as his cancel |
| `ASWebAuthenticationSession`, `prefersEphemeralWebBrowserSession = true` | none | yes | by the app, as above |
| `SFSafariViewController` | none | yes | by the app: `dismiss` after the callback |
| `ASWebAuthenticationSession`, stand-in on an ordinary port (52619), no hop | the same alert as the first row | yes | by the app |

- Local-network prompt: none appeared in any run. The simulator shares the Mac's network stack, so this says nothing certain about a phone; a loopback listener is not expected to need it, but only his iPhone proves it.
- In the simulator 127.0.0.1 is the Mac's own loopback. The probe proves the sheet follows a 302 to `http://127.0.0.1:<port>/auth/callback` and that the app's listener receives it while the sheet is up; it does not prove the same on a phone, where the page comes from the internet and the listener is on the phone.
- The sign-in prompt names "127.0.0.1" because the probe's first address is on 127.0.0.1. With the real authorize address it would name OpenAI's host. With the ephemeral session there is no prompt, but also no saved ChatGPT cookies, so he types his password each time. T48 should use the non-ephemeral session (one prompt, then a remembered sign-in).
- Port 4190: WebKit refused to load the stand-in on 4190. With the stand-in there, the sheet never reached it (`authorize: 0` in the stand-in's log; the label stayed `idle`). 4190 is on the Fetch standard's blocked-port list. On a WebKit-blocked port the probe now opens its own listener's `/authorize`, which asks the stand-in (by `URLSession`, which does not block the port) and hands its 302 back to the sheet. The redirect to `/auth/callback` is then the stand-in's own, as before. The fourth row is the same flow with no hop.
- Two runs failed before the probe did anything, both while the Mac was busy with other builds: once the test runner stalled ("The test runner crashed while preparing to run tests ... handleStalledWait"), and once the app did not launch within 160 s ("Application ... does not have a process ID"). Each next run passed with nothing changed. The only other failures were the 4190 runs before the hop (above) and one Safari-view run where the test read `probe.result` while the Safari view covered it, a test bug since fixed.
- No NO-GO: the in-app callback works in all three ways the spec names.

## Differences from STAGE7

DIFF: Who may use it. STAGE7 section 3 quotes only "open-source and locally hosted apps"; the Quickstart also says "ChatGPT plan usage is available to all open-source partners and selected private clients." [Quickstart] ACE is a private client, and the pages put private clients behind OpenAI's selection. This is Open question 1, now with this sentence added.
DIFF: iOS. STAGE7 says iOS is not mentioned in the plan-usage pages. That is true of those pages, but the Sign in with ChatGPT set has an iOS page: system browser through `ASWebAuthenticationSession`, a registered client and an HTTPS Universal Link callback. [Mobile] It never mentions a loopback callback on a phone.
DIFF: Refresh request pinned (STAGE7 listed it as not found): `grant_type=refresh_token`, the issued `client_id`, `refresh_token`, `resource=https://api.openai.com/v1`, no `scope`. [Accounts]
DIFF: `earliest_refresh_at` has no documented rule, type or unit. [TokenRef] ACE's own rule is in "Tokens".
DIFF: Revoke pinned: form `token`, `token_type_hint=refresh_token`, `client_id`; an empty 200, also for a token that is already invalid. [Accounts]
DIFF: ID token claims pinned from the website flow's sample: `aud` is an array there. [Website] The stand-in sends `aud` as an array holding the issued id (T39's spec said "aud = the client id"); T44's check must accept a string or an array.
DIFF: More error codes than section 3 lists: `subscription_sharing_route_not_supported` (403), `subscription_sharing_user_unavailable` (503), `chatpass_v2_scope_not_authorized` and `chatpass_v2_invalid_authorization_context` (403), `invalid_client` on refresh, and admission failures (401, 403, 503) whose body is `{"detail":"…"}` with no `error` object. [Errors] 4.14 rule 9 still covers them (401 to `auth`, the rest to `failed`); T43 and T44 must not assume an `error` object.
DIFF: `subscription_sharing_usage_unavailable` can arrive inside `response.failed` after the stream starts, not only as HTTP 503. [Inference]
DIFF: The model list is `{"models":[{slug, display_name, visibility}]}`: the array is `models`, and `display_name` is what the picker shows. [Inference]
DIFF: A `service_tier` override is refused too (`subscription_sharing_unsupported_capability` names "service-tier override"). [Errors] Add it to the omit list of section 3.
DIFF: Between steps pinned: send back every item of the last answer's `output` unchanged and in order (reasoning items with `encrypted_content`, ids kept), then one `function_call_output` per call; `include` is not needed; take items from `response.completed`, not from `output_item.added`. [State] [Reasoning] [FC] [Create]
DIFF: Tool JSON pinned: function tools sit in `{type:"namespace", name, description, tools}`; strict mode needs every property in `required`, with optional ones typed `[…, "null"]`. [Create] [FC] The `namespace` field on a call comes from the reference's field list; no page shows a live namespaced call.
DIFF: `text.format` and `reasoning` are not covered by the plan-usage pages either way. [Limits] T43 sends `text.format` and keeps its own check; the fallback is in "Reply format".
DIFF: Turning plan use on after a decline: repeat sign-in with the issued id and the full scope set, with `prompt=consent` (`force_reconsent=true` only once OpenAI confirms it). [Errors] STAGE7 has no step for this; T44 or T48 needs it for "plan not enabled".
DIFF: The Self-hosted VMs page describes T57's pattern: finish the sign-in on one machine, move the credential record over a secure channel, and keep the receiving host's own host id. "Host-specific usage attribution and revocation of ChatGPT plan access for transferred sessions are not yet available." [VMs]
DIFF: Port 4190, the stand-in's assigned port, is on the Fetch standard's list of blocked ports. Node's built-in `fetch` refuses it with "bad port", so `openai-standin-check.mjs` uses `node:http`. Later checks must do the same, or run the stand-in on another port. (Found by running it; not from OpenAI's pages.)
DIFF: WebKit refuses port 4190 as well, so a sign-in sheet in the simulator cannot open the stand-in there directly. The probe opens its own listener's `/authorize` instead (see "iPhone"). T48's UI tests need the same hop, or a stand-in on another port. (Found by running it.)
DIFF: Decision 21 says "a small listener inside the app while the system sign-in sheet is open". The probe confirms the form: a custom callback scheme that never arrives, so the app ends the sheet itself with `cancel()` once its listener has the code, and treats the `canceledLogin` that follows as normal.

## Not provable without his sign-in

- That OpenAI accepts a dynamic registration from ACE at all, given "open-source and locally hosted apps" [Overview] and "selected private clients" [Quickstart]; and that the consent page shows the plan permission for it.
- That the real sign-in page, inside the iPhone's sheet, follows the 302 to `http://127.0.0.1:<port>/auth/callback` the same way the stand-in's does (a real page may use script, a form post or a different hop).
- That the phone's loopback listener survives the time he spends on the real sign-in page (password, two-factor, workspace choice).
- Which models his account lists, and that `gpt-6.2-sol` answers him.
- Whether `text.format` with a strict schema is accepted, and the real shape of a namespaced `function_call`.
- The real value and unit of `earliest_refresh_at`, and whether a refresh answer carries an `id_token`.
- The real body of a 401 for an expired access token.
- Whether his plan (Plus or Pro) is eligible, and how the five-hour limit feels in daily use.
- Behaviour after 30 days without use.
