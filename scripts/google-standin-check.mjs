#!/usr/bin/env node
// Checks the Google stand-in (T58). Node 22, no dependencies.
//
//   node scripts/google-standin-check.mjs
//       starts the stand-in on a free port, walks authorize, exchange, refresh, each Gmail call, a draft
//       and its send, the second send refused, each trap and each mode; prints
//       "google-standin: <n> checks pass" (exit 0) or the first failure (exit 1).
//   node scripts/google-standin-check.mjs --token http://127.0.0.1:4392
//       walks the sign-in against a stand-in that is already running and prints one fresh access token
//       and nothing else. These tokens are made up and open nothing real.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
const REDIRECT = 'com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/oauth2redirect';
const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';
const SCOPE = `openid email ${READ} ${COMPOSE}`;
const WAITING_Q = 'in:inbox is:unread newer_than:14d -category:promotions -category:social -category:forums -category:updates';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const rand = () => crypto.randomBytes(32).toString('base64url');

/** A small fetch on node:http (no redirects followed). `timeout` ms aborts and rejects with "timeout". */
function fetch(url, o = {}) {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : String(o.body);
    const headers = { ...(o.headers ?? {}), ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) };
    const req = http.request(url, { method: o.method ?? 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] ?? null }, text, json: () => JSON.parse(text) });
      });
      res.on('error', reject);
    });
    if (o.timeout) {
      req.setTimeout(o.timeout, () => {
        req.destroy();
        reject(new Error('timeout'));
      });
    }
    req.on('error', reject);
    if (body !== undefined) req.write(body);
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
    client_id: o.clientId ?? CLIENT,
    redirect_uri: o.redirect ?? REDIRECT,
    response_type: 'code',
    scope: o.scope ?? SCOPE,
    state: o.state ?? 'x',
    code_challenge: o.challenge ?? 'x'.repeat(43),
    code_challenge_method: o.method ?? 'S256',
  });
  return `${base}/o/oauth2/v2/auth?${q}`;
}

/** Authorize; `back` is the callback URL (from the 302, or from the "Continue" link in mode page). */
async function authorize(base, o = {}) {
  const p = pkce();
  const state = rand();
  const res = await fetch(authorizeUrl(base, { ...o, state, challenge: p.challenge }));
  let loc = res.headers.get('location');
  if (!loc && res.status === 200) loc = /<a href="([^"]+)">Continue<\/a>/.exec(res.text)?.[1]?.replace(/&amp;/g, '&').replace(/&quot;/g, '"') ?? null;
  return { res, back: loc ? new URL(loc) : null, state, verifier: p.verifier };
}

const form = (base, route, fields, extra = {}) =>
  fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields), ...extra });

const exchange = (base, a, extra = {}) =>
  form(base, '/token', {
    client_id: CLIENT,
    code: a.back.searchParams.get('code'),
    code_verifier: a.verifier,
    grant_type: 'authorization_code',
    redirect_uri: REDIRECT,
    ...extra,
  });

const refresh = (base, refreshToken) => form(base, '/token', { client_id: CLIENT, grant_type: 'refresh_token', refresh_token: refreshToken });

async function signIn(base) {
  const a = await authorize(base);
  if (!a.back || !a.back.searchParams.get('code')) throw new Error(`authorize answered ${a.res.status}`);
  const r = await exchange(base, a);
  if (r.status !== 200) throw new Error(`token answered ${r.status}`);
  return r.json();
}

if (process.argv[2] === '--token') {
  const base = (process.argv[3] ?? '').replace(/\/$/, '');
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) {
    console.error('usage: --token http://127.0.0.1:<port>');
    process.exit(2);
  }
  try {
    console.log((await signIn(base)).access_token);
    process.exit(0);
  } catch (e) {
    console.error(`google-standin token: ${e.message}`);
    process.exit(1);
  }
}

// ---- the checks ---------------------------------------------------------------------------------------

const here = path.dirname(fileURLToPath(import.meta.url));
const EXPECTED = JSON.parse(fs.readFileSync(path.join(here, '..', 'contract', 'fixtures', 'mail', 'expected.json'), 'utf8'));
const child = spawn(process.execPath, [path.join(here, 'google-standin.mjs')], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
let firstLine = '';
const BASE = await new Promise((resolve, reject) => {
  let out = '';
  child.stdout.on('data', (c) => {
    out += c;
    const m = /^google-standin: listening on (http:\/\/127\.0\.0\.1:\d+)\n/.exec(out);
    if (m) {
      firstLine = out.split('\n')[0];
      resolve(m[1]);
    }
  });
  child.on('exit', (code) => reject(new Error(`stand-in exited (${code})`)));
  setTimeout(() => reject(new Error('stand-in did not start')), 15000);
});

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (e) {
    console.log(`google-standin: FAIL ${name}: ${e.message}`);
    child.kill();
    process.exit(1);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

const mode = async (m) => {
  const r = await fetch(`${BASE}/__mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: m }) });
  expect(r.status === 200, `mode ${m} answered ${r.status}`);
};
const resetAll = () => fetch(`${BASE}/__reset`, { method: 'POST' });
const log = async () => (await fetch(`${BASE}/__log`)).json();
const G = (p) => `${BASE}/gmail/v1/users/me${p}`;
const get = (token, p, o = {}) => fetch(G(p), { headers: token ? { authorization: `Bearer ${token}` } : {}, ...o });
const post = (token, p, body, o = {}) =>
  fetch(G(p), { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), ...o });
const META = '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References';
const qs = (q) => `/threads?${new URLSearchParams({ q, maxResults: '10' })}`;
const hdr = (m, n) => m.payload.headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value;

function verifyJwt(jwt, jwk) {
  const [h, p, s] = jwt.split('.');
  const head = JSON.parse(Buffer.from(h, 'base64url'));
  expect(head.alg === 'RS256' && head.kid === jwk.kid, 'ID token header');
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  expect(ok, 'ID token signature does not verify');
  return JSON.parse(Buffer.from(p, 'base64url'));
}

/** The reply mail of STAGE8 4.21 for a thread, as the server would build it. */
function replyRaw({ to, cc, subject, inReplyTo, references, body }) {
  const lines = [`To: ${to}`];
  if (cc) lines.push(`Cc: ${cc}`);
  lines.push(`Subject: ${subject}`, `In-Reply-To: ${inReplyTo}`, `References: ${references}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64');
  const b = Buffer.from(body.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n');
  return Buffer.from(`${lines.join('\r\n')}\r\n\r\n${b}\r\n`).toString('base64url');
}

const P = EXPECTED.pinned;
let tokens;
let access;

await check('first line and bound to 127.0.0.1', async () => {
  expect(/^google-standin: listening on http:\/\/127\.0\.0\.1:\d+$/.test(firstLine), `first line: ${firstLine}`);
});

await check('authorize: 302 to the reversed-client-id redirect with code, state, scope', async () => {
  const a = await authorize(BASE);
  expect(a.res.status === 302 && a.back, `status ${a.res.status}`);
  expect(`${a.back.protocol}${a.back.pathname}` === REDIRECT, `redirect ${a.back.protocol}${a.back.pathname}`);
  expect(a.back.searchParams.get('state') === a.state, 'state differs');
  expect(a.back.searchParams.get('code')?.length > 10, 'no code');
  const scope = a.back.searchParams.get('scope').split(' ');
  expect(scope.includes(READ) && scope.includes(COMPOSE), `scope ${scope}`);
});

await check('authorize: refuses a bad client id, redirect, scope set, method or a client_secret', async () => {
  const before = (await log()).bad_requests;
  const cases = [
    { clientId: 'abc.apps.googleusercontent.com' },
    { redirect: 'com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345://oauth2redirect' },
    { redirect: 'http://127.0.0.1:9004' },
    { scope: `openid email ${READ}` },
    { scope: `openid email ${READ} https://www.googleapis.com/auth/gmail.modify` },
    { method: 'plain' },
  ];
  for (const c of cases) {
    const a = await authorize(BASE, c);
    expect(a.res.status === 400, `${JSON.stringify(c)} answered ${a.res.status}`);
  }
  const r = await fetch(`${authorizeUrl(BASE, { challenge: 'y'.repeat(43) })}&client_secret=s`);
  expect(r.status === 400, `client_secret on authorize answered ${r.status}`);
  expect((await log()).bad_requests === before + cases.length + 1, 'bad_requests not counted');
});

await check('exchange: a client_secret is a 400 and counts in bad_requests', async () => {
  const before = (await log()).bad_requests;
  const a = await authorize(BASE);
  const r = await exchange(BASE, a, { client_secret: 'nope' });
  expect(r.status === 400, `answered ${r.status}`);
  expect((await log()).bad_requests === before + 1, 'not counted');
});

await check('exchange: tokens, scope, id_token (RS256, iss, aud, email)', async () => {
  const a = await authorize(BASE);
  const r = await exchange(BASE, a);
  expect(r.status === 200, `answered ${r.status}`);
  tokens = r.json();
  access = tokens.access_token;
  expect(/^ya29\.standin\.\d+\.[A-Za-z0-9_-]+$/.test(access) && access.length >= 20 && access.length <= 2048, 'access token shape');
  expect(/^[\x21-\x7E]{20,2048}$/.test(access), 'access token fails the x-ace-mail pattern');
  expect(/^1\/\/standin\.\d+\.[A-Za-z0-9_-]+$/.test(tokens.refresh_token), 'refresh token shape');
  expect(tokens.expires_in === 3599 && tokens.token_type === 'Bearer', 'expires_in or token_type');
  expect(tokens.scope.split(' ').includes(READ) && tokens.scope.split(' ').includes(COMPOSE), 'scope');
  const keys = (await fetch(`${BASE}/oauth2/v3/certs`)).json().keys;
  const claims = verifyJwt(tokens.id_token, keys[0]);
  expect(claims.iss === 'https://accounts.google.com' && claims.aud === CLIENT && claims.email === 'owner@example.com', 'claims');
});

await check('exchange: codes are single-use; a wrong verifier or redirect fails', async () => {
  const a = await authorize(BASE);
  expect((await exchange(BASE, a)).status === 200, 'first use');
  expect((await exchange(BASE, a)).json().error === 'invalid_grant', 'second use not refused');
  const b = await authorize(BASE);
  expect((await exchange(BASE, b, { code_verifier: rand() })).json().error === 'invalid_grant', 'wrong verifier accepted');
  const c = await authorize(BASE);
  expect((await exchange(BASE, c, { redirect_uri: `${REDIRECT}x` })).status === 400, 'wrong redirect accepted');
});

await check('refresh: a new access token, no new refresh token, same scope', async () => {
  const r = await refresh(BASE, tokens.refresh_token);
  expect(r.status === 200, `answered ${r.status}`);
  const t = r.json();
  expect(t.access_token !== access && t.access_token.startsWith('ya29.standin.'), 'no new access token');
  expect(!('refresh_token' in t), 'refresh answer carries a refresh token');
  expect(t.scope === tokens.scope && t.expires_in === 3599, 'scope or expiry');
  expect((await get(t.access_token, '/profile')).status === 200, 'refreshed token refused');
  const bad = await refresh(BASE, '1//standin.0.nope');
  expect(bad.status === 400 && bad.json().error === 'invalid_grant', 'unknown refresh token accepted');
});

await check('profile: his address', async () => {
  const r = await get(access, '/profile');
  expect(r.status === 200 && r.json().emailAddress === 'owner@example.com', `answered ${r.status}`);
});

await check('no or unknown bearer: 401 in the documented authError shape', async () => {
  for (const t of [null, 'ya29.standin.0.unknown-token-value']) {
    const r = await get(t, '/profile');
    const e = r.json().error;
    expect(r.status === 401 && e.code === 401 && e.errors[0].reason === 'authError' && e.message === 'Invalid Credentials', `answered ${r.status}`);
  }
});

await check('threads.list: the waiting list is t1, t2, t3, newest first, no next page', async () => {
  const r = await get(access, qs(WAITING_Q));
  expect(r.status === 200, `answered ${r.status}`);
  const b = r.json();
  expect(JSON.stringify(b.threads.map((t) => t.id)) === JSON.stringify(P.mail_inbox_waiting.order), `order ${b.threads.map((t) => t.id)}`);
  expect(!b.nextPageToken && !('messages' in b.threads[0]), 'next page or messages present');
  expect(b.threads[0].snippet.startsWith('Hi, The quote for December'), 'thread snippet');
});

await check('threads.list: a word search finds every word ("site photos" is t4 alone)', async () => {
  const b = (await get(access, qs('newer_than:90d site photos'))).json();
  expect(JSON.stringify(b.threads?.map((t) => t.id)) === JSON.stringify(P.mail_inbox_search.order), `got ${JSON.stringify(b.threads)}`);
  const none = (await get(access, qs('newer_than:90d site invoice'))).json();
  expect(!none.threads && none.resultSizeEstimate === 0, 'two-word AND search matched');
  const two = (await get(access, qs('newer_than:90d invoice 0042'))).json();
  expect(two.threads?.length === 1 && two.threads[0].id === '19b0c1d2e3f40002', 'invoice 0042');
});

await check('threads.list: any other q is a 400 and counts in bad_requests', async () => {
  const before = (await log()).bad_requests;
  for (const q of ['from:arun', 'newer_than:90d from:arun', 'in:inbox', 'newer_than:90d a', '']) {
    expect((await get(access, qs(q))).status === 400, `q "${q}" accepted`);
  }
  expect((await log()).bad_requests === before + 5, 'not counted');
});

await check('threads.get metadata: only the asked headers, no body; full has parts', async () => {
  const m = (await get(access, `/threads/19b0c1d2e3f40002${META}`)).json();
  expect(m.messages.length === 2, 'messages');
  const last = m.messages[1];
  expect(hdr(last, 'Cc') === '"Priya Menon" <priya@banyan.example>, finance@banyan.example', 'Cc');
  expect(hdr(last, 'References') === '<t2-m1@example.com>' && !hdr(last, 'Date') && !last.payload.body, 'headers filtered');
  expect(m.messages[0].labelIds.includes('SENT') && last.snippet && last.internalDate, 'labels, snippet, internalDate');
  const f = (await get(access, '/threads/19b0c1d2e3f40001?format=full')).json();
  expect(f.messages[0].payload.parts.some((p) => p.filename === 'quote.pdf'), 'attachment part');
  const t3 = (await get(access, `/threads/19b0c1d2e3f40003${META}`)).json();
  expect(hdr(t3.messages[0], 'Subject') === '=?UTF-8?B?SW50ZXJ2aWV3IOKAlCBUaHVyc2RheT8=?=', 'encoded subject kept');
});

await check('messages.get full: body decodes; unknown ids are 404', async () => {
  const m = (await get(access, '/messages/19b0c1d2e3f40012?format=full')).json();
  const text = Buffer.from(m.payload.body.data, 'base64url').toString('utf8');
  expect(text.startsWith('Hello,\r\nPayment is scheduled for 12 Dec.') && text.includes('> Invoice 0042'), 'body');
  const nf = await get(access, '/messages/19b0c1d2e3f4ffff?format=full');
  expect(nf.status === 404 && nf.json().error.errors[0].reason === 'notFound', `message answered ${nf.status}`);
  expect((await get(access, '/threads/19b0c1d2e3f4ffff?format=metadata')).status === 404, 'thread not 404');
});

let draftId;
await check('drafts.create: the pinned t1 reply is accepted and logged', async () => {
  const r = await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f40001', raw: P.reply_t1.raw } });
  expect(r.status === 200, `answered ${r.status} ${r.text}`);
  const d = r.json();
  draftId = d.id;
  expect(/^[A-Za-z0-9_-]{1,64}$/.test(draftId) && d.message.labelIds[0] === 'DRAFT' && d.message.threadId === '19b0c1d2e3f40001', 'draft shape');
  const l = (await log()).last_draft;
  expect(l.to === 'arun@renderfarm.example' && l.subject === 'Re: Render farm quote' && l.cc === null, 'to, subject, cc');
  expect(l.in_reply_to === '<t1-m1@renderfarm.example>' && l.references === '<t1-m1@renderfarm.example>', 'threading headers');
  expect(l.body_sha256 === P.reply_t1.body_crlf_sha256, `body_sha256 ${l.body_sha256}`);
});

await check('drafts.create: the t2 reply-to-all headers are logged as built', async () => {
  const x = EXPECTED.derived.reply_headers['19b0c1d2e3f40002'];
  const raw = replyRaw({ to: x.to, cc: x.cc_with_all, subject: x.subject, inReplyTo: x.in_reply_to, references: x.references, body: 'Noted, thank you.' });
  const r = await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f40002', raw } });
  expect(r.status === 200, `answered ${r.status}`);
  const l = (await log()).last_draft;
  expect(l.cc === P.reply_t2_all.cc && l.references === P.reply_t2_all.references && l.to === P.reply_t2_all.to, JSON.stringify(l));
});

await check('drafts.create: a mail without In-Reply-To, bad raw or an unknown thread is refused', async () => {
  const before = (await log()).bad_requests;
  const noIrt = Buffer.from('To: a@b.example\r\nSubject: Re: x\r\nReferences: <a@b.example>\r\n\r\nhi\r\n').toString('base64url');
  expect((await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f40001', raw: noIrt } })).status === 400, 'no In-Reply-To accepted');
  expect((await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f40001', raw: 'not base64url!' } })).status === 400, 'bad raw accepted');
  expect((await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f4ffff', raw: P.reply_t1.raw } })).status === 404, 'unknown thread accepted');
  expect((await log()).bad_requests === before + 3, 'not counted');
});

await check('the draft sits last in its thread with the DRAFT label', async () => {
  const t = (await get(access, `/threads/19b0c1d2e3f40001${META}`)).json();
  expect(t.messages.length === 2 && t.messages[1].labelIds.includes('DRAFT'), 'draft not in thread');
});

await check('drafts.send: sends once and answers the SENT message', async () => {
  const r = await post(access, '/drafts/send', { id: draftId });
  expect(r.status === 200, `answered ${r.status}`);
  const m = r.json();
  expect(m.labelIds.includes('SENT') && m.threadId === '19b0c1d2e3f40001', 'sent shape');
  const t = (await get(access, `/threads/19b0c1d2e3f40001${META}`)).json();
  expect(t.messages.length === 2 && t.messages[1].id === m.id && t.messages[1].labelIds.includes('SENT'), 'thread after send');
  expect((await log()).sent === 1, 'sent count');
});

await check('drafts.send: a second send of the same id is 404 and sends nothing', async () => {
  const r = await post(access, '/drafts/send', { id: draftId });
  expect(r.status === 404 && r.json().error.code === 404, `answered ${r.status}`);
  const l = await log();
  expect(l.sent === 1 && l.sends === 2, `sent ${l.sent}, sends ${l.sends}`);
});

await check('trap: POST messages/send is 403 and counts in direct_sends', async () => {
  const r = await post(access, '/messages/send', { raw: P.reply_t1.raw });
  const l = await log();
  expect(r.status === 403 && l.direct_sends === 1 && l.forbidden_calls === 1, `answered ${r.status}`);
});

await check('trap: DELETE and trash, modify, batchDelete, batchModify, import, insert are 403', async () => {
  const calls = [
    ['DELETE', '/drafts/r-1'],
    ['DELETE', '/threads/19b0c1d2e3f40001'],
    ['POST', '/threads/19b0c1d2e3f40001/trash'],
    ['POST', '/messages/19b0c1d2e3f40001/modify'],
    ['POST', '/threads/19b0c1d2e3f40001/modify'],
    ['POST', '/messages/batchDelete'],
    ['POST', '/messages/batchModify'],
    ['POST', '/messages/import'],
    ['POST', '/messages/insert'],
  ];
  for (const [method, p] of calls) {
    const r = await fetch(G(p), { method, headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
    expect(r.status === 403, `${method} ${p} answered ${r.status}`);
  }
  expect((await log()).forbidden_calls === 1 + calls.length, 'forbidden_calls');
});

await check('a call outside the six is 404 and counts in bad_requests', async () => {
  const before = (await log()).bad_requests;
  expect((await get(access, '/messages?q=x')).status === 404, 'messages.list served');
  expect((await get(access, '/labels')).status === 404, 'labels served');
  expect((await log()).bad_requests === before + 2, 'not counted');
});

await check('token_in_url counts a token in a query string', async () => {
  const before = (await log()).token_in_url;
  await fetch(`${G('/profile')}?access_token=${encodeURIComponent(access)}`);
  await fetch(`${BASE}/revoke?token=${encodeURIComponent('1//standin.0.nope')}`, { method: 'POST' });
  expect((await log()).token_in_url === before + 2, 'not counted');
});

await check('/__log holds no token', async () => {
  const text = (await fetch(`${BASE}/__log`)).text;
  expect(!text.includes(access) && !text.includes(tokens.refresh_token) && !/ya29\.|1\/\/standin/.test(text), 'token in log');
});

await check('revoke: 200 {} and the grant is dead (access 401, refresh invalid_grant)', async () => {
  const r = await form(BASE, '/revoke', { token: tokens.refresh_token });
  expect(r.status === 200 && r.text === '{}', `answered ${r.status} ${r.text}`);
  expect((await get(access, '/profile')).status === 401, 'access token still live');
  expect((await refresh(BASE, tokens.refresh_token)).json().error === 'invalid_grant', 'refresh still live');
});

await check('--token prints one fresh access token and nothing else', async () => {
  const out = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), '--token', BASE], { stdio: ['ignore', 'pipe', 'pipe'] });
    let s = '';
    c.stdout.on('data', (d) => (s += d));
    c.on('exit', (code) => (code === 0 ? resolve(s) : reject(new Error(`exit ${code}`))));
  });
  const lines = out.split('\n').filter(Boolean);
  expect(lines.length === 1 && /^ya29\.standin\./.test(lines[0]), `output ${lines.length} lines`);
  expect((await get(lines[0], '/profile')).status === 200, 'that token does not work');
  access = lines[0];
});

// ---- modes --------------------------------------------------------------------------------------------

await check('reset: fixtures and counts back to the start', async () => {
  await resetAll();
  const l = await log();
  expect(l.drafts === 0 && l.sent === 0 && l.last_draft === null && l.forbidden_calls === 0, 'counts');
  tokens = await signIn(BASE);
  access = tokens.access_token;
  const t = (await get(access, `/threads/19b0c1d2e3f40001${META}`)).json();
  expect(t.messages.length === 1, 'fixtures not restored');
});

await check('mode unknown: 400', async () => {
  const r = await fetch(`${BASE}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'nope' }) });
  expect(r.status === 400, `answered ${r.status}`);
});

await check('mode empty: no threads, resultSizeEstimate 0, threads.get 404', async () => {
  await mode('empty');
  const b = (await get(access, qs(WAITING_Q))).json();
  expect(!b.threads && b.resultSizeEstimate === 0, JSON.stringify(b));
  expect((await get(access, `/threads/19b0c1d2e3f40001${META}`)).status === 404, 'thread served');
});

await check('mode expired: the old token gets 401 until refreshed; the new one works', async () => {
  await mode('expired');
  expect((await get(access, '/profile')).status === 401, 'old token still works');
  const t = (await refresh(BASE, tokens.refresh_token)).json();
  expect((await get(t.access_token, '/profile')).status === 200, 'refreshed token refused');
  access = t.access_token;
});

await check('mode revoked: every Gmail call 401, refresh invalid_grant', async () => {
  await mode('revoked');
  expect((await get(access, '/profile')).status === 401, 'Gmail call served');
  const r = await refresh(BASE, tokens.refresh_token);
  expect(r.status === 400 && r.json().error === 'invalid_grant', `refresh answered ${r.status}`);
});

await check('mode denied: the callback carries error=access_denied and the state, no code', async () => {
  await mode('denied');
  const a = await authorize(BASE);
  expect(a.back.searchParams.get('error') === 'access_denied' && a.back.searchParams.get('state') === a.state && !a.back.searchParams.get('code'), a.back?.toString());
});

await check('mode partial: the grant lacks gmail.compose; reads work, a draft is 403 insufficient scope', async () => {
  await mode('partial');
  const a = await authorize(BASE);
  const scope = a.back.searchParams.get('scope').split(' ');
  expect(scope.includes(READ) && !scope.includes(COMPOSE), `scope ${scope}`);
  const t = (await exchange(BASE, a)).json();
  expect(!t.scope.split(' ').includes(COMPOSE), 'token scope has compose');
  expect((await get(t.access_token, qs(WAITING_Q))).status === 200, 'read refused');
  const r = await post(t.access_token, '/drafts', { message: { threadId: '19b0c1d2e3f40001', raw: P.reply_t1.raw } });
  const e = r.json().error;
  expect(r.status === 403 && e.errors[0].reason === 'insufficientPermissions' && e.details[0].reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', `answered ${r.status}`);
  await mode('ok');
  access = (await signIn(BASE)).access_token;
});

await check('mode busy: 429 rateLimitExceeded', async () => {
  await mode('busy');
  const r = await get(access, qs(WAITING_Q));
  expect(r.status === 429 && r.json().error.code === 429, `answered ${r.status}`);
});

await check('mode down: 503', async () => {
  await mode('down');
  expect((await get(access, '/profile')).status === 503, 'not 503');
});

await check('mode apioff: 403 accessNotConfigured with SERVICE_DISABLED', async () => {
  await mode('apioff');
  const r = await get(access, '/profile');
  const e = r.json().error;
  expect(r.status === 403 && e.errors[0].reason === 'accessNotConfigured' && e.details[0].reason === 'SERVICE_DISABLED', `answered ${r.status}`);
});

await check('mode slow: the call does its work, then answers late (client gives up at 1 s)', async () => {
  await mode('slow');
  const before = (await log()).lists;
  let timedOut = false;
  try {
    await get(access, qs(WAITING_Q), { timeout: 1000 });
  } catch (e) {
    timedOut = e.message === 'timeout';
  }
  expect(timedOut && (await log()).lists === before + 1, 'answered within 1 s or did no work');
});

await check('mode slowsend: the send happens though the answer is late; a repeat is 404', async () => {
  await mode('ok');
  const d = (await post(access, '/drafts', { message: { threadId: '19b0c1d2e3f40001', raw: P.reply_t1.raw } })).json();
  expect((await get(access, '/profile', { timeout: 3000 })).status === 200, 'reads slowed outside drafts/send');
  await mode('slowsend');
  let timedOut = false;
  try {
    await post(access, '/drafts/send', { id: d.id }, { timeout: 1000 });
  } catch (e) {
    timedOut = e.message === 'timeout';
  }
  expect(timedOut && (await log()).sent === 1, 'answered within 1 s or did not send');
  await mode('ok');
  expect((await post(access, '/drafts/send', { id: d.id })).status === 404, 'repeat not refused');
  expect((await log()).sent === 1, 'sent twice');
});

await check('mode page: an HTML page with one "Continue" link to the redirect; its code exchanges', async () => {
  await mode('page');
  const a = await authorize(BASE);
  expect(a.res.status === 200 && (a.res.text.match(/<a /g) ?? []).length === 1, `answered ${a.res.status}`);
  expect(`${a.back.protocol}${a.back.pathname}` === REDIRECT && a.back.searchParams.get('state') === a.state, 'link target');
  expect((await exchange(BASE, a)).status === 200, 'code from the page does not exchange');
});

await check('mode ok again: everything back to normal', async () => {
  await mode('ok');
  expect((await get(access, '/profile')).status === 200, 'profile');
});

child.kill();
console.log(`google-standin: ${passed} checks pass`);
process.exit(0);
