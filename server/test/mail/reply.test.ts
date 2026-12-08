import { execFile, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import expected from '../../../contract/fixtures/mail/expected.json';
import threadsFixture from '../../../contract/fixtures/mail/threads.json';
import { MailError, type GmailMessage, type GmailThread } from '../../lib/mail/gmail';
import { draft, partiesOf, replyPlan, resolve, shownParty } from '../../lib/mail/reply';

// T63: who a reply goes to (4.21), and the draft made from it. The pure plan on hand-made threads, then the
// stand-in for the fixture's threads and the pinned values. Nothing reaches Google.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);
const OWN = 'owner@example.com';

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

/* ---- hand-made threads for the pure plan ---- */
const ID = (n: number) => `19b0c1d2e3f5${String(n).padStart(4, '0')}`;
function m(n: number, headers: Record<string, string>, labels: string[] = ['INBOX']): GmailMessage {
  return { id: ID(n), labelIds: labels, snippet: '', internalDate: 1796600000000 + n, headers: Object.entries(headers).map(([name, value]) => ({ name, value })), payload: null };
}
const thread = (...messages: GmailMessage[]): GmailThread => ({ id: ID(0), messages });
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return e instanceof MailError ? e.mailCode : 'other';
  }
};
/** The fixture's threads, read as call 3 would give them. */
const fixtureThread = (tid: string): GmailThread => {
  const t = (threadsFixture as { id: string; messages: { id: string; labelIds: string[]; payload: { headers: { name: string; value: string }[] } }[] }[]).find((x) => x.id === tid)!;
  return { id: t.id, messages: t.messages.map((x) => ({ id: x.id, labelIds: x.labelIds, snippet: '', internalDate: null, headers: x.payload.headers, payload: null })) };
};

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

describe('the reply plan on the fixture threads (4.25)', () => {
  for (const [tid, want] of Object.entries(expected.derived.reply_headers)) {
    it(`${tid}: To, Subject, In-Reply-To, References, to_name and others`, () => {
      const r = replyPlan(fixtureThread(tid), OWN);
      expect(r.to.join(', ')).toBe(want.to);
      expect(r.subject).toBe(want.subject);
      expect(r.inReplyTo).toBe(want.in_reply_to);
      expect(r.references.join(' ')).toBe(want.references);
      expect(r.toName).toBe(want.to_name);
      expect(r.othersShown.length).toBe(want.others);
      if ('cc_with_all' in want) expect(r.cc.join(', ')).toBe(want.cc_with_all);
      else expect(r.cc).toEqual([]);
    });
  }

  for (const [tid, want] of Object.entries(expected.derived.thread_route)) {
    it(`${tid}: what the sheet shows`, () => {
      const r = replyPlan(fixtureThread(tid), OWN);
      expect({ basis: r.basis, to: r.toShown, others: r.othersShown, subject: r.subject }).toEqual(want);
    });
  }

  it('the pinned replies: t2 with all, and t4', () => {
    const t2 = replyPlan(fixtureThread('19b0c1d2e3f40002'), OWN);
    expect(t2.to.join(', ')).toBe(expected.pinned.reply_t2_all.to);
    expect(t2.cc.join(', ')).toBe(expected.pinned.reply_t2_all.cc);
    expect(t2.references.join(' ')).toBe(expected.pinned.reply_t2_all.references);
    const t4 = replyPlan(fixtureThread('19b0c1d2e3f40004'), OWN);
    expect(t4.to).toEqual([expected.pinned.reply_t4.to]);
    expect(t4.toName).toBe(expected.pinned.reply_t4.to_name);
  });
});

describe('who a reply goes to, on threads not in the fixture', () => {
  it('his own last message: To is its To (all of them)', () => {
    const r = replyPlan(thread(m(1, { From: 'Me <owner@example.com>', To: '"A" <a@x.example>, b@x.example', Cc: 'c@x.example', 'Message-ID': '<m1@x>', Subject: 'S' }, ['SENT'])), OWN);
    expect(r.to).toEqual(['a@x.example', 'b@x.example']);
    expect(r.cc).toEqual(['c@x.example']);
    expect(r.toName).toBe('A');
  });

  it('their last message: Reply-To before From', () => {
    const r = replyPlan(thread(m(1, { From: '"Ana" <ana@x.example>', 'Reply-To': '"Desk" <desk@x.example>', 'Message-ID': '<m1@x>', Subject: 'S' })), OWN);
    expect(r.to).toEqual(['desk@x.example']);
    expect(r.toName).toBe('Desk');
    expect(r.toShown).toBe('Desk <desk@x.example>');
  });

  it('a Reply-To with no usable address falls back to From', () => {
    const r = replyPlan(thread(m(1, { From: '"Ana" <ana@x.example>', 'Reply-To': 'not an address', 'Message-ID': '<m1@x>', Subject: 'S' })), OWN);
    expect(r.to).toEqual(['ana@x.example']);
  });

  it('the last message that is not a draft is M; a draft after it changes nothing', () => {
    const r = replyPlan(
      thread(m(1, { From: 'a@x.example', 'Message-ID': '<m1@x>', Subject: 'S' }), m(2, { From: 'b@x.example', 'Message-ID': '<m2@x>', Subject: 'Re: S' }), m(3, { To: 'z@x.example', Subject: 'Re: S' }, ['DRAFT'])),
      OWN,
    );
    expect(r.basis).toBe(ID(2));
    expect(r.to).toEqual(['b@x.example']);
  });

  it('with all: To and Cc of M, minus his address (case ignored) and minus the To, each once', () => {
    const r = replyPlan(
      thread(m(1, { From: 'Ana <ana@x.example>', To: 'OWNER@Example.COM, Bo <bo@x.example>, ANA@x.example', Cc: 'bo@X.example, "Cy, Jr" <cy@x.example>, owner@example.com', 'Message-ID': '<m1@x>', Subject: 'S' })),
      OWN,
    );
    expect(r.to).toEqual(['ana@x.example']);
    expect(r.cc).toEqual(['bo@x.example', 'cy@x.example']);
    expect(r.othersShown).toEqual(['Bo <bo@x.example>', 'Cy, Jr <cy@x.example>']);
  });

  it('an address with a control character, a space or a bracket is never used', () => {
    const r = replyPlan(thread(m(1, { From: 'Ana <ana@x.example>', To: 'owner@example.com', Cc: '"Ev" <ev\u0007il@x.example>, <bad addr@x.example>, ok@x.example, <a@b@c.example>', 'Message-ID': '<m1@x>', Subject: 'S' })), OWN);
    expect(r.cc).toEqual(['ok@x.example']);
  });

  it('no usable To is mail_no_recipient', () => {
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'Ana', 'Message-ID': '<m1@x>', Subject: 'S' })), OWN))).toBe('mail_no_recipient');
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'Me <owner@example.com>', 'Message-ID': '<m1@x>', Subject: 'S' }, ['SENT'])), OWN))).toBe('mail_no_recipient');
    expect(codeOf(() => replyPlan(thread(m(1, { From: '"x" <x\r\ny@a.example>', 'Message-ID': '<m1@x>' })), OWN))).toBe('mail_no_recipient');
  });

  it('no Message-ID (or one that is not an id) is mail_cannot_reply, before the recipient is looked at', () => {
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'a@x.example', Subject: 'S' })), OWN))).toBe('mail_cannot_reply');
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': 'no-brackets', Subject: 'S' })), OWN))).toBe('mail_cannot_reply');
    expect(codeOf(() => replyPlan(thread(m(1, { 'Message-ID': '', Subject: 'S' })), OWN))).toBe('mail_cannot_reply');
    // the header name is matched with any case
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'a@x.example', 'message-id': '<m1@x>' })), OWN))).toBe('ok');
  });

  it('no message at all is not_found', () => {
    expect(codeOf(() => replyPlan(thread(), OWN))).toBe('not_found');
    expect(codeOf(() => replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<m1@x>' }, ['DRAFT'])), OWN))).toBe('not_found');
  });

  it('References from In-Reply-To when M has none, if it holds exactly one id', () => {
    const one = replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<m2@x>', 'In-Reply-To': '<m1@x>', Subject: 'S' })), OWN);
    expect(one.references).toEqual(['<m1@x>', '<m2@x>']);
    expect(one.inReplyTo).toBe('<m2@x>');
    const two = replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<m3@x>', 'In-Reply-To': '<m1@x> <m2@x>', Subject: 'S' })), OWN);
    expect(two.references).toEqual(['<m3@x>']);
    const none = replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<m3@x>', Subject: 'S' })), OWN);
    expect(none.references).toEqual(['<m3@x>']);
  });

  it('References: M’s References then its Message-ID, the last 10 at most; folded lines are read', () => {
    const refs = Array.from({ length: 12 }, (_, i) => `<r${i}@x>`).join('\r\n ');
    const r = replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<last@x>', References: refs, 'In-Reply-To': '<r11@x>', Subject: 'S' })), OWN);
    expect(r.references).toHaveLength(10);
    expect(r.references[0]).toBe('<r3@x>');
    expect(r.references[9]).toBe('<last@x>');
  });

  it('Subject: "Re: " once, case ignored; decoded; empty gives "Re:"', () => {
    const s = (subject: string) => replyPlan(thread(m(1, { From: 'a@x.example', 'Message-ID': '<m@x>', Subject: subject })), OWN).subject;
    expect(s('Quote')).toBe('Re: Quote');
    expect(s('RE: Quote')).toBe('RE: Quote');
    expect(s('re:Quote')).toBe('re:Quote');
    expect(s('=?UTF-8?B?SW50ZXJ2aWV3IOKAlCBUaHVyc2RheT8=?=')).toBe('Re: Interview — Thursday?');
    expect(s('')).toBe('Re:');
    expect(s('Two\r\n lines')).toBe('Re: Two lines');
  });

  it('more than 50 others: the first 50', () => {
    const cc = Array.from({ length: 60 }, (_, i) => `p${i}@x.example`).join(', ');
    const r = replyPlan(thread(m(1, { From: 'a@x.example', Cc: cc, 'Message-ID': '<m@x>', Subject: 'S' })), OWN);
    expect(r.cc).toHaveLength(50);
    expect(r.othersShown).toHaveLength(50);
    expect(r.cc[49]).toBe('p49@x.example');
  });

  it('to_name is masked and at most 40; the sheet shows the real name, or the bare address when the name is odd', () => {
    const r = replyPlan(thread(m(1, { From: '"Call 98123 45678 now please, it is very very urgent" <a@x.example>', 'Message-ID': '<m@x>', Subject: 'S' })), OWN);
    expect(r.toName.startsWith('Call [number]')).toBe(true);
    expect(Array.from(r.toName).length).toBeLessThanOrEqual(40);
    expect(r.toShown).toBe('Call 98123 45678 now please, it is very very urgent <a@x.example>');
    expect(shownParty({ name: 'boss@company.example', address: 'evil@x.example' })).toBe('evil@x.example');
    expect(shownParty({ name: 'Ana ‮elpmaxe', address: 'ana@x.example' })).toBe('Ana elpmaxe <ana@x.example>');
    expect(shownParty({ name: 'x'.repeat(330), address: 'ana@x.example' })).toBe('ana@x.example');
    expect(shownParty({ name: '', address: 'ana@x.example' })).toBe('ana@x.example');
  });

  it('a To line longer than 320 is cut to whole addresses and a count', () => {
    const to = Array.from({ length: 20 }, (_, i) => `"Person Number ${i}" <person.number.${i}@a-long-domain.example>`).join(', ');
    const r = replyPlan(thread(m(1, { From: 'Me <owner@example.com>', To: to, 'Message-ID': '<m@x>', Subject: 'S' }, ['SENT'])), OWN);
    expect(r.to).toHaveLength(20);
    expect(r.toShown.length).toBeLessThanOrEqual(320);
    expect(r.toShown).toMatch(/^person\.number\.0@a-long-domain\.example, .* and \d+ more$/);
  });

  it('partiesOf gives the same parties the plan uses', () => {
    const msg = m(1, { From: 'a@x.example', To: 'owner@example.com', Cc: 'b@x.example', 'Message-ID': '<m@x>' });
    expect(partiesOf(msg, OWN)).toEqual({ to: [{ name: '', address: 'a@x.example' }], cc: [{ name: '', address: 'b@x.example' }] });
  });
});

describe('resolve and draft against the stand-in', () => {
  it('resolve gives the thread route values for every fixture thread', async () => {
    const t = await freshToken();
    for (const [tid, want] of Object.entries(expected.derived.thread_route)) {
      const r = await resolve(t, tid);
      expect({ basis: r.basis, to: r.toShown, others: r.othersShown, subject: r.subject }).toEqual(want);
    }
    expect(await control('/__log')).toMatchObject({ drafts: 0, sends: 0 });
  });

  it('the draft of t1 is the pinned mail: its body hash and headers', async () => {
    const t = await freshToken();
    const p = expected.pinned.reply_t1;
    const id = await draft(t, p.thread_id, '19b0c1d2e3f40001', p.text, false);
    expect(id).toMatch(/^r-\d+$/);
    const d = (await control('/__log')).last_draft;
    expect(d).toEqual({
      thread_id: '19b0c1d2e3f40001',
      to: 'arun@renderfarm.example',
      cc: null,
      subject: 'Re: Render farm quote',
      in_reply_to: '<t1-m1@renderfarm.example>',
      references: '<t1-m1@renderfarm.example>',
      body_sha256: p.body_crlf_sha256,
    });
  });

  it('t2 with all: Cc and References as pinned; without all: no Cc', async () => {
    const t = await freshToken();
    await draft(t, '19b0c1d2e3f40002', '19b0c1d2e3f40012', 'Thanks.', true);
    let d = (await control('/__log')).last_draft;
    expect(d).toMatchObject({ to: 'accounts@banyan.example', cc: 'priya@banyan.example, finance@banyan.example', references: '<t2-m1@example.com> <t2-m2@banyan.example>', in_reply_to: '<t2-m2@banyan.example>' });
    await draft(t, '19b0c1d2e3f40002', '19b0c1d2e3f40012', 'Thanks.', false);
    d = (await control('/__log')).last_draft;
    expect(d.cc).toBeNull();
  });

  it('t3: the subject goes as the pinned encoded word; t4 goes to Ravi', async () => {
    const t = await freshToken();
    await draft(t, '19b0c1d2e3f40003', '19b0c1d2e3f40003', 'Thursday at 4 works.', false);
    expect((await control('/__log')).last_draft.subject).toBe(expected.pinned.reply_subject_t3.header);
    await draft(t, '19b0c1d2e3f40004', '19b0c1d2e3f40004', 'Any news?', false);
    expect((await control('/__log')).last_draft.to).toBe(expected.pinned.reply_t4.to);
  });

  it('a basis that is no longer the last message is mail_moved, and no draft is made', async () => {
    const t = await freshToken();
    await expect(draft(t, '19b0c1d2e3f40002', '19b0c1d2e3f40002', 'x', false)).rejects.toMatchObject({ mailCode: 'mail_moved', code: 'mail_moved' });
    expect((await control('/__log')).drafts).toBe(0);
  });

  it('after a reply is sent, the thread moved: the old basis is mail_moved', async () => {
    const t = await freshToken();
    const id = await draft(t, '19b0c1d2e3f40001', '19b0c1d2e3f40001', 'Ok.', false);
    // a draft in the thread is not a message: the basis is unchanged
    expect((await resolve(t, '19b0c1d2e3f40001')).basis).toBe('19b0c1d2e3f40001');
    const res = await fetch(`${SB}/gmail/v1/users/me/drafts/send`, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
    expect(res.status).toBe(200);
    await expect(draft(t, '19b0c1d2e3f40001', '19b0c1d2e3f40001', 'Again.', false)).rejects.toMatchObject({ mailCode: 'mail_moved' });
  });

  it('partial grant: the draft is mail_scope', async () => {
    await control('/__mode', { mode: 'partial' });
    const t = await freshToken();
    await expect(draft(t, '19b0c1d2e3f40001', '19b0c1d2e3f40001', 'x', false)).rejects.toMatchObject({ mailCode: 'mail_scope' });
  });
});

describe('no Gmail call outlives the request that made it', () => {
  it('when the profile fails at once, resolve still waits for the thread call to end', async () => {
    let threadDone = false;
    const server = http.createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname;
      res.writeHead(p.endsWith('/profile') ? 401 : 200, { 'content-type': 'application/json' });
      if (p.endsWith('/profile')) return res.end('{}');
      setTimeout(() => {
        threadDone = true;
        res.end(JSON.stringify({ id: ID(0), messages: [] }));
      }, 150);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await expect(resolve('ya29.test.aaaaaaaaaaaaaaaaaaaaaaaaa', ID(0))).rejects.toMatchObject({ mailCode: 'mail_auth' });
      expect(threadDone).toBe(true);
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });
});

describe('a thread whose last message has no Message-ID (made here, on 127.0.0.1)', () => {
  it('resolve and draft are mail_cannot_reply, and no draft call is made', async () => {
    const calls: string[] = [];
    const server = http.createServer((req, res) => {
      const p = new URL(req.url ?? '/', 'http://x').pathname;
      calls.push(`${req.method} ${p}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      if (p.endsWith('/profile')) return res.end(JSON.stringify({ emailAddress: OWN }));
      res.end(JSON.stringify({ id: ID(0), messages: [{ id: ID(1), labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'a@x.example' }, { name: 'Subject', value: 'S' }] } }] }));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await expect(resolve('ya29.test.aaaaaaaaaaaaaaaaaaaaaaaaa', ID(0))).rejects.toMatchObject({ mailCode: 'mail_cannot_reply', message: 'That mail cannot be answered from ACE. Open it in Gmail.' });
      await expect(draft('ya29.test.aaaaaaaaaaaaaaaaaaaaaaaaa', ID(0), ID(1), 'x', true)).rejects.toMatchObject({ mailCode: 'mail_cannot_reply' });
      expect(calls.filter((c) => c.startsWith('POST'))).toEqual([]);
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });
});
