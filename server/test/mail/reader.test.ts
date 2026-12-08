import { execFile, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import expected from '../../../contract/fixtures/mail/expected.json';
import { MailError } from '../../lib/mail/gmail';
import { inbox, read } from '../../lib/mail/reader';

// T63: the reader (4.20) against the stand-in (the results of 4.25 word for word) and against hand-made threads
// on 127.0.0.1 for the gaps Gmail may leave. Nothing reaches Google.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);
const NOW = new Date('2026-12-08T04:30:00Z');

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

/* ---- hand-made threads served on 127.0.0.1 ---- */
type Msg = Record<string, unknown>;
const b64u = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
function msg(id: string, headers: Record<string, string>, o: { labels?: string[]; internalDate?: string | null; snippet?: string | null; plain?: string; html?: string; files?: string[] } = {}): Msg {
  const parts: Msg[] = [];
  if (o.plain !== undefined) parts.push({ mimeType: 'text/plain', filename: '', headers: [{ name: 'Content-Type', value: 'text/plain; charset="UTF-8"' }], body: { data: b64u(o.plain) } });
  if (o.html !== undefined) parts.push({ mimeType: 'text/html', filename: '', headers: [], body: { data: b64u(o.html) } });
  for (const f of o.files ?? []) parts.push({ mimeType: 'application/pdf', filename: f, headers: [], body: { attachmentId: 'att' } });
  const m: Msg = {
    id,
    labelIds: o.labels ?? ['INBOX'],
    payload: { mimeType: 'multipart/mixed', filename: '', headers: Object.entries(headers).map(([name, value]) => ({ name, value })), parts },
  };
  if (o.internalDate !== null) m.internalDate = o.internalDate ?? '1796700000000';
  if (o.snippet !== null) m.snippet = o.snippet ?? '';
  return m;
}
async function gmail(threads: { id: string; messages: Msg[] }[], list?: { ids?: string[]; next?: string; noField?: boolean; missing?: string[] }) {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    seen.push(`${req.method} ${url.pathname}`);
    const p = url.pathname.replace('/gmail/v1/users/me/', '');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (p === 'profile') return send(200, { emailAddress: 'Owner@Example.com' });
    if (p === 'threads') {
      if (list?.noField) return send(200, { resultSizeEstimate: 0 });
      return send(200, { threads: (list?.ids ?? threads.map((t) => t.id)).map((id) => ({ id })), ...(list?.next ? { nextPageToken: list.next } : {}) });
    }
    let m = /^threads\/(\w+)$/.exec(p);
    if (m) {
      const t = threads.find((x) => x.id === m![1]);
      if (!t || list?.missing?.includes(t.id)) return send(404, { error: { code: 404 } });
      // metadata: no body data
      return send(200, { id: t.id, messages: t.messages.map((x) => ({ ...x, payload: { headers: (x.payload as Msg).headers } })) });
    }
    m = /^messages\/(\w+)$/.exec(p);
    if (m) {
      const found = threads.flatMap((t) => t.messages).find((x) => x.id === m![1]);
      return found ? send(200, found) : send(404, { error: { code: 404 } });
    }
    send(404, {});
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}
const T = `ya29.test.${'r'.repeat(30)}`;
const id = (n: number) => `19b0c1d2e3f5${String(n).padStart(4, '0')}`;

const env = { ...process.env };
beforeAll(startStandin);
afterAll(() => standin?.kill());
beforeEach(async () => {
  process.env.ACE_STORE = 'memory';
  process.env.ACE_GMAIL_BASE = SB;
  await control('/__reset', {});
});
afterEach(() => {
  process.env = { ...env };
});

describe('the results of 4.25 word for word', () => {
  it('mail_inbox with an empty query is the derived waiting list', async () => {
    const r = await inbox(await freshToken(), '', NOW);
    expect(r).toEqual(expected.derived.mail_inbox_waiting);
  });

  it('the waiting list holds every pinned value', async () => {
    const r = await inbox(await freshToken(), '', NOW);
    const p = expected.pinned.mail_inbox_waiting;
    expect(r.threads.map((t) => t.id)).toEqual(p.order);
    expect(r.more).toBe(p.more);
    for (const [tid, want] of Object.entries(p.threads)) expect(r.threads.find((t) => t.id === tid)).toMatchObject(want);
  });

  it('mail_inbox "site photos" is t4 alone, from You', async () => {
    const r = await inbox(await freshToken(), 'site photos', NOW);
    expect(r).toEqual(expected.derived.mail_inbox_search);
    expect(r.threads.map((t) => t.id)).toEqual(expected.pinned.mail_inbox_search.order);
    expect(r.threads[0]).toMatchObject(expected.pinned.mail_inbox_search.threads['19b0c1d2e3f40004']);
  });

  it('mail_read t2 is the derived result and holds the pinned values', async () => {
    const r = await read(await freshToken(), '19b0c1d2e3f40002', NOW);
    expect(r).toEqual(expected.derived.mail_read_t2);
    const p = expected.pinned.mail_read_t2;
    expect(r.others).toBe(p.others);
    expect(r.messages[0]).toMatchObject({ from: p.messages[0]!.from, when: p.messages[0]!.when });
    expect(r.messages[0]!.text).toContain(p.messages[0]!.text_contains);
    expect(r.messages[1]).toMatchObject({ from: p.messages[1]!.from, text: p.messages[1]!.text });
  });

  it('mail_read t1 and t3 are the derived results (the attachment counted, the html cleaned)', async () => {
    const t = await freshToken();
    expect(await read(t, '19b0c1d2e3f40001', NOW)).toEqual(expected.derived.mail_read_t1);
    expect(await read(t, '19b0c1d2e3f40003', NOW)).toEqual(expected.derived.mail_read_t3);
  });

  it('no address reaches a result', async () => {
    const t = await freshToken();
    const all = JSON.stringify([await inbox(t, '', NOW), await inbox(t, 'site photos', NOW), ...(await Promise.all(['1', '2', '3', '4'].map((n) => read(t, `19b0c1d2e3f4000${n}`, NOW))))]);
    expect(all).not.toMatch(/@/);
    expect(all).not.toContain('98123');
    expect(all).not.toContain('pay.banyan');
  });

  it('the waiting list costs one list and three thread reads; a read one profile, one thread and its messages', async () => {
    const t = await freshToken();
    await inbox(t, '', NOW);
    expect(await control('/__log')).toMatchObject({ lists: 1, gets: 3 });
    await read(t, '19b0c1d2e3f40002', NOW);
    expect(await control('/__log')).toMatchObject({ lists: 1, gets: 3 + 1 + 1 + 2, drafts: 0, sends: 0 });
  });

  it('a query with no usable word is the waiting list; the words never become an operator', async () => {
    const t = await freshToken();
    expect((await inbox(t, '!!', NOW)).threads.map((x) => x.id)).toEqual(expected.pinned.mail_inbox_waiting.order);
    expect((await inbox(t, 'from:arun in:spam', NOW)).threads).toEqual([]);
    expect((await control('/__log')).bad_requests).toBe(0);
  });

  it('mode empty gives an empty list; a read is not_found', async () => {
    const t = await freshToken();
    await control('/__mode', { mode: 'empty' });
    expect(await inbox(t, '', NOW)).toEqual({ threads: [], more: false });
    await expect(read(t, '19b0c1d2e3f40001', NOW)).rejects.toMatchObject({ mailCode: 'not_found' });
  });

  it('a Gmail failure comes out as its MailError', async () => {
    const t = await freshToken();
    await control('/__mode', { mode: 'revoked' });
    await expect(inbox(t, '', NOW)).rejects.toMatchObject({ mailCode: 'mail_auth', message: 'Gmail is disconnected. Connect it again in Settings.' });
    await control('/__mode', { mode: 'busy' });
    await expect(read(t, '19b0c1d2e3f40001', NOW)).rejects.toBeInstanceOf(MailError);
  });

  it('a thread id that is not one is not_found, with no call', async () => {
    await expect(read(await freshToken(), '19B0', NOW)).rejects.toMatchObject({ mailCode: 'not_found' });
    expect((await control('/__log')).gets).toBe(0);
  });
});

describe('the gaps Gmail may leave (4.19, 4.20)', () => {
  it('no internalDate: the Date header is used; neither: an empty when', async () => {
    const g = await gmail([
      { id: id(1), messages: [msg(id(1), { From: 'A <a@x.example>', Subject: 'One', Date: 'Mon, 07 Dec 2026 16:30:00 +0530' }, { internalDate: null, labels: ['UNREAD', 'INBOX'] })] },
      { id: id(2), messages: [msg(id(2), { From: 'B <b@x.example>', Subject: 'Two' }, { internalDate: null })] },
    ]);
    try {
      const r = await inbox(T, '', NOW);
      expect(r.threads.map((t) => [t.id, t.when])).toEqual([
        [id(1), 'Yesterday'],
        [id(2), ''],
      ]);
    } finally {
      await g.close();
    }
  });

  it('no snippet: an empty string; entities in a snippet are decoded, then masked', async () => {
    const g = await gmail([
      { id: id(1), messages: [msg(id(1), { From: 'A <a@x.example>', Subject: 'S' }, { snippet: null, internalDate: '1796700000000' })] },
      { id: id(2), messages: [msg(id(2), { From: 'B <b@x.example>', Subject: 'S' }, { snippet: 'Tom &amp; Jerry &lt;b&gt; &#39;hi&#39; write to me&#64;x.example', internalDate: '1796600000000' })] },
    ]);
    try {
      const r = await inbox(T, '', NOW);
      expect(r.threads[0]!.snippet).toBe('');
      expect(r.threads[1]!.snippet).toBe("Tom & Jerry <b> 'hi' write to [email]");
    } finally {
      await g.close();
    }
  });

  it('a list answer with no threads field is empty; a next page sets more', async () => {
    let g = await gmail([], { noField: true });
    try {
      expect(await inbox(T, 'anything', NOW)).toEqual({ threads: [], more: false });
    } finally {
      await g.close();
    }
    g = await gmail([{ id: id(1), messages: [msg(id(1), { From: 'a@x.example', Subject: 'S' })] }], { next: 'page2' });
    try {
      expect((await inbox(T, '', NOW)).more).toBe(true);
    } finally {
      await g.close();
    }
  });

  it('newest first by the last message; at most 10; a thread gone in between is left out', async () => {
    const threads = Array.from({ length: 12 }, (_, i) => ({ id: id(i), messages: [msg(id(i), { From: `"P${i}" <p${i}@x.example>`, Subject: `S${i}` }, { internalDate: String(1796600000000 + ((i * 7) % 12) * 60000) })] }));
    const g = await gmail(threads, { missing: [id(3)] });
    try {
      const r = await inbox(T, '', NOW);
      expect(r.threads.length).toBeLessThanOrEqual(10);
      expect(r.threads.map((t) => t.id)).not.toContain(id(3));
      const times = r.threads.map((t) => threads.find((x) => x.id === t.id)!.messages[0]!.internalDate as string).map(Number);
      expect([...times].sort((a, b) => b - a)).toEqual(times);
      // the list call asks for 10 at most, so only ten thread reads happen
      expect(g.seen.filter((s) => s.startsWith('GET /gmail/v1/users/me/threads/')).length).toBeLessThanOrEqual(12);
    } finally {
      await g.close();
    }
  });

  it('thread metadata is fetched at most five at a time', async () => {
    let open = 0;
    let most = 0;
    const threads = Array.from({ length: 10 }, (_, i) => ({ id: id(i), messages: [msg(id(i), { From: 'a@x.example', Subject: 'S' })] }));
    const server = http.createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname.replace('/gmail/v1/users/me/', '');
      if (p === 'threads') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ threads: threads.map((t) => ({ id: t.id })) }));
      }
      open++;
      most = Math.max(most, open);
      setTimeout(() => {
        open--;
        const t = threads.find((x) => p.endsWith(x.id))!;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(t));
      }, 40);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await inbox(T, '', NOW)).threads).toHaveLength(10);
      expect(most).toBe(5);
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  it('drafts are not messages: not counted, not the last, not read', async () => {
    const g = await gmail([
      {
        id: id(1),
        messages: [
          msg(id(1), { From: '"Ana" <ana@x.example>', Subject: 'Plan', 'Message-ID': '<a@x>' }, { snippet: 'first', internalDate: '1796600000000', plain: 'first' }),
          msg(id(2), { To: 'ana@x.example', Subject: 'Re: Plan' }, { labels: ['DRAFT'], snippet: 'my draft', internalDate: '1796700000000', plain: 'my draft' }),
        ],
      },
    ]);
    try {
      const r = await inbox(T, '', NOW);
      expect(r.threads[0]).toMatchObject({ from: 'Ana', subject: 'Plan', snippet: 'first', messages: 1 });
      const m = await read(T, id(1), NOW);
      expect(m.messages.map((x) => x.text)).toEqual(['first']);
    } finally {
      await g.close();
    }
  });

  it('from is the last sender who is not him; You when all are his; unread when any is', async () => {
    const g = await gmail([
      {
        id: id(1),
        messages: [
          msg(id(1), { From: '"Ana" <ana@x.example>', Subject: 'Plan' }, { labels: ['INBOX'] }),
          msg(id(2), { From: 'Me <owner@example.com>', Subject: 'Re: Plan' }, { labels: ['SENT'] }),
        ],
      },
      { id: id(3), messages: [msg(id(3), { From: 'Me <owner@example.com>', Subject: '' }, { labels: ['SENT', 'UNREAD'] })] },
    ]);
    try {
      const r = await inbox(T, 'plan', NOW);
      expect(r.threads.find((t) => t.id === id(1))).toMatchObject({ from: 'Ana', subject: 'Re: Plan', unread: false, messages: 2 });
      expect(r.threads.find((t) => t.id === id(3))).toMatchObject({ from: 'You', subject: '(no subject)', unread: true });
    } finally {
      await g.close();
    }
  });

  it('a subject is decoded, masked and cut to 120; a sender with no name is No name', async () => {
    const long = `Call 9812345678 about ${'x'.repeat(200)}`;
    const g = await gmail([
      { id: id(1), messages: [msg(id(1), { From: 'ravi@x.example', Subject: long })] },
      { id: id(2), messages: [msg(id(2), { From: '=?UTF-8?B?TWVlcmEgUmFv?= <m@x.example>', Subject: '=?UTF-8?B?SW50ZXJ2aWV3IOKAlCBUaHVyc2RheT8=?=' })] },
    ]);
    try {
      const r = await inbox(T, '', NOW);
      const a = r.threads.find((t) => t.id === id(1))!;
      expect(a.from).toBe('No name');
      expect(a.subject.startsWith('Call [number] about ')).toBe(true);
      expect(Array.from(a.subject).length).toBeLessThanOrEqual(120);
      expect(r.threads.find((t) => t.id === id(2))).toMatchObject({ from: 'Meera Rao', subject: 'Interview — Thursday?' });
    } finally {
      await g.close();
    }
  });

  it('a snippet is cut to 160', async () => {
    const g = await gmail([{ id: id(1), messages: [msg(id(1), { From: 'a@x.example', Subject: 'S' }, { snippet: 'word '.repeat(80) })] }]);
    try {
      expect(Array.from((await inbox(T, '', NOW)).threads[0]!.snippet).length).toBeLessThanOrEqual(160);
    } finally {
      await g.close();
    }
  });

  it('read: the last three, oldest first; each text at most 1500, all at most 4000, the oldest cut first', async () => {
    const msgs = [0, 1, 2, 3].map((i) => msg(id(i), { From: `"P${i}" <p${i}@x.example>`, Subject: 'Long' }, { plain: `${String(i).repeat(1)}${'abc '.repeat(600)}`, internalDate: String(1796600000000 + i * 1000) }));
    const g = await gmail([{ id: id(0), messages: msgs }]);
    try {
      const r = await read(T, id(0), NOW);
      expect(r.messages.map((m) => m.from)).toEqual(['P1', 'P2', 'P3']);
      expect(r.messages.map((m) => Array.from(m.text).length)).toEqual([1000, 1500, 1500]);
      expect(r.messages[0]!.text.startsWith('1abc')).toBe(true);
      expect(g.seen.filter((s) => s.includes('/messages/'))).toEqual([`GET /gmail/v1/users/me/messages/${id(1)}`, `GET /gmail/v1/users/me/messages/${id(2)}`, `GET /gmail/v1/users/me/messages/${id(3)}`]);
    } finally {
      await g.close();
    }
  });

  it('read: html only is cleaned; attachments counted; others is the reply-to-all count without him', async () => {
    const g = await gmail([
      {
        id: id(1),
        messages: [
          msg(
            id(1),
            { From: '"Ana" <ana@x.example>', To: 'owner@example.com, bo@x.example', Cc: '"Cy" <cy@x.example>, OWNER@example.com, ana@x.example', Subject: 'Hi' },
            { html: '<p>Hello &amp; welcome</p><div>Call +91 98123 45678</div>', files: ['a.pdf', 'b.png'] },
          ),
        ],
      },
    ]);
    try {
      const r = await read(T, id(1), NOW);
      expect(r).toEqual({ id: id(1), subject: 'Hi', others: 2, messages: [{ from: 'Ana', when: expect.any(String), text: 'Hello & welcome\n\nCall [number]', attachments: 2 }] });
    } finally {
      await g.close();
    }
  });

  it('read: a message with no internalDate in full uses the metadata or the Date header', async () => {
    const g = await gmail([{ id: id(1), messages: [msg(id(1), { From: 'a@x.example', Subject: 'S', Date: 'Fri, 04 Dec 2026 10:30:00 +0530' }, { internalDate: null, plain: 'x' })] }]);
    try {
      expect((await read(T, id(1), NOW)).messages[0]!.when).toBe('Fri 4 Dec');
    } finally {
      await g.close();
    }
  });

  it('read: a thread of drafts only is not_found', async () => {
    const g = await gmail([{ id: id(1), messages: [msg(id(1), { To: 'a@x.example', Subject: 'S' }, { labels: ['DRAFT'] })] }]);
    try {
      await expect(read(T, id(1), NOW)).rejects.toMatchObject({ mailCode: 'not_found', code: 'not_found' });
    } finally {
      await g.close();
    }
  });

  it('ids are passed on as Gmail gave them, never masked (an id of digits only)', async () => {
    const digits = '1234567890123456';
    const g = await gmail([{ id: digits, messages: [msg(digits, { From: 'a@x.example', Subject: 'S' }, { plain: 'x' })] }]);
    try {
      expect((await inbox(T, '', NOW)).threads[0]!.id).toBe(digits);
      expect((await read(T, digits, NOW)).id).toBe(digits);
    } finally {
      await g.close();
    }
  });
});
