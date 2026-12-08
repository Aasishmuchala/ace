import { execFile, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReply, decodeHeader } from '../../lib/mail';
import {
  createDraft,
  getMessage,
  getProfile,
  getThread,
  gmailBase,
  gmailOutcome,
  GMAIL_BASE,
  listThreads,
  MailError,
  METADATA_HEADERS,
  sendDraft,
} from '../../lib/mail/gmail';

// T63: the Gmail client (4.19). Talks only to scripts/google-standin.mjs and to small node:http servers on
// 127.0.0.1 started here. Nothing reaches Google: where the real base is chosen, `fetch` is a fake.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);

/* ---- the stand-in, on a free port ---- */
let standin: ChildProcess;
let SB = '';
async function startStandin(): Promise<void> {
  standin = spawn(process.execPath, [`${ROOT}scripts/google-standin.mjs`], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
  SB = await new Promise<string>((ok, bad) => {
    let buf = '';
    standin.stdout!.on('data', (d) => {
      buf += String(d);
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(buf);
      if (m) ok(m[1] as string);
    });
    standin.on('exit', () => bad(new Error('the stand-in stopped')));
  });
}
const freshToken = async (): Promise<string> => (await run(process.execPath, [`${ROOT}scripts/google-standin-check.mjs`, '--token', SB])).stdout.trim();
const control = async (path: string, body?: unknown) =>
  (await fetch(`${SB}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const mode = (m: string) => control('/__mode', { mode: m });
const log = () => control('/__log');

/* ---- a hand-made Gmail on 127.0.0.1 for answers the stand-in cannot give ---- */
interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}
type Answer = { status: number; body?: string | object; headers?: Record<string, string> };
async function fake(answer: (s: Seen) => Answer): Promise<{ base: string; seen: Seen[]; close: () => Promise<void> }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += String(d)));
    req.on('end', () => {
      const s = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body };
      seen.push(s);
      const a = answer(s);
      const text = a.body === undefined ? '' : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers ?? {}) });
      res.end(text);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, seen, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

const TOKEN_SHAPE = `ya29.test.${'q'.repeat(30)}`;
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof MailError ? e.mailCode : `other: ${(e as Error).name}`;
  }
};
const gErr = (status: number, reason: string, extra: object = {}) => ({ error: { code: status, message: 'x', errors: [{ domain: 'global', reason, message: 'x' }], ...extra } });

const env = { ...process.env };
beforeAll(async () => {
  await startStandin();
});
afterAll(() => {
  standin?.kill();
});
beforeEach(async () => {
  process.env.ACE_STORE = 'memory';
  process.env.ACE_GMAIL_BASE = SB;
  await control('/__reset', {});
});
afterEach(() => {
  process.env = { ...env };
  vi.restoreAllMocks();
});

describe('the base (4.18)', () => {
  it('a 127.0.0.1 address is honoured with the memory store', () => {
    process.env.ACE_GMAIL_BASE = 'http://127.0.0.1:4392';
    expect(gmailBase()).toBe('http://127.0.0.1:4392');
  });

  it('anything that is not exactly http://127.0.0.1:<port> is ignored', () => {
    for (const v of ['http://localhost:4392', 'https://127.0.0.1:4392', 'http://127.0.0.1:4392/', 'http://127.0.0.1', 'http://127.0.0.1:4392@evil.example', 'http://127.0.0.10:4392', ' http://127.0.0.1:4392', '']) {
      process.env.ACE_GMAIL_BASE = v;
      expect(gmailBase(), v).toBe(GMAIL_BASE);
    }
    delete process.env.ACE_GMAIL_BASE;
    expect(gmailBase()).toBe('https://gmail.googleapis.com');
  });

  it('with the Supabase store the base is always Gmail, and a call goes there (fetch is a fake here)', async () => {
    process.env.ACE_STORE = 'supabase';
    process.env.ACE_GMAIL_BASE = 'http://127.0.0.1:4392';
    expect(gmailBase()).toBe(GMAIL_BASE);
    const fetched = vi.fn(async () => Response.json({ emailAddress: 'owner@example.com' }));
    vi.stubGlobal('fetch', fetched);
    try {
      expect(await getProfile(TOKEN_SHAPE)).toEqual({ emailAddress: 'owner@example.com' });
    } finally {
      vi.unstubAllGlobals();
    }
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/profile');
    expect(init.redirect).toBe('manual');
    expect(init.cache).toBe('no-store');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN_SHAPE}`);
  });
});

describe('the six calls against the stand-in', () => {
  it('profile, list, thread, message, draft and send each answer, and a second send is mail_gone', async () => {
    const t = await freshToken();
    expect(await getProfile(t)).toEqual({ emailAddress: 'owner@example.com' });
    const list = await listThreads(t, 'in:inbox is:unread newer_than:14d -category:promotions -category:social -category:forums -category:updates');
    expect(list).toEqual({ ids: ['19b0c1d2e3f40001', '19b0c1d2e3f40002', '19b0c1d2e3f40003'], more: false });
    const thread = await getThread(t, '19b0c1d2e3f40002');
    expect(thread.messages.map((m) => m.id)).toEqual(['19b0c1d2e3f40002', '19b0c1d2e3f40012']);
    expect(thread.messages[1]!.labelIds).toContain('UNREAD');
    expect(thread.messages[1]!.payload?.data ?? null).toBeNull(); // metadata: no body
    const m = await getMessage(t, '19b0c1d2e3f40001');
    expect(m.payload?.parts.some((p) => p.filename === 'quote.pdf')).toBe(true);
    const raw = buildReply({ to: ['arun@renderfarm.example'], cc: [], subject: 'Re: Render farm quote', inReplyTo: '<t1-m1@renderfarm.example>', references: ['<t1-m1@renderfarm.example>'], body: 'Ok.' }).raw;
    const id = await createDraft(t, '19b0c1d2e3f40001', raw);
    expect(id).toMatch(/^r-\d+$/);
    await sendDraft(t, id);
    expect(await code(sendDraft(t, id))).toBe('mail_gone');
    expect(await log()).toMatchObject({ sent: 1, sends: 2, drafts: 1, direct_sends: 0, forbidden_calls: 0, token_in_url: 0, bad_requests: 0 });
  });

  it('call 3 asks for the nine headers of 4.19 with format=metadata', async () => {
    const f = await fake(() => ({ status: 200, body: { id: '19b0c1d2e3f40001', messages: [] } }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      await getThread(TOKEN_SHAPE, '19b0c1d2e3f40001');
      const u = new URL(f.seen[0]!.url, f.base);
      expect(u.pathname).toBe('/gmail/v1/users/me/threads/19b0c1d2e3f40001');
      expect(u.searchParams.get('format')).toBe('metadata');
      expect(u.searchParams.getAll('metadataHeaders')).toEqual(METADATA_HEADERS);
      expect(METADATA_HEADERS).toEqual(['From', 'To', 'Cc', 'Reply-To', 'Subject', 'Date', 'Message-ID', 'In-Reply-To', 'References']);
    } finally {
      await f.close();
    }
  });

  it('call 2 sends q and maxResults=10 and nothing else; call 4 asks format=full', async () => {
    const f = await fake((s) => ({ status: 200, body: s.url.includes('/messages/') ? { id: '19b0c1d2e3f40001' } : {} }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      await listThreads(TOKEN_SHAPE, 'newer_than:90d site photos');
      await getMessage(TOKEN_SHAPE, '19b0c1d2e3f40001');
      const u = new URL(f.seen[0]!.url, f.base);
      expect([...u.searchParams.keys()]).toEqual(['q', 'maxResults']);
      expect(u.searchParams.get('q')).toBe('newer_than:90d site photos');
      expect(u.searchParams.get('maxResults')).toBe('10');
      expect(f.seen[1]!.url).toBe('/gmail/v1/users/me/messages/19b0c1d2e3f40001?format=full');
    } finally {
      await f.close();
    }
  });

  it('draft and send post exactly the bodies of 4.19, with the token only in Authorization', async () => {
    const f = await fake((s) => ({ status: 200, body: s.url.endsWith('/drafts') ? { id: 'r-42' } : { id: 'x' } }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      expect(await createDraft(TOKEN_SHAPE, '19b0c1d2e3f40001', 'UkFX')).toBe('r-42');
      await sendDraft(TOKEN_SHAPE, 'r-42');
      expect(f.seen.map((s) => [s.method, s.url])).toEqual([
        ['POST', '/gmail/v1/users/me/drafts'],
        ['POST', '/gmail/v1/users/me/drafts/send'],
      ]);
      expect(JSON.parse(f.seen[0]!.body)).toEqual({ message: { threadId: '19b0c1d2e3f40001', raw: 'UkFX' } });
      expect(JSON.parse(f.seen[1]!.body)).toEqual({ id: 'r-42' });
      for (const s of f.seen) {
        expect(s.headers.authorization).toBe(`Bearer ${TOKEN_SHAPE}`);
        expect(s.url).not.toContain(TOKEN_SHAPE);
        expect(s.body).not.toContain(TOKEN_SHAPE);
        expect(Object.keys(s.headers).filter((k) => k.startsWith('x-'))).toEqual([]);
      }
    } finally {
      await f.close();
    }
  });

  it('an id that is not a Gmail id never goes into a path', async () => {
    const f = await fake(() => ({ status: 200, body: {} }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      expect(await code(getThread(TOKEN_SHAPE, '../drafts'))).toBe('not_found');
      expect(await code(getMessage(TOKEN_SHAPE, '19B0C1D2E3F40001'))).toBe('not_found');
      expect(await code(createDraft(TOKEN_SHAPE, 'abc/send', 'UkFX'))).toBe('not_found');
      expect(await code(sendDraft(TOKEN_SHAPE, 'r-1/../x'))).toBe('mail_gone');
      expect(f.seen).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it('a token that fails the pattern of 4.18 is never sent', async () => {
    const f = await fake(() => ({ status: 200, body: {} }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      for (const bad of ['short', `${'a'.repeat(30)} b`, 'é'.repeat(30), 'a'.repeat(2049), '']) {
        expect(await code(getProfile(bad))).toBe('mail_not_connected');
      }
      expect(f.seen).toEqual([]);
    } finally {
      await f.close();
    }
  });
});

describe('the outcome table of 4.19, as a function', () => {
  it('401 is mail_auth', () => {
    expect(gmailOutcome(401, gErr(401, 'authError'), 'read')).toBe('mail_auth');
    expect(gmailOutcome(401, undefined, 'send')).toBe('mail_auth');
  });
  it('403 API off in its three spellings', () => {
    expect(gmailOutcome(403, gErr(403, 'accessNotConfigured'), 'read')).toBe('mail_api_off');
    expect(gmailOutcome(403, { error: { code: 403, details: [{ reason: 'SERVICE_DISABLED' }] } }, 'read')).toBe('mail_api_off');
    expect(gmailOutcome(403, { error: { code: 403, status: 'SERVICE_DISABLED' } }, 'read')).toBe('mail_api_off');
  });
  it('403 domainPolicy is mail_blocked', () => {
    expect(gmailOutcome(403, gErr(403, 'domainPolicy'), 'read')).toBe('mail_blocked');
    expect(gmailOutcome(403, gErr(403, 'domainPolicy'), 'draft')).toBe('mail_blocked');
  });
  it('429 and the three rate reasons are mail_busy', () => {
    expect(gmailOutcome(429, undefined, 'read')).toBe('mail_busy');
    for (const r of ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded']) expect(gmailOutcome(403, gErr(403, r), 'read')).toBe('mail_busy');
  });
  it('any other 403 is mail_scope, also one that is not JSON', () => {
    expect(gmailOutcome(403, gErr(403, 'insufficientPermissions'), 'draft')).toBe('mail_scope');
    expect(gmailOutcome(403, undefined, 'read')).toBe('mail_scope');
    expect(gmailOutcome(403, { error: 'nope' }, 'read')).toBe('mail_scope');
    expect(gmailOutcome(403, { error: { errors: 'x', details: null } }, 'read')).toBe('mail_scope');
  });
  it('the 403 rows are tried in the order written', () => {
    const both = (a: string, b: string) => ({ error: { errors: [{ reason: a }, { reason: b }] } });
    expect(gmailOutcome(403, both('domainPolicy', 'accessNotConfigured'), 'read')).toBe('mail_api_off');
    expect(gmailOutcome(403, both('rateLimitExceeded', 'domainPolicy'), 'read')).toBe('mail_blocked');
    expect(gmailOutcome(403, { error: { errors: [{ reason: 'rateLimitExceeded' }], status: 'SERVICE_DISABLED' } }, 'read')).toBe('mail_api_off');
  });
  it('404 is not_found on reads and drafts, mail_gone on a send', () => {
    expect(gmailOutcome(404, undefined, 'read')).toBe('not_found');
    expect(gmailOutcome(404, undefined, 'draft')).toBe('not_found');
    expect(gmailOutcome(404, undefined, 'send')).toBe('mail_gone');
  });
  it('anything else is mail_unreachable', () => {
    for (const s of [0, 301, 302, 400, 409, 500, 502, 503, 504]) expect(gmailOutcome(s, undefined, 'read'), String(s)).toBe('mail_unreachable');
  });
});

describe('the outcome table through the stand-in modes', () => {
  it('revoked: mail_auth on every call', async () => {
    const t = await freshToken();
    await mode('revoked');
    expect(await code(getProfile(t))).toBe('mail_auth');
    expect(await code(getThread(t, '19b0c1d2e3f40001'))).toBe('mail_auth');
    expect(await code(sendDraft(t, 'r-1'))).toBe('mail_auth');
  });
  it('expired: mail_auth', async () => {
    const t = await freshToken();
    await mode('expired');
    expect(await code(listThreads(t, 'newer_than:90d site'))).toBe('mail_auth');
  });
  it('apioff: mail_api_off', async () => {
    const t = await freshToken();
    await mode('apioff');
    expect(await code(getProfile(t))).toBe('mail_api_off');
  });
  it('busy: mail_busy', async () => {
    const t = await freshToken();
    await mode('busy');
    expect(await code(getThread(t, '19b0c1d2e3f40001'))).toBe('mail_busy');
  });
  it('partial: reads work, a draft is mail_scope', async () => {
    await mode('partial');
    const t = await freshToken();
    expect(await code(getThread(t, '19b0c1d2e3f40001'))).toBe('ok');
    expect(await code(createDraft(t, '19b0c1d2e3f40001', 'UkFX'))).toBe('mail_scope');
  });
  it('down: mail_unreachable', async () => {
    const t = await freshToken();
    await mode('down');
    expect(await code(getProfile(t))).toBe('mail_unreachable');
  });
  it('empty: no threads, and a thread is not_found', async () => {
    const t = await freshToken();
    await mode('empty');
    expect(await listThreads(t, 'newer_than:90d site')).toEqual({ ids: [], more: false });
    expect(await code(getThread(t, '19b0c1d2e3f40001'))).toBe('not_found');
    expect(await code(getMessage(t, '19b0c1d2e3f40001'))).toBe('not_found');
  });
  it('a dead token after /__reset is mail_auth', async () => {
    const t = await freshToken();
    await control('/__reset', {});
    expect(await code(getProfile(t))).toBe('mail_auth');
  });
  it('a draft for a thread Gmail does not know is not_found', async () => {
    const t = await freshToken();
    expect(await code(createDraft(t, '19b0c1d2e3f4ffff', buildReply({ to: ['a@b.example'], cc: [], subject: 'Re: x', inReplyTo: '<a@b>', references: ['<a@b>'], body: 'x' }).raw))).toBe('not_found');
  });
  it(
    'slow: the call is cut at 4 seconds and is mail_unreachable, never repeated',
    async () => {
      const t = await freshToken();
      await mode('slow');
      const at = Date.now();
      expect(await code(getProfile(t))).toBe('mail_unreachable');
      const took = Date.now() - at;
      expect(took).toBeGreaterThanOrEqual(3_900);
      expect(took).toBeLessThan(5_900);
      expect((await log()).gets).toBe(1);
    },
    15_000,
  );
  it(
    'slowsend: the send is cut and reported mail_unreachable, though the mail went; a repeat is mail_gone',
    async () => {
      const t = await freshToken();
      const raw = buildReply({ to: ['arun@renderfarm.example'], cc: [], subject: 'Re: Render farm quote', inReplyTo: '<t1-m1@renderfarm.example>', references: ['<t1-m1@renderfarm.example>'], body: 'Ok.' }).raw;
      const id = await createDraft(t, '19b0c1d2e3f40001', raw);
      await mode('slowsend');
      expect(await code(sendDraft(t, id))).toBe('mail_unreachable');
      await mode('ok');
      expect(await code(sendDraft(t, id))).toBe('mail_gone');
      expect(await log()).toMatchObject({ sent: 1, sends: 2 });
    },
    15_000,
  );
});

describe('answers only a hand-made server can give', () => {
  const each = async (answer: Answer, fn: () => Promise<unknown>): Promise<{ got: string; calls: number }> => {
    const f = await fake(() => answer);
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      const got = await code(fn());
      return { got, calls: f.seen.length };
    } finally {
      await f.close();
    }
  };

  it('domainPolicy is mail_blocked', async () => {
    const body = { error: { errors: [{ domain: 'global', reason: 'domainPolicy', message: 'The domain administrators have disabled Gmail apps.' }], code: 403, message: 'The domain administrators have disabled Gmail apps.' } };
    expect(await each({ status: 403, body }, () => getProfile(TOKEN_SHAPE))).toEqual({ got: 'mail_blocked', calls: 1 });
  });

  it('the three spellings of API off', async () => {
    expect((await each({ status: 403, body: gErr(403, 'accessNotConfigured') }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_api_off');
    expect((await each({ status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ '@type': 'x', reason: 'SERVICE_DISABLED' }] } } }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_api_off');
    expect((await each({ status: 403, body: { error: { code: 403, status: 'SERVICE_DISABLED' } } }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_api_off');
  });

  it('a 403 that is not JSON is mail_scope; a 429 that is not JSON is mail_busy', async () => {
    expect((await each({ status: 403, body: '<html>no</html>' }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_scope');
    expect((await each({ status: 429, body: 'slow down' }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_busy');
  });

  it('a 403 rate limit on a draft is mail_busy', async () => {
    expect((await each({ status: 403, body: gErr(403, 'userRateLimitExceeded') }, () => createDraft(TOKEN_SHAPE, '19b0c1d2e3f40001', 'UkFX'))).got).toBe('mail_busy');
  });

  it('a redirect is mail_unreachable and is not followed', async () => {
    const r = await each({ status: 302, headers: { location: 'http://127.0.0.1:1/elsewhere' } }, () => getProfile(TOKEN_SHAPE));
    expect(r).toEqual({ got: 'mail_unreachable', calls: 1 });
  });

  it('a 500 is mail_unreachable and is never repeated', async () => {
    expect(await each({ status: 500, body: gErr(500, 'backendError') }, () => sendDraft(TOKEN_SHAPE, 'r-1'))).toEqual({ got: 'mail_unreachable', calls: 1 });
    expect(await each({ status: 503 }, () => createDraft(TOKEN_SHAPE, '19b0c1d2e3f40001', 'UkFX'))).toEqual({ got: 'mail_unreachable', calls: 1 });
  });

  it('a 200 that is not JSON, or not the shape asked for, is mail_unreachable', async () => {
    expect((await each({ status: 200, body: 'ok' }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_unreachable');
    expect((await each({ status: 200, body: {} }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_unreachable');
    expect((await each({ status: 200, body: { id: 'has space' } }, () => createDraft(TOKEN_SHAPE, '19b0c1d2e3f40001', 'UkFX'))).got).toBe('mail_unreachable');
    expect((await each({ status: 200, body: { id: '19b0c1d2e3f40001', messages: [{ id: 'NOT-AN-ID' }] } }, () => getThread(TOKEN_SHAPE, '19b0c1d2e3f40001'))).got).toBe('mail_unreachable');
  });

  it('a send that answers 200 with any body is done', async () => {
    expect((await each({ status: 200, body: 'not json' }, () => sendDraft(TOKEN_SHAPE, 'r-1'))).got).toBe('ok');
  });

  it('an answer over 2 MB on a read is mail_too_big (answered as mail_unreachable on a route)', async () => {
    const big = { emailAddress: 'owner@example.com', pad: 'x'.repeat(2 * 1024 * 1024) };
    expect((await each({ status: 200, body: big }, () => getProfile(TOKEN_SHAPE))).got).toBe('mail_too_big');
    expect((await each({ status: 200, body: { id: '19b0c1d2e3f40001', messages: [], pad: 'x'.repeat(2_100_000) } }, () => getThread(TOKEN_SHAPE, '19b0c1d2e3f40001'))).got).toBe('mail_too_big');
    const e = new MailError('mail_too_big');
    expect([e.code, e.message]).toEqual(['mail_unreachable', 'Gmail did not answer. Try again.']);
  });

  it('an answer of just under 2 MB is read', async () => {
    const body = { emailAddress: 'owner@example.com', pad: 'x'.repeat(2 * 1024 * 1024 - 100) };
    expect((await each({ status: 200, body }, () => getProfile(TOKEN_SHAPE))).got).toBe('ok');
  });

  it('an answer over 2 MB on a draft is mail_unreachable', async () => {
    expect((await each({ status: 200, body: { id: 'r-1', pad: 'x'.repeat(2_100_000) } }, () => createDraft(TOKEN_SHAPE, '19b0c1d2e3f40001', 'UkFX'))).got).toBe('mail_unreachable');
  });

  it('nothing listening is mail_unreachable', async () => {
    const f = await fake(() => ({ status: 200 }));
    await f.close();
    process.env.ACE_GMAIL_BASE = f.base;
    expect(await code(getProfile(TOKEN_SHAPE))).toBe('mail_unreachable');
  });

  it('a deadline already passed makes no call', async () => {
    const r = await each({ status: 200, body: { emailAddress: 'a@b.example' } }, () => getProfile(TOKEN_SHAPE, { deadline: Date.now() - 1 }));
    expect(r).toEqual({ got: 'mail_unreachable', calls: 0 });
  });

  it('a thread answer with gaps: no snippet, no internalDate, no labels', async () => {
    const f = await fake(() => ({ status: 200, body: { id: '19b0c1d2e3f40001', messages: [{ id: '19b0c1d2e3f40001', payload: { headers: [{ name: 'Date', value: 'Tue, 08 Dec 2026 08:42:00 +0530' }] } }] } }));
    process.env.ACE_GMAIL_BASE = f.base;
    try {
      const t = await getThread(TOKEN_SHAPE, '19b0c1d2e3f40001');
      expect(t.messages[0]).toMatchObject({ snippet: '', internalDate: null, labelIds: [] });
    } finally {
      await f.close();
    }
  });

  it('every MailError carries its fixed sentence and its HTTP code', () => {
    expect(new MailError('mail_blocked')).toMatchObject({ code: 'mail_blocked', message: 'Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE.' });
    expect(new MailError('not_found')).toMatchObject({ code: 'not_found', message: 'That mail is no longer there.' });
    expect(new MailError('mail_cannot_reply')).toMatchObject({ code: 'mail_cannot_reply', message: 'That mail cannot be answered from ACE. Open it in Gmail.' });
  });
});

describe('folded headers are accepted by the stand-in (4.21, plan revision 4 line j)', () => {
  it('a reply to 12 addresses: To and Cc fold, and last_draft shows all 12', async () => {
    const t = await freshToken();
    const to = Array.from({ length: 5 }, (_, i) => `person.number${i}@long-domain-name.example`);
    const cc = Array.from({ length: 7 }, (_, i) => `colleague${i}@another-long-domain.example`);
    const { mime, raw } = buildReply({ to, cc, subject: 'Re: Render farm quote', inReplyTo: '<t1-m1@renderfarm.example>', references: ['<t1-m1@renderfarm.example>'], body: 'Ok.' });
    expect(mime).toContain(',\r\n ');
    await createDraft(t, '19b0c1d2e3f40001', raw);
    const d = (await log()).last_draft;
    for (const a of [...to, ...cc]) expect(`${d.to} ${d.cc}`).toContain(a);
    expect(d.to.match(/@/g)).toHaveLength(5);
    expect(d.cc.match(/@/g)).toHaveLength(7);
  });

  it('a 150-character subject that is not ASCII: Subject folds, and last_draft holds the whole subject', async () => {
    const t = await freshToken();
    const subject = `Re: ${'Сроки — проект «Север» '.repeat(7)}`.slice(0, 150);
    expect(Array.from(subject)).toHaveLength(150);
    const { mime, raw } = buildReply({ to: ['arun@renderfarm.example'], cc: [], subject, inReplyTo: '<t1-m1@renderfarm.example>', references: ['<t1-m1@renderfarm.example>'], body: 'Ok.' });
    expect(mime).toMatch(/Subject: =\?UTF-8\?B\?[^\r]+\?=\r\n =\?UTF-8\?B\?/);
    for (const line of mime.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    await createDraft(t, '19b0c1d2e3f40001', raw);
    const d = (await log()).last_draft;
    expect(decodeHeader(d.subject)).toBe(subject);
    expect((await log()).bad_requests).toBe(0);
  });
});
