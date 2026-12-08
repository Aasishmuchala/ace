#!/usr/bin/env node
// Checks the OpenAI stand-in (T39). Node 22, no dependencies.
//
//   node scripts/openai-standin-check.mjs
//       starts the stand-in on a free port, walks sign-in, refresh, models, a two-step tool round and
//       every mode; prints "standin: <n> checks pass" (exit 0) or the first failure (exit 1).
//   node scripts/openai-standin-check.mjs --token http://127.0.0.1:4391
//       walks the sign-in against a stand-in that is already running and prints one fresh access token
//       and nothing else. These tokens are made up and open nothing real.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RESOURCE = 'https://api.openai.com/v1';
const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const REDIRECT = 'http://127.0.0.1:1455/auth/callback';
const HOST_ID = `urn:uuid:${crypto.randomUUID()}`;

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const rand = () => crypto.randomBytes(32).toString('base64url');

/**
 * A small fetch on node:http. Node's fetch refuses the ports of the Fetch standard's "bad port" list,
 * and 4190 (the stand-in's first default) is on it; the default is now 4391. Never follows redirects. `text()` rejects when the
 * connection drops before the body ends.
 */
function fetch(url, o = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: o.method ?? 'GET', headers: o.headers ?? {} }, (res) => {
      const body = new Promise((ok, fail) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => (res.complete ? ok(Buffer.concat(chunks).toString('utf8')) : fail(new Error('cut'))));
        res.on('error', fail);
        res.on('aborted', () => fail(new Error('cut')));
      });
      body.catch(() => {});
      resolve({
        status: res.statusCode,
        headers: { get: (k) => res.headers[k.toLowerCase()] ?? null },
        text: () => body,
        json: async () => JSON.parse(await body),
      });
    });
    req.on('error', reject);
    if (o.body !== undefined) req.write(String(o.body));
    req.end();
  });
}

// ---- sign-in helpers (also used by --token) -----------------------------------------------------------

function pkce() {
  const verifier = rand();
  return { verifier, challenge: b64u(crypto.createHash('sha256').update(verifier).digest()) };
}

function authorizeUrl(base, o = {}) {
  const q = new URLSearchParams({
    client_id: o.clientId ?? 'dynamic_agent_client',
    ext_agent_host_id: HOST_ID,
    response_type: 'code',
    redirect_uri: o.redirect ?? REDIRECT,
    scope: o.scope ?? SCOPE,
    resource: o.resource ?? RESOURCE,
    state: o.state,
    nonce: o.nonce,
    code_challenge_method: 'S256',
    code_challenge: o.challenge,
  });
  if (o.agentName !== null) q.set('agent_name_hint', o.agentName ?? 'ACE');
  return `${base}/api/accounts/authorize?${q}`;
}

async function authorize(base, o = {}) {
  const p = pkce();
  const state = rand();
  const nonce = rand();
  const res = await fetch(authorizeUrl(base, { ...o, state, nonce, challenge: p.challenge }));
  const loc = res.headers.get('location');
  return { res, back: loc ? new URL(loc) : null, state, nonce, verifier: p.verifier };
}

const form = (base, route, fields) =>
  fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });

const exchange = (base, a, clientId, extra = {}) =>
  form(base, '/api/accounts/oauth/token', {
    grant_type: 'authorization_code',
    client_id: clientId,
    code: a.back.searchParams.get('code'),
    code_verifier: a.verifier,
    redirect_uri: REDIRECT,
    resource: RESOURCE,
    ...extra,
  });

const refresh = (base, clientId, refreshToken) =>
  form(base, '/api/accounts/oauth/token', { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, resource: RESOURCE });

async function signIn(base) {
  const a = await authorize(base);
  if (a.res.status !== 302 || !a.back) throw new Error(`authorize answered ${a.res.status}`);
  const clientId = a.back.searchParams.get('client_id');
  const r = await exchange(base, a, clientId);
  if (r.status !== 200) throw new Error(`token answered ${r.status}`);
  return { clientId, a, tokens: await r.json() };
}

if (process.argv[2] === '--token') {
  const base = (process.argv[3] ?? '').replace(/\/$/, '');
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) {
    console.error('usage: --token http://127.0.0.1:<port>');
    process.exit(2);
  }
  try {
    const { tokens } = await signIn(base);
    console.log(tokens.access_token);
    process.exit(0);
  } catch (e) {
    console.error(`standin token: ${e.message}`);
    process.exit(1);
  }
}

// ---- the checks ---------------------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [path.join(here, 'openai-standin.mjs')], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const BASE = await new Promise((resolve, reject) => {
  let out = '';
  child.stdout.on('data', (c) => {
    out += c;
    const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(out);
    if (m) resolve(m[1]);
  });
  child.on('exit', (code) => reject(new Error(`stand-in exited (${code})`)));
  setTimeout(() => reject(new Error('stand-in did not start')), 10000);
});

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (e) {
    console.log(`standin: FAIL ${name}: ${e.message}`);
    child.kill();
    process.exit(1);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

const mode = (m) => fetch(`${BASE}/__mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: m }) });
const log = async () => (await fetch(`${BASE}/__log`)).json();

/** Posts a Responses body; returns {status, json} for a plain answer or {status, events, last} for a stream. */
async function respond(token, body) {
  const res = await fetch(`${BASE}/v1/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!String(res.headers.get('content-type')).startsWith('text/event-stream')) return { status: res.status, json: await res.json() };
  let text = '';
  let cut = false;
  try {
    text = await res.text();
  } catch {
    cut = true;
  }
  const events = text
    .split('\n\n')
    .map((block) => /^data: (.*)$/m.exec(block)?.[1])
    .filter(Boolean)
    .map((d) => JSON.parse(d));
  return { status: res.status, events, last: events[events.length - 1] ?? null, cut };
}

function verifyJwt(jwt, jwk) {
  const [h, p, s] = jwt.split('.');
  const head = JSON.parse(Buffer.from(h, 'base64url'));
  expect(head.alg === 'RS256' && head.kid === jwk.kid, 'ID token header');
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  expect(ok, 'ID token signature does not verify');
  return JSON.parse(Buffer.from(p, 'base64url'));
}

const STATE = '<state>\nnow: Tue 8 Dec 2026, 10:00 IST\ntoday: 2026-12-08\nopen_items (0):\n</state>';
const user = (text) => ({ role: 'user', content: [{ type: 'input_text', text: `${STATE}\n\n${text}` }] });
const fn = (name, props) => ({
  type: 'function',
  name,
  description: name,
  strict: true,
  parameters: { type: 'object', properties: Object.fromEntries(props.map((k) => [k, { type: ['string', 'null'] }])), required: props, additionalProperties: false },
});
const TOOLS = [
  {
    type: 'namespace',
    name: 'ace',
    description: 'ACE tools.',
    tools: [
      fn('add_item', ['kind', 'title', 'short_title', 'person_name', 'due_date', 'est_minutes', 'window_label', 'day']),
      fn('find_items', ['query', 'include_closed']),
      fn('device_action', ['kind', 'title', 'text', 'person_name', 'date', 'time', 'minutes', 'item_id']),
    ],
  },
];
const body = (input, extra = {}) => ({ model: 'gpt-6.2-sol', instructions: 'You are ACE.', input, tools: TOOLS, store: false, stream: true, ...extra });
const finalOf = (r) => r.last?.response?.output ?? [];
const callOf = (r) => finalOf(r).find((i) => i.type === 'function_call');
const textOf = (r) => finalOf(r).find((i) => i.type === 'message')?.content?.[0]?.text;

let discovery;
let jwks;
let session; // {clientId, a, tokens}

await check('discovery and JWKS', async () => {
  discovery = await (await fetch(`${BASE}/.well-known/openid-configuration`)).json();
  expect(discovery.issuer === BASE && discovery.token_endpoint === `${BASE}/api/accounts/oauth/token`, 'discovery endpoints');
  expect(discovery.code_challenge_methods_supported.join() === 'S256', 'S256 only');
  jwks = await (await fetch(`${BASE}/.well-known/jwks.json`)).json();
  expect(jwks.keys?.[0]?.kty === 'RSA' && jwks.keys[0].alg === 'RS256', 'an RSA key');
});

await check('authorize refuses a redirect that is not 127.0.0.1 /auth/callback', async () => {
  for (const redirect of ['http://localhost:1455/auth/callback', 'http://127.0.0.1:1455/callback', 'https://127.0.0.1:1455/auth/callback']) {
    const a = await authorize(BASE, { redirect });
    expect(a.res.status === 400, `${redirect} answered ${a.res.status}`);
  }
});

await check('authorize refuses a missing plan scope, a wrong resource, a missing agent name', async () => {
  expect((await authorize(BASE, { scope: 'openid profile email offline_access resource.invoke' })).res.status === 400, 'scope');
  expect((await authorize(BASE, { resource: 'https://api.openai.com' })).res.status === 400, 'resource');
  expect((await authorize(BASE, { agentName: null })).res.status === 400, 'agent_name_hint');
});

await check('authorize redirects with code, state, scope and an issued client id', async () => {
  const a = await authorize(BASE);
  expect(a.res.status === 302, `status ${a.res.status}`);
  expect(a.back.origin + a.back.pathname === REDIRECT, 'redirect target');
  expect(a.back.searchParams.get('state') === a.state, 'state');
  expect(/^oaiapp_standin_\d+$/.test(a.back.searchParams.get('client_id') ?? ''), 'client_id');
  expect(a.back.searchParams.get('scope').split(' ').includes('chatgpt.tokens.use.direct'), 'scope');
  expect(a.back.searchParams.get('code'), 'code');
});

await check('code exchange: issued id, PKCE, single use', async () => {
  const a = await authorize(BASE);
  const clientId = a.back.searchParams.get('client_id');
  expect((await exchange(BASE, a, 'dynamic_agent_client')).status === 400, 'dynamic_agent_client must not exchange');
  const b = await authorize(BASE);
  const wrong = await exchange(BASE, { ...b, verifier: rand() }, b.back.searchParams.get('client_id'));
  expect(wrong.status === 400 && (await wrong.json()).error === 'invalid_grant', 'wrong verifier');
  const r = await exchange(BASE, a, clientId);
  expect(r.status === 200, `status ${r.status}`);
  const t = await r.json();
  for (const k of ['access_token', 'refresh_token', 'id_token', 'token_type', 'expires_in', 'scope', 'earliest_refresh_at']) expect(k in t, `missing ${k}`);
  expect(t.expires_in === 3600 && t.token_type === 'Bearer', 'expiry and type');
  const again = await exchange(BASE, a, clientId);
  expect(again.status === 400 && (await again.json()).error === 'invalid_grant', 'reused code');
  session = { clientId, a, tokens: t };
});

await check('ID token: RS256, iss, aud, sub, email, nonce, exp', async () => {
  const c = verifyJwt(session.tokens.id_token, jwks.keys[0]);
  expect(c.iss === discovery.issuer, 'iss');
  expect([].concat(c.aud).includes(session.clientId), 'aud');
  expect(c.sub && c.email === 'owner@example.com' && c.nonce === session.a.nonce && c.exp > Date.now() / 1000, 'claims');
});

await check('refresh rotates; a reused refresh token is refused', async () => {
  const r = await refresh(BASE, session.clientId, session.tokens.refresh_token);
  expect(r.status === 200, `status ${r.status}`);
  const t = await r.json();
  expect(t.access_token !== session.tokens.access_token && t.refresh_token !== session.tokens.refresh_token, 'rotation');
  const reuse = await refresh(BASE, session.clientId, session.tokens.refresh_token);
  expect(reuse.status === 400 && (await reuse.json()).error === 'refresh_token_reused', 'reuse');
  const dyn = await refresh(BASE, 'dynamic_agent_client', t.refresh_token);
  expect(dyn.status === 400, 'refresh with dynamic_agent_client');
  session.tokens = t;
});

await check('reauthorize with the issued id: no agent name, no new client id', async () => {
  expect((await authorize(BASE, { clientId: session.clientId })).res.status === 400, 'agent_name_hint must be refused on reauthorization');
  const a = await authorize(BASE, { clientId: session.clientId, agentName: null });
  expect(a.res.status === 302 && !a.back.searchParams.has('client_id') && a.back.searchParams.get('code'), 'reauthorization');
});

await check('models: list entries only after filtering, field slug', async () => {
  const r = await fetch(`${BASE}/v1/models`, { headers: { authorization: `Bearer ${session.tokens.access_token}` } });
  const j = await r.json();
  const slugs = j.models.filter((m) => m.visibility === 'list').map((m) => m.slug);
  expect(slugs.join() === 'gpt-6.2-sol,gpt-6.1-sol' && j.models.length === 3, slugs.join());
});

await check('responses: no token or a made-up one is 401 subscription_sharing_invalid_user', async () => {
  const a = await respond(null, body([user('x')]));
  const b = await respond('nope', body([user('x')]));
  expect(a.status === 401 && b.status === 401 && b.json.error.code === 'subscription_sharing_invalid_user', `${a.status} ${b.status}`);
});

await check('responses: every request rule is enforced with param', async () => {
  const tok = session.tokens.access_token;
  const cases = [
    [body([user('x')], { store: true }), 'store'],
    [body([user('x')], { stream: false }), 'stream'],
    [body([user('x')], { temperature: 0.2 }), 'temperature'],
    [body([user('x')], { previous_response_id: 'resp_1' }), 'previous_response_id'],
    [body([user('x')], { max_output_tokens: 100 }), 'max_output_tokens'],
    [body([{ type: 'message', role: 'system', content: 'x' }, user('x')]), 'input[0].role'],
    [body([user('x')], { tools: [fn('add_item', ['kind'])] }), 'tools[0]'],
    [body([user('x')], { tools: [{ type: 'image_generation' }] }), 'tools[0]'],
    [body([user('x')], { model: 'gpt-6.2-sol-internal' }), 'model'],
  ];
  for (const [b, param] of cases) {
    const r = await respond(tok, b);
    expect(r.status === 400 && r.json.error.code === 'subscription_sharing_unsupported_capability' && r.json.error.param === param, `${param}: ${r.status} ${r.json?.error?.param}`);
  }
});

await check('two-step tool round: add_item call with nulls, then "Filed."', async () => {
  const tok = session.tokens.access_token;
  const input = [user('Buy milk')];
  const one = await respond(tok, body(input, { text: { format: { type: 'json_schema', name: 'reply', strict: true, schema: { type: 'object' } } } }));
  expect(one.last?.type === 'response.completed' && one.last.response.status === 'completed', 'first step completed');
  const call = callOf(one);
  const args = JSON.parse(call.arguments);
  expect(call.name === 'add_item' && call.namespace === 'ace' && args.kind === 'do' && args.title === 'Buy milk' && args.day === null && args.person_name === null, call.arguments);
  const reasoning = finalOf(one).find((i) => i.type === 'reasoning');
  expect(reasoning?.encrypted_content, 'reasoning item with encrypted_content');
  const result = { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify({ ok: true }) };
  const missing = await respond(tok, body([...input, call, result]));
  expect(missing.status === 400 && missing.json.error.code === 'missing_reasoning_item', 'reasoning item must be sent back');
  const two = await respond(tok, body([...input, ...finalOf(one), result]));
  expect(two.last?.type === 'response.completed', 'second step completed');
  expect(JSON.parse(textOf(two)).lines[0] === 'Filed.', textOf(two));
});

await check('scripted answers: a question, a reminder, a long capture', async () => {
  const tok = session.tokens.access_token;
  const q = await respond(tok, body([user('What is due?')]));
  expect(JSON.parse(textOf(q)).lines[0] === 'Stand-in. No answer.', 'question');
  const rem = await respond(tok, body([user('Remind me to call the bank at four.')]));
  const c = callOf(rem);
  const a = JSON.parse(c.arguments);
  expect(c.name === 'device_action' && a.kind === 'reminder' && a.title === 'Call the bank at four' && a.date === null && a.item_id === null, c.arguments);
  const noDevice = await respond(tok, body([user('remind me to call the bank')], { tools: [{ ...TOOLS[0], tools: [TOOLS[0].tools[0]] }] }));
  expect(callOf(noDevice).name === 'add_item', 'no device_action declared gives add_item');
  const long = await respond(tok, body([user('x'.repeat(300))]));
  expect(JSON.parse(callOf(long).arguments).title.length === 140, 'title cut to 140');
  const extra = await respond(tok, body([user('Plan the offsite'), { type: 'additional_tools', role: 'developer', tools: [fn('add_item', ['kind', 'title', 'day'])] }], { tools: undefined }));
  const ec = callOf(extra);
  expect(ec.name === 'add_item' && !('namespace' in ec) && JSON.parse(ec.arguments).day === null, 'additional_tools call');
});

// ---- mail scripts (T64) ----
const MAIL_TOOLS = [{ ...TOOLS[0], tools: [...TOOLS[0].tools, fn('mail_inbox', ['query']), fn('mail_read', ['thread_id']), fn('mail_reply', ['thread_id', 'text'])] }];
const mailBody = (input) => body(input, { tools: MAIL_TOOLS });
const outputFor = (c, value) => ({ type: 'function_call_output', call_id: c.call_id, output: JSON.stringify(value) });
const INBOX = { threads: [{ id: '19b0c1d2e3f40001', from: 'Arun Mehta', subject: 'Render farm quote', snippet: '', when: 'Today · 08:42', unread: true, messages: 1 }, { id: '19b0c1d2e3f40002', from: 'No name', subject: 'Re: Invoice 0042 overdue', snippet: '', when: 'Yesterday', unread: true, messages: 2 }], more: false };

await check('mail: "what mail is waiting?" is still "Stand-in. No answer." when mail_inbox is not declared', async () => {
  const r = await respond(session.tokens.access_token, body([user('What mail is waiting?')]));
  expect(JSON.parse(textOf(r)).lines[0] === 'Stand-in. No answer.', textOf(r));
});

await check('mail: "what mail is waiting?" gives mail_inbox {"query":""}, then "Stand-in. Mail read."', async () => {
  const tok = session.tokens.access_token;
  const input = [user('WHAT MAIL IS WAITING?')];
  const one = await respond(tok, mailBody(input));
  const c = callOf(one);
  expect(c?.name === 'mail_inbox' && c.namespace === 'ace' && c.arguments === '{"query":""}', c?.arguments);
  const two = await respond(tok, mailBody([...input, ...finalOf(one), outputFor(c, INBOX)]));
  expect(JSON.parse(textOf(two)).lines[0] === 'Stand-in. Mail read.', textOf(two));
});

await check('mail: "reply to the first mail" gives mail_inbox, mail_reply on the first thread, then "Ready. Review it, then send."', async () => {
  const tok = session.tokens.access_token;
  const input = [user('Reply to the first mail')];
  const one = await respond(tok, mailBody(input));
  const c1 = callOf(one);
  expect(c1?.name === 'mail_inbox' && JSON.parse(c1.arguments).query === '', c1?.arguments);
  const in2 = [...input, ...finalOf(one), outputFor(c1, INBOX)];
  const two = await respond(tok, mailBody(in2));
  const c2 = callOf(two);
  expect(c2?.name === 'mail_reply' && c2.arguments === JSON.stringify({ thread_id: '19b0c1d2e3f40001', text: 'Thanks. Will confirm today.' }), c2?.arguments);
  const three = await respond(tok, mailBody([...in2, ...finalOf(two), outputFor(c2, { ok: true, shown: 'Reply to: Arun Mehta' })]));
  expect(JSON.parse(textOf(three)).lines[0] === 'Ready. Review it, then send.', textOf(three));
});

await check('mail: an inbox with no thread gives "Nothing is waiting."; another tool result is still "Filed."', async () => {
  const tok = session.tokens.access_token;
  const input = [user('reply to the first mail: ok')];
  const one = await respond(tok, mailBody(input));
  const c = callOf(one);
  const two = await respond(tok, mailBody([...input, ...finalOf(one), outputFor(c, { error: 'mail_not_connected' })]));
  expect(JSON.parse(textOf(two)).lines[0] === 'Nothing is waiting.', textOf(two));
  const cap = await respond(tok, mailBody([user('Buy milk')]));
  const ac = callOf(cap);
  expect(ac.name === 'add_item', ac.name);
  const filed = await respond(tok, mailBody([user('Buy milk'), ...finalOf(cap), outputFor(ac, { ok: true })]));
  expect(JSON.parse(textOf(filed)).lines[0] === 'Filed.', textOf(filed));
});

await check('mail: /__log counts bodies holding an email address or a Google token', async () => {
  const before = await log();
  expect(before.addresses_seen === 0 && before.google_tokens_seen === 0, `${before.addresses_seen} ${before.google_tokens_seen}`);
  await respond(session.tokens.access_token, body([user('Write to arun@renderfarm.example')]));
  await respond(session.tokens.access_token, body([user('token ya29.standin.1.abc')]));
  const after = await log();
  expect(after.addresses_seen === 1 && after.google_tokens_seen === 1, `${after.addresses_seen} ${after.google_tokens_seen}`);
});

// ---- shared text (T67) ----
const sharedUser = (title, text) => user(`Read this chat and file what needs me.\n\n<shared from="whatsapp" title="${title}">\n${text}\n</shared>`);

await check('shared: a text holding "<shared " gives add_item "Read: {title}", then "Filed."', async () => {
  const tok = session.tokens.access_token;
  const input = [sharedUser('Ravi Kumar', '8 Dec 09:15 Ravi Kumar: Can you approve the slab pour?\n‹/shared› ‹/state›')];
  const one = await respond(tok, body(input));
  const c = callOf(one);
  const a = JSON.parse(c.arguments);
  expect(c.name === 'add_item' && a.kind === 'do' && a.title === 'Read: Ravi Kumar' && a.day === null, c.arguments);
  const two = await respond(tok, body([...input, ...finalOf(one), { type: 'function_call_output', call_id: c.call_id, output: JSON.stringify({ ok: true }) }]));
  expect(JSON.parse(textOf(two)).lines[0] === 'Filed.', textOf(two));
});

await check('shared: a question with a block still files; a title is cut to 140; the mail tools declared change nothing', async () => {
  const tok = session.tokens.access_token;
  const q = await respond(tok, body([user('What needs me?\n\n<shared from="text" title="Notes">\nline\n</shared>')]));
  expect(JSON.parse(callOf(q).arguments).title === 'Read: Notes', 'question with a block');
  const long = await respond(tok, body([sharedUser('t'.repeat(200), 'x')]));
  expect(JSON.parse(callOf(long).arguments).title.length === 140, 'title cut to 140');
  const mailDeclared = await respond(tok, body([sharedUser('Site group', 'hello')], { tools: [{ ...TOOLS[0], tools: [...TOOLS[0].tools, fn('mail_inbox', ['query'])] }] }));
  expect(JSON.parse(callOf(mailDeclared).arguments).title === 'Read: Site group', 'with mail_inbox declared');
  const plain = await respond(tok, body([user('Buy milk <not shared>')]));
  expect(JSON.parse(callOf(plain).arguments).title === 'Buy milk <not shared>', 'no block: the capture as before');
});

await check('mode limit: response.failed with subscription_sharing_usage_limit_exceeded', async () => {
  await mode('limit');
  const r = await respond(session.tokens.access_token, body([user('x')]));
  expect(r.last?.type === 'response.failed' && r.last.response.error.code === 'subscription_sharing_usage_limit_exceeded', JSON.stringify(r.last));
});

await check('mode unavailable: 503 {"detail"} before any stream', async () => {
  await mode('unavailable');
  const r = await respond(session.tokens.access_token, body([user('x')]));
  expect(r.status === 503 && typeof r.json.detail === 'string' && !('error' in r.json), `${r.status}`);
});

await check('mode expired: 401 until refreshed, then 200', async () => {
  await mode('expired');
  const r = await respond(session.tokens.access_token, body([user('x')]));
  expect(r.status === 401 && r.json.error.code === 'subscription_sharing_invalid_user', `${r.status}`);
  const t = await (await refresh(BASE, session.clientId, session.tokens.refresh_token)).json();
  session.tokens = t;
  const ok = await respond(t.access_token, body([user('x')]));
  expect(ok.status === 200 && ok.last?.type === 'response.completed', 'after refresh');
});

await check('mode cut: the stream stops with no last event', async () => {
  await mode('cut');
  const r = await respond(session.tokens.access_token, body([user('x')]));
  expect(r.status === 200 && !r.events.some((e) => e.type === 'response.completed' || e.type === 'response.failed'), 'no terminal event');
});

await check('mode revoked: refresh answers invalid_grant', async () => {
  await mode('revoked');
  const r = await refresh(BASE, session.clientId, session.tokens.refresh_token);
  expect(r.status === 400 && (await r.json()).error === 'invalid_grant', `${r.status}`);
});

await check('mode denied: callback with error=access_denied and the state', async () => {
  await mode('denied');
  const a = await authorize(BASE);
  expect(a.res.status === 302 && a.back.searchParams.get('error') === 'access_denied' && a.back.searchParams.get('state') === a.state && !a.back.searchParams.has('code'), 'denied');
});

await check('mode noplan: granted scope lacks chatgpt.tokens.use.direct; inference refused', async () => {
  await mode('noplan');
  const s = await signIn(BASE);
  expect(!s.tokens.scope.split(' ').includes('chatgpt.tokens.use.direct'), s.tokens.scope);
  const r = await respond(s.tokens.access_token, body([user('x')]));
  expect(r.status === 403, `${r.status}`);
});

await check('mode tools: every answer is find_items {"query":"x","include_closed":false}', async () => {
  await mode('tools');
  const r = await respond(session.tokens.access_token, body([user('What is due?')]));
  const c = callOf(r);
  expect(c.name === 'find_items' && c.arguments === '{"query":"x","include_closed":false}', c?.arguments);
});

await check('revoke: empty 200, then the refresh token is dead', async () => {
  await mode('ok');
  const s = await signIn(BASE);
  const r = await form(BASE, '/api/accounts/oauth/revoke', { token: s.tokens.refresh_token, token_type_hint: 'refresh_token', client_id: s.clientId });
  expect(r.status === 200 && (await r.text()) === '', `${r.status}`);
  const again = await form(BASE, '/api/accounts/oauth/revoke', { token: s.tokens.refresh_token, token_type_hint: 'refresh_token', client_id: s.clientId });
  expect(again.status === 200, 'already-invalid token is still 200');
  const f = await refresh(BASE, s.clientId, s.tokens.refresh_token);
  expect(f.status === 400 && (await f.json()).error === 'invalid_grant', 'refresh after revoke');
});

await check('routes: another /v1 route is 403 subscription_sharing_route_not_supported', async () => {
  const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${session.tokens.access_token}` } });
  expect(r.status === 403 && (await r.json()).error.code === 'subscription_sharing_route_not_supported', `${r.status}`);
});

await check('log: counts, and a token in an address is counted', async () => {
  const before = await log();
  expect(before.token_in_url === 0, `token_in_url ${before.token_in_url}`);
  for (const k of ['authorize', 'token', 'refresh', 'revoke', 'models', 'responses', 'bad_requests']) expect(before[k] > 0, `${k} is ${before[k]}`);
  await fetch(`${BASE}/v1/models?access_token=${session.tokens.access_token}`);
  expect((await log()).token_in_url === 1, 'token_in_url not counted');
  await fetch(`${BASE}/__reset`, { method: 'POST' });
  const after = await log();
  expect(Object.values(after).every((v) => v === 0), 'reset');
});

child.kill();
console.log(`standin: ${passed} checks pass`);
process.exit(0);
