#!/usr/bin/env node
// Google stand-in for Gmail (T58). Node 22, no dependencies, bound to 127.0.0.1.
//
//   PORT=4392 node scripts/google-standin.mjs      (PORT=0 picks a free port; the first line says which)
//
// It plays Google's two sign-in hosts (accounts.google.com: /o/oauth2/v2/auth; oauth2.googleapis.com:
// /token, /revoke) and the six Gmail calls of STAGE8 4.19 under /gmail/v1/users/me/, with the shapes
// written down in docs/GMAIL.md. Mail comes from contract/fixtures/mail. Every token it makes is made up
// and opens nothing real. It never calls out and never prints a token.
// The mail clock is fixed at STANDIN_NOW (default 2026-12-08T04:30:00Z) so newer_than: answers the same
// on any day; token lifetimes use the real clock.
// Control: POST /__mode {"mode"}, POST /__reset, GET /__log (counts and the last draft's headers; no token).

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODES = ['ok', 'empty', 'expired', 'revoked', 'denied', 'partial', 'busy', 'down', 'slow', 'slowsend', 'apioff', 'page'];
const G = 'https://www.googleapis.com/auth/';
const READ = `${G}gmail.readonly`;
const COMPOSE = `${G}gmail.compose`;
const ASKED = ['openid', 'email', READ, COMPOSE];
// What the token answer lists for "email". Google's pages do not show it; the stand-in uses the long
// form on purpose, so the phone treats `scope` as a set and checks only the two Gmail scopes.
const EMAIL_GRANTED = `${G}userinfo.email`;
const CLIENT_ID = /^([0-9]+-[a-z0-9]+)\.apps\.googleusercontent\.com$/;
const OWNER = 'owner@example.com';
const OWNER_FROM = '"Dev Owner" <owner@example.com>';
const ACCESS_TTL = 3599;
const SLOW_MS = 6000;
const WAITING_Q = 'in:inbox is:unread newer_than:14d -category:promotions -category:social -category:forums -category:updates';
const SEARCH_Q = /^newer_than:90d((?: [\p{L}\p{N}]{2,30}){1,6})$/u;
const TRAP_WORDS = ['trash', 'modify', 'batchDelete', 'batchModify', 'import', 'insert'];
const CATEGORIES_OUT = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS', 'CATEGORY_UPDATES'];
const NOW_MS = Date.parse(process.env.STANDIN_NOW ?? '2026-12-08T04:30:00Z');

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, '..', 'contract', 'fixtures', 'mail');
const THREADS = fs.readFileSync(path.join(FIXTURES, 'threads.json'), 'utf8');
const PROFILE = fs.readFileSync(path.join(FIXTURES, 'profile.json'), 'utf8');

// ---- keys ---------------------------------------------------------------------------------------------

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = `standin-${crypto.randomBytes(4).toString('hex')}`;
const JWK = { ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' };

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const rand = (n = 12) => crypto.randomBytes(n).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function jwt(payload) {
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: KID, typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), privateKey);
  return `${head}.${body}.${b64u(sig)}`;
}

// ---- state --------------------------------------------------------------------------------------------

let serial = 0; // never reset, so a token from before /__reset is never issued again
let S;
function reset() {
  S = {
    mode: 'ok',
    modeSince: 0, // access tokens issued at or before this serial answer 401 in mode "expired"
    codes: new Map(), // code -> pending grant
    access: new Map(), // access token -> {client_id, scope, exp, family, serial}
    refresh: new Map(), // refresh token -> {client_id, scope, family, live}
    secrets: new Set(), // every token ever issued (for token_in_url)
    threads: JSON.parse(THREADS),
    profile: JSON.parse(PROFILE),
    drafts: new Map(), // draft id -> {threadId, messageId}
    nextId: 1,
    log: {
      authorize: 0,
      token: 0,
      refresh: 0,
      revoke: 0,
      lists: 0,
      gets: 0,
      drafts: 0,
      sends: 0,
      sent: 0,
      direct_sends: 0,
      forbidden_calls: 0,
      bad_requests: 0,
      token_in_url: 0,
      last_draft: null,
    },
  };
}
reset();

// ---- http helpers -------------------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
  if (res.destroyed) return;
  if (body === undefined || body === null) {
    res.writeHead(status, { 'content-length': '0', ...headers });
    return res.end();
  }
  const html = typeof body === 'string';
  const text = html ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': html ? 'text/html; charset=utf-8' : 'application/json; charset=UTF-8', 'cache-control': 'no-store', ...headers });
  res.end(text);
}
const bad = (res, status, body) => {
  S.log.bad_requests += 1;
  send(res, status, body);
};

/** The request body, read once (route reads it first, so an answer never leaves a body unread). */
function readBody(req) {
  req.bodyText ??= new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 5_000_000) reject(new Error('too large'));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  return req.bodyText;
}

/** Google's error body. 401 and the 403 usage limits follow the samples on the Gmail errors page; the
 * rest (status, details) are the stand-in's own, see docs/GMAIL.md "Gmail calls". */
function gError(code, reason, message, extra = {}) {
  const { domain = 'global', status, details } = extra;
  const e = { error: { code, message, errors: [{ message, domain, reason }] } };
  if (status) e.error.status = status;
  if (details) e.error.details = details;
  return e;
}
const E = {
  auth: () => {
    const e = gError(401, 'authError', 'Invalid Credentials');
    Object.assign(e.error.errors[0], { locationType: 'header', location: 'Authorization' });
    return e;
  },
  scope: (method) =>
    gError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.', {
      status: 'PERMISSION_DENIED',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', domain: 'googleapis.com', metadata: { service: 'gmail.googleapis.com', method } }],
    }),
  apioff: () =>
    gError(403, 'accessNotConfigured', 'Gmail API has not been used in project 000000000000 before or it is disabled. Enable it, then retry.', {
      domain: 'usageLimits',
      status: 'PERMISSION_DENIED',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', domain: 'googleapis.com', metadata: { service: 'gmail.googleapis.com', consumer: 'projects/000000000000' } }],
    }),
  busy: () => gError(429, 'rateLimitExceeded', 'Too many requests: User-rate limit exceeded', { domain: 'usageLimits', status: 'RESOURCE_EXHAUSTED' }),
  down: () => gError(503, 'backendError', 'The service is currently unavailable.', { status: 'UNAVAILABLE' }),
  notFound: () => gError(404, 'notFound', 'Requested entity was not found.', { status: 'NOT_FOUND' }),
  bad: (message) => gError(400, 'badRequest', message, { status: 'INVALID_ARGUMENT' }),
  forbidden: () => gError(403, 'forbidden', 'The stand-in refuses this call: ACE never makes it.', { status: 'PERMISSION_DENIED' }),
};

// ---- sign-in ------------------------------------------------------------------------------------------

const redirectFor = (clientId) => `com.googleusercontent.apps.${CLIENT_ID.exec(clientId)[1]}:/oauth2redirect`;

/** The authorize request of docs/GMAIL.md "Sign-in". Returns the failing parameter or null. */
function checkAuthorize(q) {
  const one = (k) => (q.getAll(k).length === 1 ? q.get(k) : null);
  const clientId = one('client_id') ?? '';
  if (!CLIENT_ID.test(clientId)) return 'client_id';
  if (one('redirect_uri') !== redirectFor(clientId)) return 'redirect_uri';
  if (one('response_type') !== 'code') return 'response_type';
  const scopes = (one('scope') ?? '').split(' ').filter(Boolean);
  if (scopes.length !== ASKED.length || ASKED.some((s) => !scopes.includes(s))) return 'scope';
  if (!one('state')) return 'state';
  if (one('code_challenge_method') !== 'S256') return 'code_challenge_method';
  if (!/^[A-Za-z0-9_-]{43}$/.test(one('code_challenge') ?? '')) return 'code_challenge';
  if (q.has('client_secret')) return 'client_secret';
  return null;
}

function grantedScope() {
  const s = [EMAIL_GRANTED, 'openid', READ];
  if (S.mode !== 'partial') s.push(COMPOSE);
  return s.sort().join(' ');
}

function authorize(req, res, url) {
  S.log.authorize += 1;
  const q = url.searchParams;
  const failed = checkAuthorize(q);
  if (failed) return bad(res, 400, { error: 'invalid_request', error_description: `Bad or missing parameter: ${failed}` });
  const back = new URL(q.get('redirect_uri'));
  if (S.mode === 'denied') {
    back.searchParams.set('error', 'access_denied');
    back.searchParams.set('state', q.get('state'));
    return send(res, 302, null, { location: back.toString() });
  }
  const scope = grantedScope();
  const code = `4/standin-${rand(18)}`;
  S.codes.set(code, { client_id: q.get('client_id'), redirect_uri: q.get('redirect_uri'), challenge: q.get('code_challenge'), scope, used: false });
  back.searchParams.set('state', q.get('state'));
  back.searchParams.set('code', code);
  back.searchParams.set('scope', scope);
  const to = back.toString();
  if (S.mode === 'page') {
    const href = to.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return send(res, 200, `<!doctype html><html><head><meta charset="utf-8"><title>Stand-in sign-in</title></head><body><p>Stand-in Google sign-in.</p><a href="${href}">Continue</a></body></html>`);
  }
  send(res, 302, null, { location: to });
}

function issue(clientId, scope, family, withRefresh) {
  serial += 1;
  const t = now();
  const accessToken = `ya29.standin.${serial}.${rand(18)}`;
  S.access.set(accessToken, { client_id: clientId, scope, exp: t + ACCESS_TTL, family, serial });
  S.secrets.add(accessToken);
  const out = { access_token: accessToken, expires_in: ACCESS_TTL, scope, token_type: 'Bearer' };
  if (withRefresh) {
    const refreshToken = `1//standin.${serial}.${rand(24)}`;
    S.refresh.set(refreshToken, { client_id: clientId, scope, family, live: true });
    S.secrets.add(refreshToken);
    out.refresh_token = refreshToken;
  }
  out.id_token = jwt({
    iss: 'https://accounts.google.com',
    azp: clientId,
    aud: clientId,
    sub: '100000000000000000001',
    email: OWNER,
    email_verified: true,
    at_hash: b64u(crypto.createHash('sha256').update(accessToken).digest().subarray(0, 16)),
    iat: t,
    exp: t + ACCESS_TTL,
  });
  return out;
}

async function token(req, res) {
  const f = new URLSearchParams(await readBody(req));
  if (!String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')) {
    return bad(res, 400, { error: 'invalid_request', error_description: 'Form-encoded body required.' });
  }
  if (f.has('client_secret')) return bad(res, 400, { error: 'invalid_request', error_description: 'An iOS client has no client secret.' });
  const clientId = f.get('client_id') ?? '';
  if (!CLIENT_ID.test(clientId)) return bad(res, 400, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
  const grant = f.get('grant_type');
  if (grant === 'authorization_code') {
    S.log.token += 1;
    const pending = S.codes.get(f.get('code') ?? '');
    if (!pending || pending.used || pending.client_id !== clientId) return bad(res, 400, { error: 'invalid_grant', error_description: 'Bad Request' });
    pending.used = true; // single use, even when the rest fails
    if (f.get('redirect_uri') !== pending.redirect_uri) return bad(res, 400, { error: 'redirect_uri_mismatch', error_description: 'Bad Request' });
    const verifier = f.get('code_verifier') ?? '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || b64u(crypto.createHash('sha256').update(verifier).digest()) !== pending.challenge) {
      return bad(res, 400, { error: 'invalid_grant', error_description: 'Bad Request' });
    }
    return send(res, 200, issue(clientId, pending.scope, rand(8), true));
  }
  if (grant === 'refresh_token') {
    S.log.refresh += 1;
    if (S.mode === 'revoked') return bad(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    const rt = S.refresh.get(f.get('refresh_token') ?? '');
    if (!rt || !rt.live || rt.client_id !== clientId) return bad(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    return send(res, 200, issue(clientId, rt.scope, rt.family, false));
  }
  return bad(res, 400, { error: 'unsupported_grant_type', error_description: 'Invalid grant_type.' });
}

async function revoke(req, res, url) {
  S.log.revoke += 1;
  const f = new URLSearchParams(await readBody(req));
  const t = f.get('token') ?? url.searchParams.get('token') ?? '';
  const fam = S.refresh.get(t)?.family ?? S.access.get(t)?.family;
  if (fam) {
    for (const r of S.refresh.values()) if (r.family === fam) r.live = false;
    for (const [k, a] of S.access) if (a.family === fam) S.access.delete(k);
  }
  send(res, 200, {});
}

// ---- mail ---------------------------------------------------------------------------------------------

const header = (m, name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
const visible = (t) => t.messages.filter((m) => !m.labelIds.includes('DRAFT'));
const lastOf = (t) => visible(t).at(-1) ?? t.messages.at(-1);
const words = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function partsText(p) {
  if (!p) return '';
  const own = p.body?.data && /^text\//.test(p.mimeType) ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '';
  return [own, ...(p.parts ?? []).map(partsText)].join(' ');
}

function threadMatches(t, q) {
  const v = visible(t);
  if (v.length === 0) return false;
  const age = NOW_MS - Number(lastOf(t).internalDate);
  if (q === WAITING_Q) {
    if (age > 14 * 86400_000) return false;
    if (!v.some((m) => m.labelIds.includes('INBOX') && m.labelIds.includes('UNREAD'))) return false;
    return !CATEGORIES_OUT.some((c) => lastOf(t).labelIds.includes(c));
  }
  if (age > 90 * 86400_000) return false;
  const want = words(SEARCH_Q.exec(q)[1]);
  const hay = new Set(v.flatMap((m) => words(`${header(m, 'Subject')} ${header(m, 'From')} ${partsText(m.payload)}`)));
  return want.every((w) => hay.has(w));
}

function listThreads(url) {
  const q = url.searchParams.get('q') ?? '';
  if (q !== WAITING_Q && !SEARCH_Q.test(q)) return { bad: true, status: 400, body: E.bad('The stand-in takes only the two q shapes of STAGE8 4.20.') };
  const max = Number.parseInt(url.searchParams.get('maxResults') ?? '100', 10);
  if (!(max >= 1 && max <= 500)) return { bad: true, status: 400, body: E.bad('Invalid maxResults.') };
  const found = S.mode === 'empty' ? [] : S.threads.filter((t) => threadMatches(t, q)).sort((a, b) => Number(lastOf(b).internalDate) - Number(lastOf(a).internalDate));
  const page = found.slice(0, max);
  const body = { resultSizeEstimate: page.length };
  if (page.length) body.threads = page.map((t) => ({ id: t.id, snippet: lastOf(t).snippet, historyId: t.historyId }));
  if (found.length > max) body.nextPageToken = `standin-page-${max}`;
  return { status: 200, body };
}

function formatMessage(m, format, only) {
  const out = { id: m.id, threadId: m.threadId, labelIds: m.labelIds };
  if (format === 'minimal') return { ...out, snippet: m.snippet, sizeEstimate: m.sizeEstimate, historyId: m.historyId, internalDate: m.internalDate };
  out.snippet = m.snippet;
  if (format === 'metadata') {
    const keep = only.map((h) => h.toLowerCase());
    const headers = keep.length ? m.payload.headers.filter((h) => keep.includes(h.name.toLowerCase())) : m.payload.headers;
    out.payload = { partId: '', mimeType: m.payload.mimeType, filename: '', headers };
  } else {
    out.payload = m.payload;
  }
  return { ...out, sizeEstimate: m.sizeEstimate, historyId: m.historyId, internalDate: m.internalDate };
}

function readFormat(url, allowed) {
  const format = (url.searchParams.get('format') ?? 'full').toLowerCase();
  return allowed.includes(format) ? format : null;
}

function getThread(url, id) {
  const format = readFormat(url, ['full', 'metadata', 'minimal']);
  if (!format) return { bad: true, status: 400, body: E.bad('Invalid format.') };
  const t = S.mode === 'empty' ? null : S.threads.find((x) => x.id === id);
  if (!t) return { status: 404, body: E.notFound() };
  const only = url.searchParams.getAll('metadataHeaders');
  return { status: 200, body: { id: t.id, historyId: t.historyId, messages: t.messages.map((m) => formatMessage(m, format, only)) } };
}

function getMessage(url, id) {
  const format = readFormat(url, ['full', 'metadata', 'minimal']);
  if (!format) return { bad: true, status: 400, body: E.bad('The stand-in serves format full, metadata or minimal.') };
  const m = S.mode === 'empty' ? null : S.threads.flatMap((t) => t.messages).find((x) => x.id === id);
  if (!m) return { status: 404, body: E.notFound() };
  return { status: 200, body: formatMessage(m, format, url.searchParams.getAll('metadataHeaders')) };
}

/** A whole mail (RFC 5322) from `raw`: {headers: Map(lower name -> value), body: Buffer} or null. */
function parseMail(raw) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) return null;
  const text = Buffer.from(raw, 'base64url').toString('latin1');
  const at = text.indexOf('\r\n\r\n');
  if (at < 0) return null;
  const headers = new Map();
  const lines = text.slice(0, at).split('\r\n');
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1])) line += lines[++i];
    const c = line.indexOf(':');
    if (c <= 0) return null;
    headers.set(line.slice(0, c).trim().toLowerCase(), line.slice(c + 1).trim());
  }
  let body = Buffer.from(text.slice(at + 4), 'latin1');
  if ((headers.get('content-transfer-encoding') ?? '').toLowerCase() === 'base64') body = Buffer.from(body.toString('latin1').replace(/\s+/g, ''), 'base64');
  return { headers, body };
}
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const MSGIDS = /^(<[^<>\s@]+@[^<>\s@]+>)( <[^<>\s@]+@[^<>\s@]+>)*$/;

const newId = () => `19b0c1d2e3f5${(S.nextId++).toString(16).padStart(4, '0')}`;

async function createDraft(req) {
  let b;
  try {
    b = JSON.parse(await readBody(req));
  } catch {
    return { bad: true, status: 400, body: E.bad('Invalid JSON payload received.') };
  }
  const threadId = b?.message?.threadId;
  const mail = parseMail(b?.message?.raw);
  if (!mail) return { bad: true, status: 400, body: E.bad('Invalid message: raw must be a base64url RFC 2822 mail.') };
  const h = mail.headers;
  for (const k of ['to', 'subject', 'in-reply-to', 'references']) {
    if (!h.get(k)) return { bad: true, status: 400, body: E.bad(`Invalid message: no ${k} header.`) };
  }
  if (!(h.get('to').match(ADDRESS)?.length > 0)) return { bad: true, status: 400, body: E.bad('Invalid To header.') };
  if (!MSGIDS.test(h.get('in-reply-to')) || !MSGIDS.test(h.get('references'))) return { bad: true, status: 400, body: E.bad('Invalid In-Reply-To or References.') };
  const t = typeof threadId === 'string' ? S.threads.find((x) => x.id === threadId) : null;
  if (!t) return { bad: true, status: 404, body: E.notFound() };
  const bodyText = mail.body.toString('utf8');
  const messageId = newId();
  const draftId = `r-${BigInt(`0x${messageId}`).toString(10)}`;
  const headers = [...h].map(([name, value]) => ({ name: name.replace(/(^|-)([a-z])/g, (x) => x.toUpperCase()), value }));
  const m = {
    id: messageId,
    threadId: t.id,
    labelIds: ['DRAFT'],
    snippet: bodyText.replace(/\s+/g, ' ').trim().slice(0, 200),
    sizeEstimate: b.message.raw.length,
    historyId: String(Number(t.historyId) + 1),
    internalDate: String(NOW_MS + S.nextId * 1000),
    payload: { partId: '', mimeType: 'text/plain', filename: '', headers, body: { size: mail.body.length, data: b64u(mail.body) } },
  };
  t.messages.push(m);
  t.historyId = m.historyId;
  S.drafts.set(draftId, { threadId: t.id, messageId });
  S.log.last_draft = {
    thread_id: t.id,
    to: h.get('to'),
    cc: h.get('cc') ?? null,
    subject: h.get('subject'),
    in_reply_to: h.get('in-reply-to'),
    references: h.get('references'),
    body_sha256: sha256(mail.body),
  };
  return { status: 200, body: { id: draftId, message: { id: messageId, threadId: t.id, labelIds: ['DRAFT'] } } };
}

async function sendDraft(req) {
  let b;
  try {
    b = JSON.parse(await readBody(req));
  } catch {
    return { bad: true, status: 400, body: E.bad('Invalid JSON payload received.') };
  }
  const id = b?.id;
  if (typeof id !== 'string' || !id) return { bad: true, status: 400, body: E.bad('Missing draft id.') };
  if (b.message !== undefined) return { bad: true, status: 400, body: E.bad('ACE sends a draft as it is: send {"id"} only.') };
  const d = S.drafts.get(id);
  if (!d) return { status: 404, body: E.notFound() }; // a draft that was sent is gone (docs/GMAIL.md "Replies")
  S.drafts.delete(id);
  const t = S.threads.find((x) => x.id === d.threadId);
  const at = t.messages.findIndex((m) => m.id === d.messageId);
  const [draft] = t.messages.splice(at, 1);
  const sentId = newId();
  const headers = [
    { name: 'From', value: OWNER_FROM },
    ...draft.payload.headers,
    { name: 'Message-ID', value: `<standin-${sentId}@mail.example.com>` },
  ];
  const m = { ...draft, id: sentId, labelIds: ['SENT'], historyId: String(Number(t.historyId) + 1), payload: { ...draft.payload, headers } };
  t.messages.push(m);
  t.historyId = m.historyId;
  S.log.sent += 1;
  return { status: 200, body: { id: sentId, threadId: t.id, labelIds: ['SENT'] } };
}

// Which scopes each call accepts (the "Authorization scopes" of each reference page, cut to the two ACE asks).
const NEED = {
  profile: { scopes: [READ, COMPOSE], method: 'gmail.users.getProfile' },
  list: { scopes: [READ], method: 'gmail.users.threads.list' },
  thread: { scopes: [READ], method: 'gmail.users.threads.get' },
  message: { scopes: [READ], method: 'gmail.users.messages.get' },
  draft: { scopes: [COMPOSE], method: 'gmail.users.drafts.create' },
  send: { scopes: [COMPOSE], method: 'gmail.users.drafts.send' },
};

/** Live access token of a request with the needed scope, or the error to answer. */
function bearer(req, need) {
  const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  const rec = m ? S.access.get(m[1]) : null;
  const dead = !rec || rec.exp < now() || S.mode === 'revoked' || (S.mode === 'expired' && rec.serial <= S.modeSince);
  if (dead) return { status: 401, body: E.auth() };
  if (S.mode === 'apioff') return { status: 403, body: E.apioff() };
  if (S.mode === 'busy') return { status: 429, body: E.busy() };
  const granted = rec.scope.split(' ');
  if (!need.scopes.some((s) => granted.includes(s))) return { status: 403, body: E.scope(need.method) };
  return null;
}

async function gmail(req, res, url) {
  const p = url.pathname;
  const isTrap =
    (req.method === 'POST' && /\/messages\/send$/.test(p)) || req.method === 'DELETE' || TRAP_WORDS.some((w) => p.includes(w));
  if (isTrap) {
    if (/\/messages\/send$/.test(p)) S.log.direct_sends += 1;
    S.log.forbidden_calls += 1;
    return send(res, 403, E.forbidden());
  }
  const m = /^\/gmail\/v1\/users\/([^/]+)(\/.*)$/.exec(p);
  if (!m || m[1] !== 'me') return bad(res, 400, E.bad('The stand-in serves users/me only.'));
  const rest = m[2];
  let need;
  let run;
  let slowHere = S.mode === 'slow';
  let r;
  if (req.method === 'GET' && rest === '/profile') {
    S.log.gets += 1;
    need = NEED.profile;
    run = () => ({ status: 200, body: S.profile });
  } else if (req.method === 'GET' && rest === '/threads') {
    S.log.lists += 1;
    need = NEED.list;
    run = () => listThreads(url);
  } else if (req.method === 'GET' && (r = /^\/threads\/([A-Za-z0-9]+)$/.exec(rest))) {
    S.log.gets += 1;
    need = NEED.thread;
    run = () => getThread(url, r[1]);
  } else if (req.method === 'GET' && (r = /^\/messages\/([A-Za-z0-9]+)$/.exec(rest))) {
    S.log.gets += 1;
    need = NEED.message;
    run = () => getMessage(url, r[1]);
  } else if (req.method === 'POST' && rest === '/drafts') {
    S.log.drafts += 1;
    need = NEED.draft;
    run = () => createDraft(req);
  } else if (req.method === 'POST' && rest === '/drafts/send') {
    S.log.sends += 1;
    need = NEED.send;
    run = () => sendDraft(req);
    slowHere ||= S.mode === 'slowsend';
  } else {
    return bad(res, 404, gError(404, 'notFound', 'Not one of the six Gmail calls ACE may make (STAGE8 4.19).', { status: 'NOT_FOUND' }));
  }
  if (S.mode === 'down') return send(res, 503, E.down());
  const refused = bearer(req, need);
  const out = refused ?? (await run());
  if (out.bad) S.log.bad_requests += 1;
  if (slowHere) return setTimeout(() => send(res, out.status, out.body), SLOW_MS);
  send(res, out.status, out.body);
}

// ---- router -------------------------------------------------------------------------------------------

function tokenInUrl(req) {
  const u = req.url ?? '';
  if (/[?&](access_token|refresh_token|token)=/.test(u)) return true;
  for (const s of S.secrets) if (u.includes(s)) return true;
  return false;
}

async function route(req, res) {
  await readBody(req);
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (tokenInUrl(req)) S.log.token_in_url += 1;
  if (url.pathname.startsWith('/gmail/') || url.pathname.startsWith('/upload/')) return gmail(req, res, url);
  switch (`${req.method} ${url.pathname}`) {
    case 'GET /o/oauth2/v2/auth':
      return authorize(req, res, url);
    case 'POST /token':
      return token(req, res);
    case 'POST /revoke':
      return revoke(req, res, url);
    case 'GET /oauth2/v3/certs':
      return send(res, 200, { keys: [JWK] });
    case 'POST /__mode': {
      let mode;
      try {
        mode = JSON.parse(await readBody(req)).mode;
      } catch {
        mode = null;
      }
      if (!MODES.includes(mode)) return send(res, 400, { error: 'unknown_mode', modes: MODES });
      S.mode = mode;
      S.modeSince = serial;
      return send(res, 200, { mode });
    }
    case 'POST /__reset':
      reset();
      return send(res, 200, { mode: S.mode });
    case 'GET /__log':
      return send(res, 200, S.log);
    default:
      return send(res, 404, { error: 'not_found' });
  }
}

const PORT = Number.parseInt(process.env.PORT ?? '4392', 10);
const server = http.createServer((req, res) => {
  res.on('error', () => {});
  route(req, res).catch(() => {
    if (!res.headersSent) send(res, 500, { error: 'server_error' });
    else res.destroy();
  });
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`google-standin: listening on http://127.0.0.1:${server.address().port}`);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
