import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import messages from '../../../contract/fixtures/messages.mail.json';
import expected from '../../../contract/fixtures/mail/expected.json';
import { POST as startRoute } from '../../app/api/assistant/turn/route';
import { POST as nextRoute } from '../../app/api/assistant/turn/continue/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { evalMail } from '../../lib/assistant/evals';
import { MAIL_SOURCE, newMailTurn, type MailAccess } from '../../lib/assistant/live';
import { continueTurn, openTurn, signTurn, startTurn, type RelayDeps } from '../../lib/assistant/relay';
import { RelayStep, type Block, type RelayContinueRequest, type RelayStep as Step } from '../../lib/contract';
import type { DeskReader } from '../../lib/desk';
import { createDomain } from '../../lib/domain';
import { MailError } from '../../lib/mail';
import { getStore } from '../../lib/store';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID, seedDesign } from '../../lib/store/seed';

// T64: the mail tools on the ChatGPT relay (4.14, 4.22 rule 7). The fence's state rides in the signed notes; the
// token never does: each continue request brings it again. The Google stand-in runs on a free port of 127.0.0.1.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);
const U = DEMO_USER_ID;
const NOW = new Date(expected.clock);
const SECRET = Buffer.alloc(32, 7);
const T1 = '19b0c1d2e3f40001';
const T2 = '19b0c1d2e3f40002';
const T3 = '19b0c1d2e3f40003';
const ADDRESSES = ['renderfarm.example', 'banyan.example', 'press.example', 'vendor.example', 'owner@example.com'];

let standin: ChildProcess;
let SB = '';
beforeAll(async () => {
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
});
afterAll(() => standin?.kill());
const freshToken = async (): Promise<string> => (await run(process.execPath, [`${ROOT}scripts/google-standin-check.mjs`, '--token', SB])).stdout.trim();
const control = async (path: string, body?: unknown) =>
  (await fetch(`${SB}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

const env = { ...process.env };
let TOKEN = '';
beforeEach(async () => {
  process.env.ACE_STORE = 'memory';
  process.env.ACE_ASSISTANT = 'stub';
  process.env.ACE_DEV_TOKEN = 'dev';
  process.env.ACE_GMAIL_BASE = SB;
  await control('/__reset', {});
  TOKEN = await freshToken();
});
afterEach(() => {
  process.env = { ...env };
});

/* ---- the mocked phone ---- */

let seq = 0;
const reasoning = () => ({ id: `rs_${++seq}`, type: 'reasoning', summary: [], encrypted_content: `enc-${seq}` });
const fc = (name: string, args: Record<string, unknown>, callId = `call_${++seq}`) => ({
  id: `fc_${++seq}`,
  type: 'function_call',
  status: 'completed',
  call_id: callId,
  namespace: 'ace',
  name,
  arguments: JSON.stringify(args),
});
const replyJson = (r: Record<string, unknown>) => JSON.stringify({ headline: null, lines: [], rows: [], buttons: [], cite_item_ids: [], ...r });
const message = (text: string) => ({ id: `msg_${++seq}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
const completed = (output: unknown[]) =>
  JSON.stringify({ type: 'response.completed', response: { id: `resp_${++seq}`, object: 'response', status: 'completed', model: 'gpt-6.2-sol', output, usage: { input_tokens: 10, output_tokens: 2 } } });
const ev = (event: string): RelayContinueRequest['result'] => ({ status: 'event', event });
const calls = (...items: unknown[]) => ev(completed([reasoning(), ...items]));
const final = (r: Record<string, unknown>) => ev(completed([reasoning(), message(replyJson(r))]));
const nullButton = { reply_text: null, op: null, item_id: null, screen: null };

const dataDesk = (): DeskReader => ({
  overview: async () => ({ counts: { projects: 4 } }) as never,
  project: async () => ({ project: { name: 'Banyan Residences' } }) as never,
});

async function setup(o: { mail?: MailAccess; desk?: () => DeskReader } = {}) {
  const store = createMemoryStore();
  await seedDesign(store);
  const domain = createDomain(store);
  const deps: RelayDeps = { store: () => store, domain: () => domain, desk: o.desk, realNow: () => 1_000_000, secret: () => SECRET, cap: () => 300, ...(o.mail ? { mail: o.mail } : {}) };
  const start = (text: string, token: string | null = TOKEN) => startTurn(U, { text }, NOW, deps, token);
  const next = (step: Step, result: RelayContinueRequest['result'], token: string | null = TOKEN) => {
    if (step.done) throw new Error('turn already done');
    return continueTurn(U, { turn: step.turn, request_body: step.request_body, result }, NOW, deps, token);
  };
  return { store, start, next };
}

const bodyText = (s: Step) => {
  if (s.done) throw new Error('done');
  return s.request_body;
};
const body = (s: Step) => JSON.parse(bodyText(s)) as { input: Record<string, unknown>[] };
const outputs = (s: Step) =>
  Object.fromEntries(
    body(s)
      .input.filter((i) => i.type === 'function_call_output')
      .map((i) => [i.call_id as string, JSON.parse(i.output as string) as Record<string, unknown>]),
  );
const doneOf = (s: Step) => {
  if (!s.done) throw new Error('not done');
  return s;
};
const notesOf = (s: Step) => {
  if (s.done) throw new Error('done');
  return openTurn(s.turn, SECRET)!.notes;
};
/** The signed turn's payload as it travels (deflated JSON), read without the secret. */
const payloadText = (s: Step) => {
  if (s.done) throw new Error('done');
  return inflateRawSync(Buffer.from(s.turn.split('.')[1]!, 'base64url')).toString('utf8');
};
const buttonsOf = (blocks: Block[]) => blocks.flatMap((b) => (b.type === 'buttons' ? b.buttons : []));

describe('starting a turn', () => {
  it('with the header: the state says mail: connected; the turn and the body never hold the token', async () => {
    const t = await setup();
    const s1 = await t.start('What mail is waiting?');
    expect(bodyText(s1)).toContain('\\nmail: connected\\n');
    expect(bodyText(s1)).toContain('\\nname: Aasish\\n');
    expect(bodyText(s1)).not.toContain(TOKEN);
    expect(payloadText(s1)).not.toContain(TOKEN);
    expect(payloadText(s1)).not.toContain('ya29.');
    expect(notesOf(s1).mail).toEqual(newMailTurn());
  });

  it('without the header: mail: not connected', async () => {
    const t = await setup();
    expect(bodyText(await t.start('Hello', null))).toContain('\\nmail: not connected\\n');
  });

  it('every request body declares the three mail tools', async () => {
    const t = await setup();
    const tools = (JSON.parse(bodyText(await t.start('Hi'))) as { tools: { tools: { name: string }[] }[] }).tools[0]!.tools.map((x) => x.name);
    expect(tools.slice(-3)).toEqual(['mail_inbox', 'mail_read', 'mail_reply']);
  });
});

describe('mail tools on the relay', () => {
  it('mail_inbox: the result of 4.25; the notes say outside, one call, a source; no address or token anywhere', async () => {
    const t = await setup();
    const s1 = await t.start('What mail is waiting?');
    const s2 = await t.next(s1, calls(fc('mail_inbox', { query: '' }, 'c1')));
    expect(outputs(s2).c1).toEqual(expected.derived.mail_inbox_waiting);
    expect(notesOf(s2).mail).toMatchObject({ outside: true, calls: 1, source: true, card: null, auth: false });
    for (const s of [s1, s2]) {
      for (const a of ADDRESSES) expect(bodyText(s)).not.toContain(a);
      expect(bodyText(s)).not.toContain('@');
      expect(bodyText(s)).not.toContain(TOKEN);
      expect(payloadText(s)).not.toContain(TOKEN);
      expect(payloadText(s)).not.toContain('renderfarm.example');
    }
    const s3 = doneOf(await t.next(s2, final({ lines: ['Three waiting.'] })));
    expect(s3.assistant_message.blocks.at(-1)).toEqual({ type: 'source', text: MAIL_SOURCE });
    expect(s3.mail_error).toBeNull();
    expect(RelayStep.safeParse(s3).success).toBe(true);
  });

  it('the token is not carried between steps: a continue without the header is mail_not_connected', async () => {
    const t = await setup();
    const s1 = await t.start('Read the quote.');
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T1 }, 'c1')), null);
    expect(outputs(s2).c1).toEqual({ error: 'mail_not_connected', message: 'Gmail is not connected. Connect it in Settings.' });
    expect(notesOf(s2).mail.outside).toBe(false);
  });

  it('mail_read t2 on the relay: GSTIN masked, no address in the next body', async () => {
    const t = await setup();
    const s1 = await t.start('Read the invoice mail.');
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T2 }, 'c1')));
    expect(outputs(s2).c1).toEqual(expected.derived.mail_read_t2);
    expect(bodyText(s2)).not.toContain('banyan.example');
  });

  it('mail_reply: the card of messages.mail.json in the stored reply; its inputs in the notes hold no address', async () => {
    const t = await setup();
    const s1 = await t.start('Reply that we confirm.');
    const s2 = await t.next(s1, calls(fc('mail_reply', { thread_id: T1, text: expected.pinned.reply_t1.text }, 'c1')));
    expect(outputs(s2).c1).toMatchObject({ ok: true });
    expect(notesOf(s2).mail.card).toEqual({ threadId: T1, toName: 'Arun Mehta', subject: 'Re: Render farm quote', text: expected.pinned.reply_t1.text, others: 0, send: true });
    expect(payloadText(s2)).not.toContain('@');
    const s3 = doneOf(await t.next(s2, final({ lines: ['Ready. Review it, then send.'] })));
    expect(s3.assistant_message.blocks).toEqual(messages.find((m) => m.id === 'mail-a3')!.blocks);
    const stored = JSON.stringify((await t.store.listMessages(U, { limit: 100 })).messages);
    expect(stored).not.toContain('renderfarm.example');
    expect(stored).not.toContain(TOKEN);
  });

  it('a refused token ends the turn with mail_error "auth"', async () => {
    await control('/__mode', { mode: 'revoked' });
    const t = await setup();
    const s1 = await t.start('What mail is waiting?');
    const s2 = await t.next(s1, calls(fc('mail_inbox', { query: '' }, 'c1')));
    expect(outputs(s2).c1).toMatchObject({ error: 'mail_auth' });
    expect(notesOf(s2).mail.auth).toBe(true);
    const s3 = doneOf(await t.next(s2, final({ lines: ['Gmail is disconnected.'] })));
    expect(s3.mail_error).toBe('auth');
    expect(s3.assistant_message.blocks.some((b) => b.type === 'source')).toBe(false);
  });

  it('a turn with no mail ends with mail_error null', async () => {
    const t = await setup();
    const s1 = await t.start('Anything?');
    expect(doneOf(await t.next(s1, final({ lines: ['Nothing.'] }))).mail_error).toBeNull();
  });

  it('a failed step after a refused token still reports mail_error "auth"', async () => {
    await control('/__mode', { mode: 'revoked' });
    const t = await setup();
    const s1 = await t.start('Mail?');
    const s2 = await t.next(s1, calls(fc('mail_inbox', { query: '' }, 'c1')));
    const s3 = doneOf(await t.next(s2, { status: 'transport', http_status: null, code: 'stream_cut' }));
    expect(s3.relay_error).toBe('failed');
    expect(s3.mail_error).toBe('auth');
  });
});

describe('the fence across steps (rule 7: the notes carry it)', () => {
  it('rule 2: a change in a later step of an outside turn is outside_turn', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start("Read Meera's mail.");
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T3 }, 'c1')));
    const s3 = await t.next(s2, calls(fc('close_item', { item_id: 'item-site-photos', outcome: 'dropped' }, 'c2'), fc('day_changed', { keep_item_id: 'item-client-invoice' }, 'c3')));
    expect(outputs(s3).c2).toMatchObject({ error: 'outside_turn' });
    expect(outputs(s3).c3).toMatchObject({ error: 'outside_turn' });
    expect((await t.store.getItem(U, 'item-site-photos'))?.status).toBe('open');
  });

  it('rule 1: mail after desk data in an earlier step is desk_turn', async () => {
    const t = await setup({ mail: evalMail, desk: dataDesk });
    const s1 = await t.start('Desk then mail.');
    const s2 = await t.next(s1, calls(fc('desk_overview', {}, 'c1')));
    const s3 = await t.next(s2, calls(fc('mail_inbox', { query: '' }, 'c2')));
    expect(outputs(s3).c2).toMatchObject({ error: 'desk_turn' });
  });

  it('rule 3: the seventh add_item of an outside turn, across steps, is too_many', async () => {
    const t = await setup({ mail: evalMail });
    const add = (i: number) => fc('add_item', { kind: 'do', title: `From mail ${i}`, short_title: null, person_name: null, due_date: null, est_minutes: null, window_label: null, day: null }, `a${i}`);
    const s1 = await t.start('File it all.');
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T1 }, 'r')));
    const s3 = await t.next(s2, calls(add(1), add(2), add(3), add(4)));
    const s4 = await t.next(s3, calls(add(5), add(6), add(7)));
    expect(outputs(s4).a6).toMatchObject({ item: expect.anything() });
    expect(outputs(s4).a7).toMatchObject({ error: 'too_many' });
    expect(notesOf(s4).mail.adds).toBe(6);
    expect(notesOf(s4).mail.filed).toHaveLength(6);
  });

  it('rule 4: the fifth mail call across steps is too_many', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start('Read everything.');
    const s2 = await t.next(s1, calls(fc('mail_inbox', { query: '' }, 'a'), fc('mail_read', { thread_id: T1 }, 'b')));
    const s3 = await t.next(s2, calls(fc('mail_read', { thread_id: T2 }, 'c'), fc('mail_read', { thread_id: T3 }, 'd'), fc('mail_read', { thread_id: T1 }, 'e')));
    expect(outputs(s3).d).toMatchObject({ id: T3 });
    expect(outputs(s3).e).toMatchObject({ error: 'too_many' });
    expect(notesOf(s3).mail.calls).toBe(4);
  });

  it('rule 4: a second card in a later step is too_many; the stored reply has one card', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start('Reply to both.');
    const s2 = await t.next(s1, calls(fc('mail_reply', { thread_id: T1, text: 'Confirmed.' }, 'a')));
    const s3 = await t.next(s2, calls(fc('mail_reply', { thread_id: T3, text: 'Thursday works.' }, 'b')));
    expect(outputs(s3).b).toMatchObject({ error: 'too_many' });
    const s4 = doneOf(await t.next(s3, final({ lines: ['Ready. Review it, then send.'] })));
    const mailButtons = buttonsOf(s4.assistant_message.blocks).filter((b) => b.action.type === 'mail_reply');
    expect(mailButtons).toHaveLength(1);
    expect(mailButtons[0]!.action).toMatchObject({ thread_id: T1 });
  });

  it('rule 5: in one relayed answer the mail read runs before a change written first', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start('Drop it and read.');
    const s2 = await t.next(s1, calls(fc('close_item', { item_id: 'item-site-photos', outcome: 'dropped' }, 'a'), fc('mail_read', { thread_id: T3 }, 'b')));
    expect(outputs(s2).a).toMatchObject({ error: 'outside_turn' });
    expect(outputs(s2).b).toMatchObject({ id: T3 });
    // results go back in the answer's order
    expect(body(s2).input.filter((i) => i.type === 'function_call_output').map((i) => i.call_id)).toEqual(['a', 'b']);
  });

  it('rule 6: the filed ids ride in the notes; at the end the op button on a filed item stays, a reply button goes', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start('Read the quote and file it.');
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T1 }, 'r')));
    const s3 = await t.next(s2, calls(fc('add_item', { kind: 'decide', title: 'Render farm quote', short_title: null, person_name: null, due_date: null, est_minutes: null, window_label: null, day: null }, 'a')));
    const id = (outputs(s3).a as { item: { id: string } }).item.id;
    expect(notesOf(s3).mail.filed).toEqual([id]);
    const s4 = doneOf(
      await t.next(
        s3,
        final({
          lines: ['Filed.'],
          buttons: [
            { ...nullButton, label: 'Yes', style: 'primary', kind: 'op', op: 'decide_yes', item_id: id },
            { ...nullButton, label: 'Old one', style: 'outline', kind: 'op', op: 'drop', item_id: 'item-site-photos' },
            { ...nullButton, label: 'Later', style: 'outline', kind: 'reply', reply_text: 'later' },
          ],
        }),
      ),
    );
    expect(buttonsOf(s4.assistant_message.blocks).map((b) => b.label)).toEqual(['Yes']);
  });

  it('the notes are signed: a turn whose mail notes were changed is refused', async () => {
    const t = await setup({ mail: evalMail });
    const s1 = await t.start('Read.');
    const s2 = await t.next(s1, calls(fc('mail_read', { thread_id: T1 }, 'r')));
    if (s2.done) throw new Error('done');
    const p = openTurn(s2.turn, SECRET)!;
    const forged = signTurn({ ...p, notes: { ...p.notes, mail: { ...p.notes.mail, outside: false } } }, Buffer.alloc(32, 1));
    await expect(continueTurn(U, { turn: forged, request_body: s2.request_body, result: final({ lines: ['x'] }) }, NOW, { store: () => t.store, secret: () => SECRET, realNow: () => 1_000_000 })).rejects.toThrow('That turn is not valid.');
  });

  it('a Gmail failure on the relay keeps its code (mail_cannot_reply) and draws no card', async () => {
    const t = await setup({ mail: { ...evalMail, resolve: async () => Promise.reject(new MailError('mail_cannot_reply')) } });
    const s1 = await t.start('Reply.');
    const s2 = await t.next(s1, calls(fc('mail_reply', { thread_id: T1, text: 'x' }, 'a')));
    expect(outputs(s2).a).toEqual({ error: 'mail_cannot_reply', message: 'That mail cannot be answered from ACE. Open it in Gmail.' });
    const s3 = doneOf(await t.next(s2, final({ lines: ['That mail cannot be answered from ACE. Open it in Gmail.'] })));
    expect(buttonsOf(s3.assistant_message.blocks)).toEqual([]);
  });
});

describe('through the routes, with x-ace-mail', () => {
  const post = (path: string, payload: unknown, mail: string | null) =>
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { authorization: 'Bearer dev', 'content-type': 'application/json', 'x-ace-now': DEMO_NOW, ...(mail ? { 'x-ace-mail': mail } : {}) },
      body: JSON.stringify(payload),
    });

  beforeEach(async () => {
    expect((await reset(post('/api/dev/reset', { seed: 'design' }, null))).status).toBe(200);
  });

  it('start reads the header (mail: connected); continue reads it again and runs mail_inbox; no answer holds the token', async () => {
    const r1 = await startRoute(post('/api/assistant/turn', { text: 'What mail is waiting?' }, TOKEN));
    const raw1 = await r1.text();
    const s1 = JSON.parse(raw1);
    expect(s1.request_body).toContain('\\nmail: connected\\n');
    expect(raw1).not.toContain(TOKEN);
    const r2 = await nextRoute(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: s1.request_body, result: calls(fc('mail_inbox', { query: '' }, 'c1')) }, TOKEN));
    const raw2 = await r2.text();
    expect(r2.status).toBe(200);
    expect(raw2).not.toContain(TOKEN);
    const s2 = JSON.parse(raw2);
    const out = JSON.parse(JSON.parse(s2.request_body).input.find((i: { type: string }) => i.type === 'function_call_output').output);
    expect(out.threads.map((x: { id: string }) => x.id)).toEqual(expected.pinned.mail_inbox_waiting.order);
    expect(s2.request_body).not.toContain('@');
    const r3 = await nextRoute(post('/api/assistant/turn/continue', { turn: s2.turn, request_body: s2.request_body, result: final({ lines: ['Three waiting.'] }) }, TOKEN));
    const s3 = await r3.json();
    expect(s3.done).toBe(true);
    expect(s3.mail_error).toBeNull();
    expect(s3.assistant_message.blocks.at(-1)).toEqual({ type: 'source', text: MAIL_SOURCE });
    const stored = JSON.stringify((await getStore().listMessages(U, { limit: 100 })).messages);
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain('renderfarm.example');
  });

  it('a continue request without the header gets mail_not_connected', async () => {
    const s1 = await (await startRoute(post('/api/assistant/turn', { text: 'Mail?' }, TOKEN))).json();
    const s2 = await (await nextRoute(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: s1.request_body, result: calls(fc('mail_inbox', { query: '' }, 'c1')) }, null))).json();
    const out = JSON.parse(JSON.parse(s2.request_body).input.find((i: { type: string }) => i.type === 'function_call_output').output);
    expect(out.error).toBe('mail_not_connected');
  });

  it('the stand-in saw reads only: no draft, no send, nothing forbidden', async () => {
    const s1 = await (await startRoute(post('/api/assistant/turn', { text: 'Reply.' }, TOKEN))).json();
    await nextRoute(post('/api/assistant/turn/continue', { turn: s1.turn, request_body: s1.request_body, result: calls(fc('mail_reply', { thread_id: T1, text: 'Ok.' }, 'c1')) }, TOKEN));
    expect(await control('/__log')).toMatchObject({ drafts: 0, sends: 0, sent: 0, direct_sends: 0, forbidden_calls: 0, bad_requests: 0, token_in_url: 0 });
  });
});
