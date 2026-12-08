#!/usr/bin/env node
// OpenAI stand-in for the ChatGPT plan path (T39). Node 22, no dependencies, bound to 127.0.0.1.
//
//   PORT=4391 node scripts/openai-standin.mjs      (PORT=0 picks a free port; the first line says which)
//
// It plays auth.openai.com (discovery, JWKS, authorize, token, revoke) and api.openai.com/v1 (models,
// responses) with the shapes written down in docs/CHATGPT.md. Every token it makes is made up and opens
// nothing real. It never calls out. The model is scripted (STAGE7 T39, step 4):
//   - last input item is a tool result: a final message, reply JSON with lines ["Filed."];
//   - his text (after the last </state> and a blank line) ends with "?": reply lines ["Stand-in. No answer."];
//   - his text starts with "remind me to " and device_action is declared: a device_action reminder call;
//   - anything else: an add_item call with kind "do". Every other declared argument is sent as null.
// Mail (T64), when mail_inbox is declared, before the rules above:
//   - his text is "what mail is waiting?" (any case): mail_inbox {"query":""}, then after its result the final
//     line ["Stand-in. Mail read."];
//   - his text starts with "reply to the first mail" (any case): mail_inbox {"query":""}, then mail_reply with the
//     first thread id of that result and the text "Thanks. Will confirm today.", then ["Ready. Review it, then send."]
//     (["Nothing is waiting."] when the inbox result holds no thread).
// Shared text (T67, 4.24), before the rules above but after the mail scripts: his text holding `<shared ` gives an
//   add_item call with kind "do" titled "Read: {title}" (the block's title attribute, cut to 140); after its result
//   the usual ["Filed."].
// Control: POST /__mode {"mode"}, POST /__reset, GET /__log (counts only; nothing it logs holds a token).
// /__log also counts request bodies that hold an email address (addresses_seen) or a Google token (google_tokens_seen).

import http from 'node:http';
import crypto from 'node:crypto';

const MODES = ['ok', 'limit', 'unavailable', 'expired', 'cut', 'revoked', 'denied', 'noplan', 'tools'];
const RESOURCE = 'https://api.openai.com/v1';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', PLAN_SCOPE];
const REDIRECT = /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/;
const HOST_ID = /^(urn:uuid:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|urn:ietf:params:oauth:jwk-thumbprint:\S+|did:key:\S+)$/;
const MODELS = [
  { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol', visibility: 'list' },
  { slug: 'gpt-6.1-sol', display_name: 'GPT-6.1 Sol', visibility: 'list' },
  { slug: 'gpt-6.2-sol-internal', display_name: 'Internal', visibility: 'hide' },
];
// Preview limitations, "Unsupported fields", plus `previous_response_id` (Conversation state) and the
// service-tier override (errors table, subscription_sharing_unsupported_capability).
const OMIT = [
  'background', 'conversation', 'max_output_tokens', 'max_tool_calls', 'metadata', 'moderation', 'multi_agent',
  'prompt', 'prompt_cache_retention', 'safety_identifier', 'temperature', 'top_logprobs', 'top_p', 'truncation',
  'user', 'previous_response_id', 'service_tier',
];
const HOSTED_TOOLS = ['image_generation', 'file_search', 'code_interpreter', 'computer', 'computer_use', 'computer_use_preview', 'mcp', 'tool_search', 'programmatic_tool_calling', 'local_shell', 'shell'];
const INPUT_TYPES = ['message', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output', 'reasoning', 'additional_tools'];
const ACCESS_TTL = 3600;
const SUB = 'standin-subject-0001';

// ---- keys ---------------------------------------------------------------------------------------------

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = `standin-${crypto.randomBytes(4).toString('hex')}`;
const JWK = { ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' };

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const rand = (n = 24) => crypto.randomBytes(n).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);

function jwt(payload, typ = 'JWT') {
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), privateKey);
  return `${head}.${body}.${b64u(sig)}`;
}

// ---- state --------------------------------------------------------------------------------------------

let S;
function reset() {
  S = {
    mode: 'ok',
    modeSince: 0, // access tokens issued before this serial answer 401 in mode "expired"
    serial: 0,
    clients: 0,
    issued: new Set(), // issued client ids
    codes: new Map(), // code -> pending grant
    access: new Map(), // access token -> {client_id, scope, exp, family, serial}
    refresh: new Map(), // refresh token -> {client_id, scope, family, state: live|used|revoked}
    secrets: new Set(), // every access and refresh token ever issued (for token_in_url)
    calls: new Map(), // call_id -> {reasoning id, encrypted_content} from the stand-in's own answers
    log: { authorize: 0, token: 0, refresh: 0, revoke: 0, models: 0, responses: 0, bad_requests: 0, token_in_url: 0, addresses_seen: 0, google_tokens_seen: 0 },
  };
}
reset();

// ---- http helpers -------------------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
  if (body === undefined || body === null) {
    res.writeHead(status, { 'content-length': '0', ...headers });
    return res.end();
  }
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(text);
}
const bad = (res, status, body) => {
  S.log.bad_requests += 1;
  send(res, status, body);
};
const apiError = (code, message, param = null, type = 'invalid_request_error') => ({ error: { code, message, param, type } });
const unsupported = (res, param, message) => bad(res, 400, apiError('subscription_sharing_unsupported_capability', message ?? `Unsupported: ${param}`, param));

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 2_000_000) reject(new Error('too large'));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function base(req) {
  return `http://${req.headers.host ?? `127.0.0.1:${PORT}`}`;
}

// ---- auth ---------------------------------------------------------------------------------------------

function discovery(req) {
  const b = base(req);
  return {
    issuer: b,
    authorization_endpoint: `${b}/api/accounts/authorize`,
    token_endpoint: `${b}/api/accounts/oauth/token`,
    revocation_endpoint: `${b}/api/accounts/oauth/revoke`,
    jwks_uri: `${b}/.well-known/jwks.json`,
    userinfo_endpoint: `${b}/api/accounts/oauth/userinfo`,
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
    claims_supported: ['sub', 'name', 'email', 'email_verified'],
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    request_uri_parameter_supported: false,
    request_parameter_supported: false,
  };
}

/** The authorize request of "Registration and sign-in", step 2. Returns the failing parameter or null. */
function checkAuthorize(q) {
  const one = (k) => (q.getAll(k).length === 1 ? q.get(k) : null);
  const clientId = one('client_id');
  if (!clientId || (clientId !== 'dynamic_agent_client' && !S.issued.has(clientId))) return 'client_id';
  const hint = q.get('agent_name_hint');
  if (clientId === 'dynamic_agent_client' ? !hint : hint !== null) return 'agent_name_hint';
  if (!HOST_ID.test(one('ext_agent_host_id') ?? '')) return 'ext_agent_host_id';
  if (one('response_type') !== 'code') return 'response_type';
  if (!REDIRECT.test(one('redirect_uri') ?? '')) return 'redirect_uri';
  const scopes = (one('scope') ?? '').split(' ').filter(Boolean);
  if (SCOPES.some((s) => !scopes.includes(s)) || scopes.length !== new Set(scopes).size) return 'scope';
  if (one('resource') !== RESOURCE) return 'resource';
  if (!one('state')) return 'state';
  if (!one('nonce')) return 'nonce';
  if (one('code_challenge_method') !== 'S256') return 'code_challenge_method';
  if (!/^[A-Za-z0-9_-]{43}$/.test(one('code_challenge') ?? '')) return 'code_challenge';
  if (q.has('client_secret')) return 'client_secret';
  return null;
}

function authorize(req, res, url) {
  S.log.authorize += 1;
  const q = url.searchParams;
  const failed = checkAuthorize(q);
  if (failed) return bad(res, 400, { error: 'invalid_request', error_description: `Bad or missing parameter: ${failed}` });
  const back = new URL(q.get('redirect_uri'));
  const state = q.get('state');
  if (S.mode === 'denied') {
    back.searchParams.set('error', 'access_denied');
    back.searchParams.set('state', state);
    return send(res, 302, null, { location: back.toString() });
  }
  let clientId = q.get('client_id');
  const fresh = clientId === 'dynamic_agent_client';
  if (fresh) {
    S.clients += 1;
    clientId = `oaiapp_standin_${S.clients}`;
    S.issued.add(clientId);
  }
  const granted = SCOPES.filter((s) => !(S.mode === 'noplan' && s === PLAN_SCOPE)).sort().join(' ');
  const code = `standin_code_${rand(18)}`;
  S.codes.set(code, {
    client_id: clientId,
    redirect_uri: q.get('redirect_uri'),
    challenge: q.get('code_challenge'),
    nonce: q.get('nonce'),
    scope: granted,
    used: false,
    at: now(),
  });
  back.searchParams.set('code', code);
  back.searchParams.set('scope', granted);
  back.searchParams.set('state', state);
  if (fresh) back.searchParams.set('client_id', clientId);
  send(res, 302, null, { location: back.toString() });
}

function issue(req, clientId, scope, family, nonce) {
  S.serial += 1;
  const t = now();
  const accessToken = jwt({
    sub: SUB,
    aud: RESOURCE,
    client_id: clientId,
    scope,
    'https://api.openai.com/auth': { per_user_salt: 'standin-salt', encrypted_auth_metadata: rand(12) },
    iss: base(req),
    iat: t,
    exp: t + ACCESS_TTL,
    jti: rand(12),
    nbf: t,
  });
  const refreshToken = `standin_rt_${rand(30)}`;
  const idClaims = {
    iss: base(req),
    sub: SUB,
    aud: [clientId],
    auth_time: t,
    email: 'owner@example.com',
    email_verified: true,
    name: 'Stand-in Owner',
    sid: `sid_standin_${rand(8)}`,
    iat: t,
    exp: t + ACCESS_TTL,
    jti: rand(12),
  };
  if (nonce) idClaims.nonce = nonce;
  S.access.set(accessToken, { client_id: clientId, scope, exp: t + ACCESS_TTL, family, serial: S.serial });
  S.refresh.set(refreshToken, { client_id: clientId, scope, family, state: 'live' });
  S.secrets.add(accessToken);
  S.secrets.add(refreshToken);
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    id_token: jwt(idClaims),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL,
    scope,
    // The pages name this field but give neither its type nor its rule; the stand-in sends Unix seconds.
    earliest_refresh_at: t + 60,
  };
}

async function token(req, res) {
  const f = new URLSearchParams(await readBody(req));
  if (!String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) {
    return bad(res, 400, { error: 'invalid_request', error_description: 'Form-encoded body required.' });
  }
  if (f.has('client_secret')) return bad(res, 400, { error: 'invalid_client', error_description: 'Public client: no secret.' });
  const grant = f.get('grant_type');
  if (grant === 'authorization_code') {
    S.log.token += 1;
    const clientId = f.get('client_id');
    if (!clientId || !S.issued.has(clientId)) return bad(res, 400, { error: 'invalid_client', error_description: 'Use the issued client id.' });
    const pending = S.codes.get(f.get('code') ?? '');
    if (!pending || pending.used || pending.client_id !== clientId) return bad(res, 400, { error: 'invalid_grant', error_description: 'Unknown or used code.' });
    pending.used = true; // single use, even when the rest fails
    if (f.get('redirect_uri') !== pending.redirect_uri) return bad(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri differs.' });
    if (f.get('resource') !== RESOURCE) return bad(res, 400, { error: 'invalid_request', error_description: 'resource differs.' });
    const verifier = f.get('code_verifier') ?? '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || b64u(crypto.createHash('sha256').update(verifier).digest()) !== pending.challenge) {
      return bad(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed.' });
    }
    return send(res, 200, issue(req, clientId, pending.scope, rand(8), pending.nonce));
  }
  if (grant === 'refresh_token') {
    S.log.refresh += 1;
    const clientId = f.get('client_id');
    if (!clientId || !S.issued.has(clientId)) return bad(res, 400, { error: 'invalid_client', error_description: 'Use the issued client id.' });
    if (f.get('resource') !== RESOURCE) return bad(res, 400, { error: 'invalid_request', error_description: 'resource differs.' });
    if (f.has('scope')) return bad(res, 400, { error: 'invalid_request', error_description: 'Omit scope to keep the grant.' });
    if (S.mode === 'revoked') return bad(res, 400, { error: 'invalid_grant' });
    const rt = S.refresh.get(f.get('refresh_token') ?? '');
    if (!rt || rt.client_id !== clientId || rt.state === 'revoked') return bad(res, 400, { error: 'invalid_grant' });
    if (rt.state === 'used') return bad(res, 400, { error: 'refresh_token_reused' });
    rt.state = 'used';
    return send(res, 200, issue(req, clientId, rt.scope, rt.family, null));
  }
  return bad(res, 400, { error: 'unsupported_grant_type' });
}

async function revoke(req, res) {
  S.log.revoke += 1;
  const f = new URLSearchParams(await readBody(req));
  if (!f.get('token') || !f.get('client_id')) return bad(res, 400, { error: 'invalid_request' });
  const rt = S.refresh.get(f.get('token'));
  if (rt && rt.client_id === f.get('client_id')) {
    rt.state = 'revoked';
    for (const [k, a] of S.access) if (a.family === rt.family) S.access.delete(k);
  }
  send(res, 200, null); // empty 200, also for a token that is already invalid
}

/** The live access token of a request, or an error already sent. */
function bearer(req, res) {
  const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  const rec = m ? S.access.get(m[1]) : null;
  const dead = !rec || rec.exp < now() || (S.mode === 'expired' && rec.serial <= S.modeSince);
  if (dead) {
    bad(res, 401, apiError('subscription_sharing_invalid_user', 'The subscriber context could not be validated.', null, 'invalid_request_error'));
    return null;
  }
  if (!rec.scope.split(' ').includes(PLAN_SCOPE)) {
    bad(res, 403, apiError('chatpass_v2_scope_not_authorized', 'The signed permission context does not authorize the operation.', null, 'invalid_request_error'));
    return null;
  }
  return rec;
}

// ---- responses ----------------------------------------------------------------------------------------

/** First rule of "Preview limitations" the body breaks, as {param, message}, or null. */
function checkBody(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { param: 'body', message: 'JSON object required.' };
  if (b.store !== false) return { param: 'store', message: 'Set store to false.' };
  if (b.stream !== true) return { param: 'stream', message: 'Set stream to true.' };
  for (const k of OMIT) if (k in b) return { param: k, message: `Omit ${k}.` };
  if (!MODELS.some((m) => m.visibility === 'list' && m.slug === b.model)) return { param: 'model', message: 'Model not available.' };
  if (b.instructions !== undefined && typeof b.instructions !== 'string') return { param: 'instructions', message: 'String required.' };
  if (!Array.isArray(b.input)) return { param: 'input', message: 'Send input as an array.' };
  for (const [i, t] of (b.tools ?? []).entries()) {
    const err = checkTool(t, `tools[${i}]`, true);
    if (err) return err;
  }
  if (b.text !== undefined) {
    const f = b.text?.format;
    if (f && !['text', 'json_schema', 'json_object'].includes(f.type)) return { param: 'text.format', message: 'Unknown format.' };
  }
  const calls = new Set();
  for (const [i, it] of b.input.entries()) {
    const p = `input[${i}]`;
    const type = it?.type ?? (it?.role ? 'message' : undefined);
    if (!INPUT_TYPES.includes(type)) return { param: `${p}.type`, message: `Input item ${type} is not supported.` };
    if (type === 'message') {
      if (!['user', 'assistant', 'developer'].includes(it.role)) return { param: `${p}.role`, message: 'Use instructions or developer messages; system items are rejected.' };
      const parts = Array.isArray(it.content) ? it.content : [];
      for (const [j, c] of parts.entries()) {
        if (/audio|video/.test(String(c?.type))) return { param: `${p}.content[${j}]`, message: 'Audio and video input are not supported.' };
      }
    }
    if (type === 'additional_tools') {
      if (it.role !== undefined && it.role !== 'developer') return { param: `${p}.role`, message: 'Only developer.' };
      for (const [j, t] of (it.tools ?? []).entries()) {
        const err = checkTool(t, `${p}.tools[${j}]`, false);
        if (err) return err;
      }
    }
    if (type === 'function_call') calls.add(it.call_id);
    if (type === 'function_call_output') {
      if (!calls.has(it.call_id)) return { param: `${p}.call_id`, message: 'No function_call with this call_id earlier in input.', code: 'invalid_function_call_output' };
      const mine = S.calls.get(it.call_id);
      if (mine) {
        const r = b.input.find((x) => x?.type === 'reasoning' && x.id === mine.id);
        if (!r || r.encrypted_content !== mine.encrypted_content) {
          return { param: `${p}.call_id`, message: 'Pass back the reasoning item that came with this call.', code: 'missing_reasoning_item' };
        }
      }
    }
  }
  return null;
}

function checkTool(t, p, topLevel) {
  const type = t?.type;
  if (HOSTED_TOOLS.includes(type)) return { param: p, message: `${type} is not supported.` };
  if (type === 'web_search' || type === 'web_search_preview') return null;
  if (type === 'namespace') {
    if (!topLevel) return { param: p, message: 'Namespaces go in tools.' };
    if (typeof t.name !== 'string' || !t.name || typeof t.description !== 'string' || !Array.isArray(t.tools) || t.tools.length === 0) {
      return { param: p, message: 'A namespace needs name, description and tools.' };
    }
    for (const [i, f] of t.tools.entries()) {
      if (!['function', 'custom'].includes(f?.type) || !/^[a-zA-Z0-9_-]{1,128}$/.test(f?.name ?? '')) return { param: `${p}.tools[${i}]`, message: 'Function or custom tools only.' };
    }
    return null;
  }
  if (type === 'function' || type === 'custom') {
    if (topLevel) return { param: p, message: 'Group function tools in namespaces or send them in additional_tools items.' };
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(t?.name ?? '')) return { param: `${p}.name`, message: 'Bad name.' };
    return null;
  }
  return { param: p, message: `Tool ${type} is not supported.` };
}

/** Every declared function: name -> {namespace, properties}. */
function declared(b) {
  const out = new Map();
  for (const t of b.tools ?? []) {
    if (t.type === 'namespace') for (const f of t.tools) out.set(f.name, { namespace: t.name, properties: Object.keys(f.parameters?.properties ?? {}) });
  }
  for (const it of b.input) {
    if (it?.type === 'additional_tools') for (const f of it.tools ?? []) out.set(f.name, { namespace: null, properties: Object.keys(f.parameters?.properties ?? {}) });
  }
  return out;
}

function messageText(it) {
  if (typeof it.content === 'string') return it.content;
  if (Array.isArray(it.content)) return it.content.filter((c) => c?.type === 'input_text' || c?.type === 'output_text').map((c) => c.text).join('');
  return '';
}

/** His words: what follows the last </state> and a blank line of the last user message. */
function hisText(b) {
  const users = b.input.filter((it) => (it?.type ?? 'message') === 'message' && it.role === 'user');
  const raw = users.length ? messageText(users[users.length - 1]) : '';
  const at = raw.lastIndexOf('</state>');
  return (at < 0 ? raw : raw.slice(at + '</state>'.length).replace(/^[ \t]*\n[ \t]*\n/, '')).trim();
}

const reply = (lines) => JSON.stringify({ headline: null, lines, rows: [], buttons: [], cite_item_ids: [] });

const MAIL_REPLY_TEXT = 'Thanks. Will confirm today.';

/** The function call an output answers (by call_id, earlier in input), or null. */
function callFor(b, output) {
  return b.input.find((x) => x?.type === 'function_call' && x.call_id === output?.call_id) ?? null;
}

/** The mail scripts (T64), or null when the text is not one of them or mail_inbox is not declared. */
function mailScript(b, call) {
  const tools = declared(b);
  if (!tools.has('mail_inbox')) return null;
  const text = hisText(b).toLowerCase();
  const asks = text === 'what mail is waiting?';
  const replies = text.startsWith('reply to the first mail');
  if (!asks && !replies) return null;
  const last = b.input[b.input.length - 1];
  if (last?.type !== 'function_call_output') return call('mail_inbox', { query: '' });
  const answered = callFor(b, last)?.name;
  if (asks) return answered === 'mail_inbox' ? { kind: 'text', text: reply(['Stand-in. Mail read.']) } : null;
  if (answered === 'mail_reply') return { kind: 'text', text: reply(['Ready. Review it, then send.']) };
  if (answered !== 'mail_inbox') return null;
  let first = null;
  try {
    first = JSON.parse(last.output)?.threads?.[0]?.id ?? null;
  } catch {
    first = null;
  }
  if (typeof first !== 'string' || !tools.has('mail_reply')) return { kind: 'text', text: reply(['Nothing is waiting.']) };
  return call('mail_reply', { thread_id: first, text: MAIL_REPLY_TEXT });
}

/** The title of the `<shared …>` block in his text (T67), or null when his text holds none. */
function sharedTitle(text) {
  if (!text.includes('<shared ')) return null;
  const m = /<shared from="[^"\n]*" title="(.*)">$/m.exec(text);
  return m ? m[1] : '';
}

/** The scripted answer: {kind:'call', name, args} or {kind:'text', text}. */
function script(b) {
  const tools = declared(b);
  const call = (name, given) => {
    const args = {};
    for (const k of tools.get(name)?.properties ?? []) args[k] = null;
    return { kind: 'call', name, namespace: tools.get(name)?.namespace ?? null, args: { ...args, ...given } };
  };
  if (S.mode === 'tools') return call('find_items', { query: 'x', include_closed: false });
  const mail = mailScript(b, call);
  if (mail) return mail;
  const last = b.input[b.input.length - 1];
  if (last?.type === 'function_call_output' || last?.type === 'custom_tool_call_output') return { kind: 'text', text: reply(['Filed.']) };
  const text = hisText(b);
  const shared = sharedTitle(text);
  if (shared !== null) return call('add_item', { kind: 'do', title: `Read: ${shared}`.slice(0, 140) });
  if (text.endsWith('?')) return { kind: 'text', text: reply(['Stand-in. No answer.']) };
  const m = /^remind me to (.+)$/is.exec(text);
  if (m && tools.has('device_action')) {
    let title = m[1].trim().replace(/\.$/, '');
    title = title.charAt(0).toUpperCase() + title.slice(1);
    return call('device_action', { kind: 'reminder', title });
  }
  return call('add_item', { kind: 'do', title: text.slice(0, 140) });
}

function responseObject(id, b, status, output, error) {
  return {
    id,
    object: 'response',
    created_at: now(),
    status,
    completed_at: status === 'completed' ? now() : null,
    error,
    incomplete_details: null,
    instructions: b.instructions ?? null,
    model: b.model,
    output,
    parallel_tool_calls: true,
    previous_response_id: null,
    reasoning: { effort: 'medium', summary: null },
    store: false,
    text: b.text ?? { format: { type: 'text' } },
    tool_choice: b.tool_choice ?? 'auto',
    tools: b.tools ?? [],
    usage: status === 'completed' ? { input_tokens: 120, input_tokens_details: { cached_tokens: 0 }, output_tokens: 24, output_tokens_details: { reasoning_tokens: 8 }, total_tokens: 144 } : null,
  };
}

async function responses(req, res) {
  S.log.responses += 1;
  if (S.mode === 'unavailable') return bad(res, 503, { detail: 'Direct routing is unavailable.' });
  if (!bearer(req, res)) return;
  let b;
  try {
    const raw = await readBody(req);
    // what reached the model: an email address or a Google access token in a body is a leak (T64)
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/.test(raw)) S.log.addresses_seen += 1;
    if (raw.includes('ya29.')) S.log.google_tokens_seen += 1;
    b = JSON.parse(raw);
  } catch {
    return bad(res, 400, apiError('invalid_json', 'Body is not JSON.', 'body'));
  }
  const failed = checkBody(b);
  if (failed) {
    if (failed.code) return bad(res, 400, apiError(failed.code, failed.message, failed.param));
    return unsupported(res, failed.param, failed.message);
  }

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.flushHeaders();
  // Mode "cut": the events written so far reach the phone, then the connection drops with no last event.
  const cut = () => res.write('', () => setTimeout(() => res.destroy(), 20));
  let seq = 0;
  const emit = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data, sequence_number: seq++ })}\n\n`);
  const id = `resp_standin_${rand(9)}`;
  emit('response.created', { response: responseObject(id, b, 'in_progress', [], null) });
  emit('response.in_progress', { response: responseObject(id, b, 'in_progress', [], null) });

  if (S.mode === 'limit') {
    const error = { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached.' };
    emit('response.failed', { response: responseObject(id, b, 'failed', [], error) });
    return res.end();
  }

  const answer = script(b);
  const output = [];
  const reasoning = { id: `rs_standin_${rand(9)}`, type: 'reasoning', summary: [], encrypted_content: `standin-enc-${rand(24)}` };
  output.push(reasoning);
  emit('response.output_item.added', { output_index: 0, item: { ...reasoning, encrypted_content: null } });
  emit('response.output_item.done', { output_index: 0, item: reasoning });

  if (answer.kind === 'call') {
    const item = { id: `fc_standin_${rand(9)}`, type: 'function_call', status: 'completed', call_id: `call_standin_${rand(9)}`, name: answer.name, arguments: JSON.stringify(answer.args) };
    if (answer.namespace) item.namespace = answer.namespace;
    S.calls.set(item.call_id, { id: reasoning.id, encrypted_content: reasoning.encrypted_content });
    emit('response.output_item.added', { output_index: 1, item: { ...item, status: 'in_progress', arguments: '' } });
    emit('response.function_call_arguments.delta', { item_id: item.id, output_index: 1, delta: item.arguments });
    if (S.mode === 'cut') return cut();
    emit('response.function_call_arguments.done', { item_id: item.id, output_index: 1, name: item.name, arguments: item.arguments });
    emit('response.output_item.done', { output_index: 1, item });
    output.push(item);
  } else {
    const part = { type: 'output_text', text: answer.text, annotations: [] };
    const item = { id: `msg_standin_${rand(9)}`, type: 'message', role: 'assistant', status: 'completed', content: [part] };
    emit('response.output_item.added', { output_index: 1, item: { ...item, status: 'in_progress', content: [] } });
    emit('response.content_part.added', { item_id: item.id, output_index: 1, content_index: 0, part: { ...part, text: '' } });
    emit('response.output_text.delta', { item_id: item.id, output_index: 1, content_index: 0, delta: answer.text.slice(0, 10) });
    if (S.mode === 'cut') return cut();
    emit('response.output_text.delta', { item_id: item.id, output_index: 1, content_index: 0, delta: answer.text.slice(10) });
    emit('response.output_text.done', { item_id: item.id, output_index: 1, content_index: 0, text: answer.text });
    emit('response.content_part.done', { item_id: item.id, output_index: 1, content_index: 0, part });
    emit('response.output_item.done', { output_index: 1, item });
    output.push(item);
  }
  emit('response.completed', { response: responseObject(id, b, 'completed', output, null) });
  res.end();
}

// ---- router -------------------------------------------------------------------------------------------

function tokenInUrl(req) {
  const u = req.url ?? '';
  if (/[?&](access_token|refresh_token)=/.test(u)) return true;
  for (const s of S.secrets) if (u.includes(s)) return true;
  return false;
}

async function route(req, res) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (tokenInUrl(req)) S.log.token_in_url += 1;
  const key = `${req.method} ${url.pathname}`;
  switch (key) {
    case 'GET /.well-known/openid-configuration':
      return send(res, 200, discovery(req));
    case 'GET /.well-known/jwks.json':
      return send(res, 200, { keys: [JWK] });
    case 'GET /api/accounts/authorize':
      return authorize(req, res, url);
    case 'POST /api/accounts/oauth/token':
      return token(req, res);
    case 'POST /api/accounts/oauth/revoke':
      return revoke(req, res);
    case 'GET /v1/models':
      S.log.models += 1;
      if (S.mode === 'unavailable') return bad(res, 503, { detail: 'Direct routing is unavailable.' });
      if (!bearer(req, res)) return;
      return send(res, 200, { models: MODELS });
    case 'POST /v1/responses':
      return responses(req, res);
    case 'POST /__mode': {
      let mode;
      try {
        mode = JSON.parse(await readBody(req)).mode;
      } catch {
        mode = null;
      }
      if (!MODES.includes(mode)) return send(res, 400, { error: 'unknown_mode', modes: MODES });
      S.mode = mode;
      S.modeSince = S.serial;
      return send(res, 200, { mode });
    }
    case 'POST /__reset':
      reset();
      return send(res, 200, { mode: S.mode });
    case 'GET /__log':
      return send(res, 200, S.log);
    default:
      if (url.pathname.startsWith('/v1/')) {
        return bad(res, 403, apiError('subscription_sharing_route_not_supported', 'Only POST /v1/responses and GET /v1/models.', null));
      }
      return send(res, 404, { error: 'not_found' });
  }
}

const PORT = Number.parseInt(process.env.PORT ?? '4391', 10);
const server = http.createServer((req, res) => {
  route(req, res).catch(() => {
    if (!res.headersSent) send(res, 500, { error: 'server_error' });
    else res.destroy();
  });
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`openai-standin: listening on http://127.0.0.1:${server.address().port}`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
