import { execFile, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import expected from '../../../contract/fixtures/mail/expected.json';
import { GET as health } from '../../app/api/health/route';
import { POST as draftRoute } from '../../app/api/mail/draft/route';
import { POST as sendRoute } from '../../app/api/mail/send/route';
import { POST as threadRoute } from '../../app/api/mail/thread/route';
import { HealthResponse, MailDraftResponse, MailThreadResponse } from '../../lib/contract';
import { DEMO_USER_ID } from '../../lib/store/seed';
import { signTicket } from '../../lib/mail/ticket';

// T63: the three mail routes (4.21) in memory mode against the stand-in. Nothing reaches Google.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);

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
const log = () => control('/__log');

type Handler = (req: Request) => Promise<Response>;
const post = async (fn: Handler, path: string, body: unknown, o: { mail?: string | null; bearer?: string | null } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (o.bearer !== null) headers.authorization = `Bearer ${o.bearer ?? 'dev'}`;
  if (o.mail) headers['x-ace-mail'] = o.mail;
  const res = await fn(new Request(`http://localhost${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const T1 = '19b0c1d2e3f40001';
const BODY = expected.pinned.reply_t1.text;
const errOf = (r: { body: { error?: { code: string; message: string } } }) => r.body.error && `${r.body.error.code}: ${r.body.error.message}`;

const env = { ...process.env };
beforeAll(startStandin);
afterAll(() => standin?.kill());
beforeEach(async () => {
  process.env.ACE_STORE = 'memory';
  process.env.ACE_DEV_TOKEN = 'dev';
  process.env.ACE_GMAIL_BASE = SB;
  delete process.env.ACE_MAIL_SEND;
  delete process.env.ACE_TURN_SECRET;
  await control('/__reset', {});
});
afterEach(() => {
  process.env = { ...env };
});

describe('the reply walk: thread, draft, send, send again', () => {
  it('sends one mail for two send calls, and the thread answer is the derived one', async () => {
    const t = await freshToken();
    const th = await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail: t });
    expect(th.status).toBe(200);
    expect(MailThreadResponse.safeParse(th.body).success).toBe(true);
    expect(th.body).toEqual({ ok: true, ...expected.derived.thread_route[T1] });

    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: th.body.basis, body: BODY, all: false }, { mail: t });
    expect(d.status).toBe(200);
    expect(MailDraftResponse.safeParse(d.body).success).toBe(true);

    const s1 = await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: d.body.ticket }, { mail: t });
    expect(s1).toEqual({ status: 200, body: { ok: true } });
    const s2 = await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: d.body.ticket }, { mail: t });
    expect(s2.status).toBe(409);
    expect(errOf(s2)).toBe('mail_gone: That draft is gone. If it was sent, it is in Sent in Gmail.');

    const l = await log();
    expect(l).toMatchObject({ sent: 1, sends: 2, drafts: 1, direct_sends: 0, forbidden_calls: 0, token_in_url: 0, bad_requests: 0 });
    expect(l.last_draft.body_sha256).toBe(expected.pinned.reply_t1.body_crlf_sha256);
  });

  it('every fixture thread answers its derived sheet values', async () => {
    const t = await freshToken();
    for (const [tid, want] of Object.entries(expected.derived.thread_route)) {
      expect((await post(threadRoute, '/api/mail/thread', { thread_id: tid }, { mail: t })).body).toEqual({ ok: true, ...want });
    }
    expect(JSON.stringify(await log())).toContain('"gets":8');
  });

  it('t2 with all: the Cc of 4.25', async () => {
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: '19b0c1d2e3f40002', basis: '19b0c1d2e3f40012', body: 'Thanks.', all: true }, { mail: t });
    expect(d.status).toBe(200);
    expect((await log()).last_draft).toMatchObject({ to: 'accounts@banyan.example', cc: 'priya@banyan.example, finance@banyan.example', references: '<t2-m1@example.com> <t2-m2@banyan.example>' });
  });

  it('the draft takes no recipient from the phone: extra fields are dropped', async () => {
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'Ok.', all: true, to: 'evil@x.example', cc: ['evil@x.example'] }, { mail: t });
    expect(d.status).toBe(200);
    expect(JSON.stringify((await log()).last_draft)).not.toContain('evil');
  });
});

describe('who may call, and the header', () => {
  const routes: [string, Handler, unknown][] = [
    ['/api/mail/thread', threadRoute, { thread_id: T1 }],
    ['/api/mail/draft', draftRoute, { thread_id: T1, basis: T1, body: 'x', all: false }],
    ['/api/mail/send', sendRoute, { draft_id: 'r-1', ticket: `v1.1.${'A'.repeat(43)}` }],
  ];
  for (const [path, fn, body] of routes) {
    it(`${path}: no session or a connector key is 401, before anything else`, async () => {
      const t = await freshToken();
      for (const bearer of [null, `ace_${'A'.repeat(43)}`, 'nope']) {
        const r = await post(fn, path, body, { bearer, mail: t });
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('unauthorized');
      }
      expect(await log()).toMatchObject({ gets: 0, drafts: 0, sends: 0 });
    });

    it(`${path}: no x-ace-mail, or one that fails the pattern, is 409 mail_not_connected with no Gmail call`, async () => {
      const t = await freshToken();
      for (const mail of [null, 'short', `${t} x`, `${t}é`, 'a'.repeat(2049), 'a'.repeat(19)]) {
        const r = await post(fn, path, body, { mail });
        expect(r.status, String(mail).slice(0, 20)).toBe(409);
        expect(errOf(r)).toBe('mail_not_connected: Gmail is not connected. Connect it in Settings.');
      }
      expect(await log()).toMatchObject({ gets: 0, drafts: 0, sends: 0 });
    });
  }

  it('a token of 20 and of 2048 printable characters is accepted as a header (Gmail then refuses it)', async () => {
    for (const mail of ['a'.repeat(20), '~'.repeat(2048)]) {
      const r = await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail });
      expect(errOf(r)).toBe('mail_auth: Gmail is disconnected. Connect it again in Settings.');
    }
  });

  it('bodies that break the contract are 400 with no Gmail call', async () => {
    const t = await freshToken();
    const bad: [Handler, unknown][] = [
      [threadRoute, { thread_id: 'ZZ' }],
      [threadRoute, 'not json'],
      [draftRoute, { thread_id: T1, basis: T1, body: '', all: false }],
      [draftRoute, { thread_id: T1, basis: T1, body: 'x'.repeat(5001), all: false }],
      [draftRoute, { thread_id: T1, basis: T1, body: 'x' }],
      [sendRoute, { draft_id: 'r 1', ticket: `v1.1.${'A'.repeat(43)}` }],
      [sendRoute, { draft_id: 'r-1', ticket: 'v1.1.short' }],
    ];
    for (const [fn, body] of bad) expect((await post(fn, '/api/mail/x', body, { mail: t })).status).toBe(400);
    expect(await log()).toMatchObject({ gets: 0, lists: 0, drafts: 0, sends: 0 });
  });
});

describe('refusals of 4.21', () => {
  it('mail_moved: the basis is not the last message, and no draft is made', async () => {
    const t = await freshToken();
    const r = await post(draftRoute, '/api/mail/draft', { thread_id: '19b0c1d2e3f40002', basis: '19b0c1d2e3f40002', body: 'x', all: false }, { mail: t });
    expect(r.status).toBe(409);
    expect(errOf(r)).toBe('mail_moved: That thread has a new message. Open the reply again.');
    expect((await log()).drafts).toBe(0);
  });

  it('ACE_MAIL_SEND=off: send is 409 mail_send_off before any Gmail call; drafts still work; health says drafts', async () => {
    process.env.ACE_MAIL_SEND = 'off';
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: t });
    expect(d.status).toBe(200);
    const s = await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: d.body.ticket }, { mail: t });
    expect(s.status).toBe(409);
    expect(errOf(s)).toBe('mail_send_off: Sending from ACE is off. The draft is in Gmail.');
    expect(await log()).toMatchObject({ sends: 0, sent: 0, drafts: 1 });
    expect((await (await health()).json()).mail).toBe('drafts');
  });

  it('ticket forgeries: another draft, another user, a changed byte, 11 minutes old; none reaches Gmail', async () => {
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: t });
    const other = await post(draftRoute, '/api/mail/draft', { thread_id: '19b0c1d2e3f40004', basis: '19b0c1d2e3f40004', body: 'y', all: false }, { mail: t });
    const ticket: string = d.body.ticket;
    const flip = ticket.slice(0, -2) + (ticket.at(-2) === 'A' ? 'B' : 'A') + ticket.at(-1);
    const cases: [unknown, string][] = [
      [{ draft_id: other.body.draft_id, ticket }, 'bad_request: That send is not valid.'],
      [{ draft_id: d.body.draft_id, ticket: other.body.ticket }, 'bad_request: That send is not valid.'],
      [{ draft_id: d.body.draft_id, ticket: signTicket('00000000-0000-4000-8000-0000000000ff', d.body.draft_id) }, 'bad_request: That send is not valid.'],
      [{ draft_id: d.body.draft_id, ticket: flip }, 'bad_request: That send is not valid.'],
      [{ draft_id: d.body.draft_id, ticket: signTicket(DEMO_USER_ID, d.body.draft_id, Date.now() - 11 * 60_000) }, 'bad_request: That send ran out of time. Open the reply again.'],
    ];
    for (const [body, want] of cases) {
      const r = await post(sendRoute, '/api/mail/send', body, { mail: t });
      expect(r.status).toBe(400);
      expect(errOf(r)).toBe(want);
    }
    expect(await log()).toMatchObject({ sends: 0, sent: 0 });
    // the right ticket still works, once
    expect((await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket }, { mail: t })).status).toBe(200);
    expect(await log()).toMatchObject({ sends: 1, sent: 1 });
  });

  it('a ticket made for him a moment ago by this server opens', async () => {
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: t });
    const r = await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: signTicket(DEMO_USER_ID, d.body.draft_id) }, { mail: t });
    expect(r.status).toBe(200);
  });
});

describe('Gmail failures become the errors of 4.18', () => {
  const cases: [string, number, string][] = [
    ['revoked', 409, 'mail_auth'],
    ['apioff', 409, 'mail_api_off'],
    ['busy', 429, 'mail_busy'],
    ['down', 502, 'mail_unreachable'],
    ['empty', 404, 'not_found'],
  ];
  for (const [mode, status, code] of cases) {
    it(`mode ${mode}: ${status} ${code} from thread and draft`, async () => {
      const t = await freshToken();
      await control('/__mode', { mode });
      for (const [fn, body] of [
        [threadRoute, { thread_id: T1 }],
        [draftRoute, { thread_id: T1, basis: T1, body: 'x', all: false }],
      ] as [Handler, unknown][]) {
        const r = await post(fn, '/api/mail/x', body, { mail: t });
        expect(r.status).toBe(status);
        expect(r.body.error.code).toBe(code);
      }
      expect((await log()).drafts).toBe(0);
    });
  }

  it('partial grant: the thread reads, the draft is 409 mail_scope', async () => {
    await control('/__mode', { mode: 'partial' });
    const t = await freshToken();
    expect((await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail: t })).status).toBe(200);
    const r = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: t });
    expect(errOf(r)).toBe('mail_scope: Gmail did not allow this. Connect it again and allow both boxes.');
  });

  it('a send refused with 401 is mail_auth; the draft stays for a later send', async () => {
    const t = await freshToken();
    const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: t });
    await control('/__mode', { mode: 'expired' });
    const r = await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: d.body.ticket }, { mail: t });
    expect(r.body.error.code).toBe('mail_auth');
    await control('/__mode', { mode: 'ok' });
    const t2 = await freshToken();
    // /__reset was not called, so the draft is still there; a fresh token sends it once
    expect((await post(sendRoute, '/api/mail/send', { draft_id: d.body.draft_id, ticket: d.body.ticket }, { mail: t2 })).status).toBe(200);
    expect(await log()).toMatchObject({ sent: 1, sends: 2 });
  });
});

describe('answers made here on 127.0.0.1', () => {
  async function gmailAnswering(threadBody: unknown, other: { status: number; body: unknown } = { status: 200, body: { emailAddress: 'owner@example.com' } }) {
    const calls: string[] = [];
    const server = http.createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname;
      calls.push(`${req.method} ${p}`);
      const a = p.includes('/threads/') ? { status: 200, body: threadBody } : other;
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(a.body));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { calls, close: () => new Promise<void>((ok) => server.close(() => ok())) };
  }
  const TOK = `ya29.test.${'z'.repeat(30)}`;

  it('no Message-ID: thread and draft are 409 mail_cannot_reply, and no draft call is made', async () => {
    const g = await gmailAnswering({ id: T1, messages: [{ id: T1, labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'a@x.example' }, { name: 'Subject', value: 'S' }] } }] });
    try {
      const th = await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail: TOK });
      expect(th.status).toBe(409);
      expect(errOf(th)).toBe('mail_cannot_reply: That mail cannot be answered from ACE. Open it in Gmail.');
      const d = await post(draftRoute, '/api/mail/draft', { thread_id: T1, basis: T1, body: 'x', all: false }, { mail: TOK });
      expect(errOf(d)).toBe('mail_cannot_reply: That mail cannot be answered from ACE. Open it in Gmail.');
      expect(g.calls.some((c) => c.startsWith('POST'))).toBe(false);
    } finally {
      await g.close();
    }
  });

  it('no usable recipient: 409 mail_no_recipient', async () => {
    const g = await gmailAnswering({ id: T1, messages: [{ id: T1, labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'Nobody' }, { name: 'Message-ID', value: '<a@b>' }] } }] });
    try {
      const r = await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail: TOK });
      expect(errOf(r)).toBe('mail_no_recipient: That mail has no one to reply to.');
    } finally {
      await g.close();
    }
  });

  it('domainPolicy: 409 mail_blocked', async () => {
    const g = await gmailAnswering({}, { status: 403, body: { error: { code: 403, errors: [{ reason: 'domainPolicy' }] } } });
    try {
      const r = await post(threadRoute, '/api/mail/thread', { thread_id: T1 }, { mail: TOK });
      expect(errOf(r)).toBe('mail_blocked: Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE.');
    } finally {
      await g.close();
    }
  });
});

describe('health', () => {
  it('memory mode says mail ready, and the answer fits the contract', async () => {
    const body = await (await health()).json();
    expect(body.mail).toBe('ready');
    expect(HealthResponse.safeParse(body).success).toBe(true);
  });
});
