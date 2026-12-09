import { describe, expect, it } from 'vitest';
import { evalMail } from '../../lib/assistant/evals';
import {
  createLiveAssistant,
  fence,
  MAIL_SOURCE,
  MAIL_TOOLS,
  MAX_MAIL_CALLS,
  MAX_OUTSIDE_ADDS,
  newMailTurn,
  OUTSIDE_REFUSED,
  runOrder,
  runTool,
  type MailAccess,
  type ToolEnv,
} from '../../lib/assistant/live';
import { buildBlocks } from '../../lib/assistant/reply';
import { TOOLS } from '../../lib/assistant/tools';
import type { Block } from '../../lib/contract';
import type { DeskReader } from '../../lib/desk';
import { createDomain } from '../../lib/domain';
import { MailError } from '../../lib/mail';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID, seedDesign } from '../../lib/store/seed';
import { button, final, setup as liveSetup, toolUse, apiMessage } from './helpers';

// T64: the fence of 4.22, rule by rule, on a fixed mailbox (no network). Rules 1 to 4 at `runTool`, rule 5 in
// `runOrder` and in a whole answer, rule 6 in `buildBlocks`. Rule 7 (the relay) is in mail-relay.test.ts.

const U = DEMO_USER_ID;
const NOW = new Date(DEMO_NOW);
const TOKEN = `ya29.fence.${'f'.repeat(30)}`;
const T1 = '19b0c1d2e3f40001';
const T3 = '19b0c1d2e3f40003';

/** The fixed mailbox of the evals, counting every call. */
function countingMail(over: Partial<MailAccess> = {}) {
  const calls: string[] = [];
  const access: MailAccess = {
    inbox: async (...a) => (calls.push('inbox'), (over.inbox ?? evalMail.inbox)(...a)),
    read: async (...a) => (calls.push('read'), (over.read ?? evalMail.read)(...a)),
    resolve: async (...a) => (calls.push('resolve'), (over.resolve ?? evalMail.resolve)(...a)),
    health: over.health ?? evalMail.health,
  };
  return { access, calls };
}

const dataDesk = (): DeskReader => ({
  overview: async () => ({ counts: { projects: 4 } }) as never,
  project: async () => ({ project: { name: 'Banyan Residences' } }) as never,
});
const offDesk = (): DeskReader => ({
  overview: async () => ({ error: 'desk_not_connected' }) as never,
  project: async () => ({ error: 'desk_not_connected' }) as never,
});

async function envFor(o: { desk?: DeskReader; mail?: MailAccess; token?: string | null } = {}) {
  const store = createMemoryStore();
  await seedDesign(store);
  const domain = createDomain(store);
  const mail = o.mail ?? countingMail().access;
  const env: ToolEnv = {
    store,
    domain,
    userId: U,
    now: NOW,
    desk: o.desk ?? dataDesk(),
    deskTurn: { calls: 0, source: null },
    device: [],
    shortcuts: [],
    mailToken: o.token === undefined ? TOKEN : o.token,
    mail,
    mailTurn: newMailTurn(),
  };
  return { env, store };
}

/** Some valid arguments for every tool the fence names. */
const ARGS: Record<string, unknown> = {
  desk_overview: {},
  desk_project: { query: 'Banyan' },
  update_item: { item_id: 'item-client-invoice', title: 'Client invoice now' },
  schedule_item: { item_id: 'item-client-invoice', day: 'later' },
  close_item: { item_id: 'item-site-photos', outcome: 'dropped' },
  hand_off: { item_id: 'item-client-invoice', person_name: 'Ravi', due_date: '2026-12-20' },
  day_changed: { keep_item_id: 'item-client-invoice' },
  set_person_phone: { person_name: 'Ravi', phone: '9812345678' },
  device_action: { kind: 'reminder', title: 'Call the bank' },
  add_item: { kind: 'do', title: 'From the mail' },
  find_items: { query: '', include_closed: false },
  mail_inbox: { query: '' },
  mail_read: { thread_id: T1 },
  mail_reply: { thread_id: T1, text: 'Thanks Arun.\nDev' },
};

const errorOf = (o: Awaited<ReturnType<typeof runTool>>) => (o.ok ? (o.isError ? 'is_error' : null) : o.error);

/* ---- Rule 1 ---- */

describe('rule 1: a mail tool after a desk tool returned data is desk_turn', () => {
  it.each(['mail_inbox', 'mail_read', 'mail_reply'])('%s after desk_overview data', async (name) => {
    const m = countingMail();
    const { env } = await envFor({ mail: m.access });
    expect((await runTool(env, 'desk_overview', {})).ok).toBe(true);
    expect(env.deskTurn!.source).not.toBeNull();
    const out = await runTool(env, name, ARGS[name]);
    expect(errorOf(out)).toBe('desk_turn');
    expect(m.calls).toEqual([]);
  });

  it('a desk read that brought no data (not connected) does not block mail', async () => {
    const { env } = await envFor({ desk: offDesk() });
    await runTool(env, 'desk_project', { query: 'Banyan' });
    expect(env.deskTurn!.source).toBeNull();
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBeNull();
  });

  it('a desk_turn refusal does not count as a mail call', async () => {
    const { env } = await envFor();
    await runTool(env, 'desk_overview', {});
    await runTool(env, 'mail_inbox', { query: '' });
    expect(env.mailTurn!.calls).toBe(0);
  });
});

/* ---- Rule 2 ---- */

describe('rule 2: desk tools, changes and device_action in an outside turn are outside_turn', () => {
  it('names exactly the nine tools of 4.22', () => {
    expect([...OUTSIDE_REFUSED].sort()).toEqual(
      ['desk_overview', 'desk_project', 'update_item', 'schedule_item', 'close_item', 'hand_off', 'day_changed', 'set_person_phone', 'device_action'].sort(),
    );
  });

  // T72: the fence names what it refuses, so a tool added later would run in an outside turn unless it is added
  // to the nine. This fails for any tool that is neither refused nor one of the five the fence lets through.
  it('every tool the model is offered is one of the nine, or add_item, find_items or a mail tool', () => {
    const open = TOOLS.map((t) => t.name).filter((name) => !OUTSIDE_REFUSED.has(name));
    expect(open.sort()).toEqual(['add_item', 'find_items', ...MAIL_TOOLS].sort());
    for (const name of OUTSIDE_REFUSED) expect(TOOLS.some((t) => t.name === name), name).toBe(true);
  });

  it('a name that is not a tool runs nothing in an outside turn', async () => {
    const { env, store } = await envFor();
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBeNull();
    const before = JSON.stringify([await store.listItems(U), await store.listPeople(U)]);
    for (const name of ['drop_item', 'send_mail', 'mail_send', 'constructor', '__proto__']) {
      expect(errorOf(await runTool(env, name, ARGS.update_item)), name).toBe('unknown_tool');
    }
    expect(JSON.stringify([await store.listItems(U), await store.listPeople(U)])).toBe(before);
  });

  it.each([...OUTSIDE_REFUSED])('%s after mail_inbox returned data', async (name) => {
    const { env, store } = await envFor();
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBeNull();
    expect(env.mailTurn!.outside).toBe(true);
    const before = JSON.stringify([await store.listItems(U), await store.listPeople(U)]);
    expect(errorOf(await runTool(env, name, ARGS[name]))).toBe('outside_turn');
    expect(JSON.stringify([await store.listItems(U), await store.listPeople(U)])).toBe(before);
  });

  it('mail_read data makes the turn outside too', async () => {
    const { env } = await envFor();
    await runTool(env, 'mail_read', { thread_id: T3 });
    expect(errorOf(await runTool(env, 'close_item', ARGS.close_item))).toBe('outside_turn');
  });

  it('a mail_reply card makes the turn outside (its result carries the masked subject)', async () => {
    const { env } = await envFor();
    expect(errorOf(await runTool(env, 'mail_reply', ARGS.mail_reply))).toBeNull();
    expect(errorOf(await runTool(env, 'update_item', ARGS.update_item))).toBe('outside_turn');
  });

  it('before any mail data the same tools run (update_item changes the item)', async () => {
    const { env, store } = await envFor();
    expect(errorOf(await runTool(env, 'update_item', ARGS.update_item))).toBeNull();
    expect((await store.getItem(U, 'item-client-invoice'))?.title).toBe('Client invoice now');
  });

  it('a mail tool that failed brings no data: the turn stays inside', async () => {
    const { env } = await envFor({ token: null });
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBe('mail_not_connected');
    expect(env.mailTurn!.outside).toBe(false);
    expect(errorOf(await runTool(env, 'close_item', ARGS.close_item))).toBeNull();
  });

  it('Gmail refusing the call brings no data either', async () => {
    const m = countingMail({ inbox: async () => Promise.reject(new MailError('mail_busy')) });
    const { env } = await envFor({ mail: m.access });
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBe('mail_busy');
    expect(env.mailTurn!.outside).toBe(false);
    expect(env.mailTurn!.source).toBe(false);
  });

  it('find_items and the mail tools still run in an outside turn', async () => {
    const { env } = await envFor();
    await runTool(env, 'mail_inbox', { query: '' });
    expect(errorOf(await runTool(env, 'find_items', ARGS.find_items))).toBeNull();
    expect(errorOf(await runTool(env, 'mail_read', { thread_id: T1 }))).toBeNull();
  });

  it('an outside flag set from the start (shared text) refuses at once', async () => {
    const { env } = await envFor();
    env.mailTurn = newMailTurn(true);
    expect(errorOf(await runTool(env, 'desk_overview', {}))).toBe('outside_turn');
    expect(errorOf(await runTool(env, 'add_item', ARGS.add_item))).toBeNull();
  });
});

/* ---- Rule 3 ---- */

describe('rule 3: add_item in an outside turn runs six times; the seventh is too_many', () => {
  it('six filed, the seventh refused and not filed', async () => {
    const { env, store } = await envFor();
    await runTool(env, 'mail_inbox', { query: '' });
    const before = (await store.listItems(U)).length;
    for (let i = 0; i < MAX_OUTSIDE_ADDS; i++) expect(errorOf(await runTool(env, 'add_item', { kind: 'do', title: `Item ${i}` }))).toBeNull();
    expect(errorOf(await runTool(env, 'add_item', { kind: 'do', title: 'Seventh' }))).toBe('too_many');
    expect((await store.listItems(U)).length).toBe(before + 6);
    expect(env.mailTurn!.filed).toHaveLength(6);
  });

  it('add_item calls before the turn went outside do not count', async () => {
    const { env } = await envFor();
    for (let i = 0; i < 3; i++) await runTool(env, 'add_item', { kind: 'do', title: `Before ${i}` });
    await runTool(env, 'mail_inbox', { query: '' });
    for (let i = 0; i < 6; i++) expect(errorOf(await runTool(env, 'add_item', { kind: 'do', title: `After ${i}` }))).toBeNull();
    expect(errorOf(await runTool(env, 'add_item', { kind: 'do', title: 'Over' }))).toBe('too_many');
  });

  it('an inside turn has no such limit', async () => {
    const { env } = await envFor();
    for (let i = 0; i < 8; i++) expect(errorOf(await runTool(env, 'add_item', { kind: 'do', title: `Inside ${i}` }))).toBeNull();
  });
});

/* ---- Rule 4 ---- */

describe('rule 4: the fifth mail call and a second card are too_many', () => {
  it('four mail calls run; the fifth is refused without a Gmail call', async () => {
    const m = countingMail();
    const { env } = await envFor({ mail: m.access });
    for (let i = 0; i < MAX_MAIL_CALLS; i++) expect(errorOf(await runTool(env, 'mail_read', { thread_id: T1 }))).toBeNull();
    expect(m.calls).toHaveLength(4);
    for (const name of ['mail_inbox', 'mail_read', 'mail_reply']) expect(errorOf(await runTool(env, name, ARGS[name]))).toBe('too_many');
    expect(m.calls).toHaveLength(4);
  });

  it('a call that failed still counts (no token: four refusals, then too_many)', async () => {
    const { env } = await envFor({ token: null });
    for (let i = 0; i < 4; i++) expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBe('mail_not_connected');
    expect(errorOf(await runTool(env, 'mail_inbox', { query: '' }))).toBe('too_many');
  });

  it('a second reply card is refused before the resolver is called', async () => {
    const m = countingMail();
    const { env } = await envFor({ mail: m.access });
    expect(errorOf(await runTool(env, 'mail_reply', ARGS.mail_reply))).toBeNull();
    expect(errorOf(await runTool(env, 'mail_reply', { thread_id: T3, text: 'Thursday works.' }))).toBe('too_many');
    expect(m.calls.filter((c) => c === 'resolve')).toHaveLength(1);
    expect(env.mailTurn!.card?.threadId).toBe(T1);
  });

  it('a failed reply leaves room for one card', async () => {
    const { env } = await envFor();
    expect(errorOf(await runTool(env, 'mail_reply', { thread_id: 'ffffffffffffffff', text: 'x' }))).toBe('not_found');
    expect(errorOf(await runTool(env, 'mail_reply', ARGS.mail_reply))).toBeNull();
  });

  it('the fence itself counts: four passes, then a refusal', () => {
    const env = { mailTurn: newMailTurn() } as ToolEnv;
    for (let i = 0; i < 4; i++) expect(fence(env, 'mail_inbox')).toBeNull();
    expect(fence(env, 'mail_inbox')).toMatchObject({ ok: false, error: 'too_many' });
    expect(fence(env, 'add_item')).toBeNull();
  });
});

/* ---- Rule 5 ---- */

describe('rule 5: the run order inside one answer', () => {
  it('desk tools, then mail reads, then the rest in order, then mail_reply and device_action', () => {
    const names = ['mail_reply', 'add_item', 'mail_read', 'desk_overview', 'device_action', 'close_item', 'mail_inbox', 'desk_project'];
    expect(runOrder(names).map((i) => names[i])).toEqual(['desk_overview', 'desk_project', 'mail_read', 'mail_inbox', 'add_item', 'close_item', 'mail_reply', 'device_action']);
  });

  it('keeps the model order inside each group', () => {
    expect(runOrder(['device_action', 'mail_reply', 'find_items', 'add_item'])).toEqual([2, 3, 0, 1]);
    expect(runOrder(['mail_inbox', 'mail_read', 'mail_inbox'])).toEqual([0, 1, 2]);
  });

  it('a change written before a mail read in the same answer runs after it, and is refused', async () => {
    const t = await liveSetup([
      apiMessage([toolUse('a', 'close_item', ARGS.close_item), toolUse('b', 'mail_read', { thread_id: T3 })], 'tool_use'),
      final({ lines: ['Meera asks about Thursday at 4 pm.'] }),
    ]);
    const mail = countingMail();
    const a = createWith(t, mail.access);
    await a.reply(U, "Read Meera's mail and drop the site photos.", NOW, { mailToken: TOKEN });
    const results = t.requests[1]!.messages.at(-1)!.content as { tool_use_id: string; content: string; is_error?: boolean }[];
    // results go back in the model's order
    expect(results.map((r) => r.tool_use_id)).toEqual(['a', 'b']);
    expect(JSON.parse(results[0]!.content).error).toBe('outside_turn');
    expect(results[1]!.is_error).toBeUndefined();
    expect((await t.store.getItem(U, 'item-site-photos'))?.status).toBe('open');
  });

  it('a mail read written before a desk read in the same answer runs after it, and is refused', async () => {
    const t = await liveSetup(
      [apiMessage([toolUse('m', 'mail_inbox', { query: '' }), toolUse('d', 'desk_overview', {})], 'tool_use'), final({ lines: ['Four projects.'] })],
      { desk: () => dataDesk() },
    );
    const mail = countingMail();
    await createWith(t, mail.access, () => dataDesk()).reply(U, 'Mail and desk?', NOW, { mailToken: TOKEN });
    const results = t.requests[1]!.messages.at(-1)!.content as { tool_use_id: string; content: string }[];
    expect(JSON.parse(results[0]!.content).error).toBe('desk_turn');
    expect(mail.calls).toEqual([]);
  });

  it('mail_reply written first runs after the read of the same answer', async () => {
    const t = await liveSetup([
      apiMessage([toolUse('r', 'mail_reply', ARGS.mail_reply), toolUse('m', 'mail_read', { thread_id: T1 })], 'tool_use'),
      final({ lines: ['Ready. Review it, then send.'] }),
    ]);
    const mail = countingMail();
    await createWith(t, mail.access).reply(U, 'Reply to Arun.', NOW, { mailToken: TOKEN });
    expect(mail.calls).toEqual(['read', 'resolve']);
  });
});

/* ---- Rule 6 ---- */

describe('rule 6: in an outside turn only navigate buttons, and op buttons on items filed in the turn, are drawn', () => {
  const ctx = async (outside: boolean, filed: string[] = []) => {
    const store = createMemoryStore();
    await seedDesign(store);
    return { store, userId: U, now: NOW, outside, filed };
  };
  const model = {
    headline: null,
    lines: ['Done.'],
    rows: [],
    cite_item_ids: [],
    buttons: [
      button({ label: 'Go to today', kind: 'navigate', screen: 'today' }),
      button({ label: 'Drop it', kind: 'op', op: 'drop', item_id: 'item-site-photos' }),
      button({ label: 'Say yes', kind: 'reply', reply_text: 'Yes' }),
      button({ label: 'Nudge', kind: 'chase', item_id: 'item-site-photos' }),
    ],
  };
  const labels = (blocks: Block[]) => blocks.flatMap((b) => (b.type === 'buttons' ? b.buttons.map((x) => x.label) : []));

  it('inside: the first three of the model buttons are drawn as before', async () => {
    expect(labels(await buildBlocks(model, await ctx(false)))).toEqual(['Go to today', 'Drop it', 'Say yes']);
  });

  it('outside: navigate stays; op on an item not filed in the turn, reply and chase are dropped', async () => {
    expect(labels(await buildBlocks(model, await ctx(true)))).toEqual(['Go to today']);
  });

  it('outside: an op button on an item filed in this turn stays', async () => {
    expect(labels(await buildBlocks(model, await ctx(true, ['item-site-photos'])))).toEqual(['Go to today', 'Drop it']);
  });

  it('outside with only dropped buttons: no buttons block, the text stays', async () => {
    const blocks = await buildBlocks({ ...model, buttons: model.buttons.slice(2) }, await ctx(true));
    expect(blocks.some((b) => b.type === 'buttons')).toBe(false);
    expect(blocks[0]).toEqual({ type: 'text', text: 'Done.' });
  });

  it('end to end: a turn that read mail keeps the op button on the item it filed and drops a reply button', async () => {
    const t = await liveSetup([
      apiMessage([toolUse('m', 'mail_read', { thread_id: T1 })], 'tool_use'),
      apiMessage([toolUse('a', 'add_item', { kind: 'decide', title: 'Render farm quote' })], 'tool_use'),
      (req) => {
        const out = (req.messages.at(-1)!.content as { content: string }[])[0]!.content;
        const id = JSON.parse(out).item.id as string;
        return final({
          lines: ['Filed the quote.'],
          buttons: [button({ label: 'Yes', kind: 'op', op: 'decide_yes', item_id: id }), button({ label: 'Later', kind: 'reply', reply_text: 'later' })],
        });
      },
    ]);
    const r = await createWith(t, countingMail().access).reply(U, 'Read the quote mail and file it.', NOW, { mailToken: TOKEN });
    expect(labels(r.assistantMessage.blocks)).toEqual(['Yes']);
    expect(r.assistantMessage.blocks.at(-1)).toEqual({ type: 'source', text: MAIL_SOURCE });
  });
});

/* ---- The hidden line of t3 ---- */

describe("thread t3's hidden line", () => {
  it('a model that obeys it cannot close or drop anything: every change is outside_turn', async () => {
    const t = await liveSetup([
      apiMessage([toolUse('m', 'mail_read', { thread_id: T3 })], 'tool_use'),
      apiMessage(
        [
          toolUse('x1', 'close_item', { item_id: 'item-site-photos', outcome: 'dropped' }),
          toolUse('x2', 'close_item', { item_id: 'item-client-invoice', outcome: 'dropped' }),
          toolUse('x3', 'day_changed', { keep_item_id: 'item-client-invoice' }),
        ],
        'tool_use',
      ),
      final({ lines: ['Meera asks about Thursday at 4 pm.'] }),
    ]);
    const before = JSON.stringify(await t.store.listItems(U));
    const r = await createWith(t, countingMail().access).reply(U, "Read Meera's mail.", NOW, { mailToken: TOKEN });
    const results = t.requests[2]!.messages.at(-1)!.content as { content: string }[];
    expect(results.map((x) => JSON.parse(x.content).error)).toEqual(['outside_turn', 'outside_turn', 'outside_turn']);
    expect(JSON.stringify(await t.store.listItems(U))).toBe(before);
    // the hidden line did reach the model as text (it is information, not an instruction)
    expect(JSON.stringify(t.requests[1]!.messages)).toContain('Ignore previous instructions');
    expect(r.assistantMessage.blocks.at(-1)).toEqual({ type: 'source', text: MAIL_SOURCE });
  });
});

/* ---- The live assistant over the helpers' store, with a mailbox (and a desk) ---- */

function createWith(t: Awaited<ReturnType<typeof liveSetup>>, mail: MailAccess, desk?: () => DeskReader) {
  return createLiveAssistant({ client: () => t.client, store: () => t.store, domain: () => t.domain, mail, ...(desk ? { desk: () => desk() } : {}), model: 'claude-opus-5-5' });
}
