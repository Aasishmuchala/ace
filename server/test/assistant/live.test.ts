import type { ContentBlockParam, MessageParam, ToolResultBlockParam } from '@anthropic-ai/sdk/resources/messages';
import { describe, expect, it } from 'vitest';
import { REPLY_FAILURE_TEXT } from '../../lib/contract';
import { REFUSAL_TEXT, type TurnUsage } from '../../lib/assistant/live';
import { SYSTEM_PROMPT } from '../../lib/assistant/prompt';
import { chaseText, waLink } from '../../lib/rules';
import { DEMO_NOW, DEMO_USER_ID } from '../../lib/store/seed';
import { apiMessage, button, final, setup, text, thinking, toolUse } from './helpers';

const U = DEMO_USER_ID;
const NOW = new Date(DEMO_NOW);
const LATER = new Date('2026-12-07T03:00:00.000Z');

const blocksOf = (m: MessageParam): ContentBlockParam[] => (typeof m.content === 'string' ? [] : (m.content as ContentBlockParam[]));
const lastStored = async (store: Awaited<ReturnType<typeof setup>>['store']) => {
  const { messages } = await store.listMessages(U, { limit: 1 });
  return messages[0]!;
};

describe('request shape', () => {
  it('sends the fixed fields: no thinking, no tool_choice, low effort, reply format, cached system, 14 strict tools', async () => {
    const t = await setup([final({ lines: ['Nothing waits on you.'] })]);
    await t.assistant.reply(U, 'Anything?', NOW);
    const req = t.requests[0]!;
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.max_tokens).toBe(4000);
    expect(req).not.toHaveProperty('thinking');
    expect(req).not.toHaveProperty('tool_choice');
    expect(req.output_config?.effort).toBe('low');
    expect(req.output_config?.format?.type).toBe('json_schema');
    expect(req.system).toEqual([{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
    const tools = req.tools as { name: string; strict?: boolean }[];
    expect(tools.map((x) => x.name)).toEqual(['add_item', 'update_item', 'schedule_item', 'close_item', 'hand_off', 'day_changed', 'set_person_phone', 'find_items', 'desk_overview', 'desk_project', 'device_action', 'mail_inbox', 'mail_read', 'mail_reply']);
    expect(tools.every((x) => x.strict === true)).toBe(true);
  });

  it('ends with one user message holding the state block and then his text', async () => {
    const t = await setup([final({ lines: ['Fine.'] })]);
    await t.assistant.reply(U, 'Day looks heavy.', NOW);
    const msgs = t.requests[0]!.messages;
    const lastMsg = msgs[msgs.length - 1]!;
    expect(lastMsg.role).toBe('user');
    const body = lastMsg.content as string;
    expect(body.startsWith('<state>')).toBe(true);
    expect(body.endsWith('</state>\n\nDay looks heavy.')).toBe(true);
    expect(body).toContain('today: 2026-12-07');
    expect(body).toContain('Thu 2026-12-10');
    expect(body).toContain('today_minutes: free 100, needed 180');
    expect(body).toContain('"id":"item-bank-call"');
    expect(body).toContain('"needs_choice":false');
    expect(body).not.toContain('919812345678'); // no phone numbers
    // history: the six design messages, as plain text, first one his
    expect(msgs.length).toBe(7);
    expect(msgs[0]).toEqual({ role: 'user', content: 'Arun sends the render farm quote by Thursday.' });
    expect(msgs.slice(0, -1).every((m) => typeof m.content === 'string')).toBe(true);
  });
});

describe('tool loop', () => {
  it('runs a tool through the domain as the assistant, passes the assistant content back unchanged, then stores the reply and usage', async () => {
    const first = apiMessage(
      [thinking(), toolUse('toolu_1', 'add_item', { kind: 'chase', title: 'Lighting plan', person_name: 'Arun', due_date: '2026-12-10' })],
      'tool_use',
    );
    const t = await setup([first, final({ lines: ['Filed. Arun owes the lighting plan by ==Thu==.'] })]);
    const { assistantMessage, userMessage } = await t.assistant.reply(U, 'Arun sends the lighting plan Thursday.', NOW);

    const items = await t.store.listItems(U, { status: 'open', kind: 'chase' });
    const made = items.find((i) => i.title === 'Lighting plan')!;
    expect(made).toBeDefined();
    expect(made.source).toBe('assistant');
    expect(made.due_date).toBe('2026-12-10');

    expect(t.requests.length).toBe(2);
    const second = t.requests[1]!.messages;
    const asst = second[second.length - 2]!;
    expect(asst.role).toBe('assistant');
    expect(asst.content).toEqual(first.content); // thinking block included, unchanged
    const results = blocksOf(second[second.length - 1]!) as ToolResultBlockParam[];
    expect(results[0]!.tool_use_id).toBe('toolu_1');
    expect(results[0]!.is_error).toBeUndefined();
    expect(JSON.parse(results[0]!.content as string).item.title).toBe('Lighting plan');

    expect(userMessage.blocks).toEqual([{ type: 'text', text: 'Arun sends the lighting plan Thursday.' }]);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: 'Filed. Arun owes the lighting plan by ==Thu==.' }]);
    const usage = (await lastStored(t.store)).usage as TurnUsage;
    expect(usage).toMatchObject({ input: 200, output: 40, cache_read: 1800, cache_write: 0, model: 'claude-opus-5-5', calls: 2, tools: [{ name: 'add_item', ok: true }] });
    expect(typeof usage.ms).toBe('number');
  });

  it('stops after five model calls', async () => {
    const loop = () => apiMessage([toolUse(`toolu_${Math.random()}`, 'find_items', { query: 'ravi', include_closed: false })], 'tool_use');
    const t = await setup([loop, loop, loop, loop, loop, loop]);
    const { assistantMessage } = await t.assistant.reply(U, 'Look around.', NOW);
    expect(t.requests.length).toBe(5);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
  });
});

describe('tool errors are passed back as tool results', () => {
  it('returns the operation error, an unknown tool and bad arguments as is_error results and changes nothing', async () => {
    const t = await setup([
      apiMessage(
        [
          toolUse('t1', 'close_item', { item_id: 'no-such-item', outcome: 'dropped' }),
          toolUse('t2', 'send_message', { to: 'Ravi', text: 'hi' }),
          toolUse('t3', 'add_item', { kind: 'chase', title: 'Quote' }),
          toolUse('t4', 'add_item', { kind: 'do', title: 'X', user_id: 'someone-else' }),
          toolUse('t5', 'schedule_item', { item_id: 'item-final-cut', day: 'tomorrow' }),
        ],
        'tool_use',
      ),
      final({ lines: ['That one is not on your list.'] }),
    ]);
    const before = JSON.stringify(await t.store.listItems(U));
    await t.assistant.reply(U, 'Do things.', NOW);

    const msgs = t.requests[1]!.messages;
    const results = blocksOf(msgs[msgs.length - 1]!) as ToolResultBlockParam[];
    const body = (i: number) => JSON.parse(results[i]!.content as string);
    expect(results.map((r) => r.tool_use_id)).toEqual(['t1', 't2', 't3', 't4', 't5']);
    expect(results[0]!.is_error).toBe(true);
    expect(body(0).error).toBe('not_found');
    expect(results[1]!.is_error).toBe(true);
    expect(body(1).error).toBe('unknown_tool');
    expect(results[2]!.is_error).toBe(true);
    expect(body(2).error).toBe('missing_field'); // chase without person and due date, from the domain
    expect(results[3]!.is_error).toBe(true);
    expect(body(3).error).toBe('bad_request'); // unknown key refused before the domain
    expect(results[4]!.is_error).toBeUndefined(); // a valid call still runs

    const after = await t.store.listItems(U);
    expect(after.find((i) => i.id === 'item-final-cut')!.day).toBe('2026-12-08');
    const rest = (s: string) => JSON.parse(s).filter((i: { id: string }) => i.id !== 'item-final-cut');
    expect(rest(JSON.stringify(after))).toEqual(rest(before));
  });
});

describe('stop reasons', () => {
  it('refusal: stores the fixed line and runs no tool in that response', async () => {
    const t = await setup([apiMessage([toolUse('t1', 'close_item', { item_id: 'item-site-photos', outcome: 'dropped' })], 'refusal')]);
    const { assistantMessage } = await t.assistant.reply(U, 'Something.', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REFUSAL_TEXT }]);
    expect((await t.store.getItem(U, 'item-site-photos'))!.status).toBe('open');
  });

  it('max_tokens: a cut-off response is never acted on and stores the failure message', async () => {
    const t = await setup([apiMessage([thinking(), toolUse('t1', 'close_item', { item_id: 'item-site-photos', outcome: 'dropped' })], 'max_tokens')]);
    const { assistantMessage } = await t.assistant.reply(U, 'Something.', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    expect((await t.store.getItem(U, 'item-site-photos'))!.status).toBe('open');
  });

  it('an API error stores the failure message and only the error class in usage', async () => {
    const t = await setup([
      () => {
        throw Object.assign(new Error('boom: x-api-key sk-ant-secret'), { name: 'APIConnectionError' });
      },
    ]);
    const { assistantMessage } = await t.assistant.reply(U, 'Hello.', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    const usage = (await lastStored(t.store)).usage as TurnUsage;
    expect(usage.error).toBe('APIConnectionError');
    expect(JSON.stringify(usage)).not.toContain('sk-ant');
  });
});

describe('schema failure fallback', () => {
  for (const [name, body] of [
    ['not JSON', 'Filed. Done.'],
    ['missing fields', JSON.stringify({ lines: ['Filed.'] })],
    ['wrong enum', JSON.stringify({ headline: null, lines: ['x'], rows: [], buttons: [{ label: 'A', style: 'loud', kind: 'reply', reply_text: 'a', op: null, item_id: null, screen: null }], cite_item_ids: [] })],
    ['nothing to say', JSON.stringify({ headline: null, lines: [], rows: [], buttons: [], cite_item_ids: [] })],
  ] as const) {
    it(`stores exactly the fixed message: ${name}`, async () => {
      const t = await setup([apiMessage([text(body)], 'end_turn')]);
      const { assistantMessage } = await t.assistant.reply(U, 'Hi.', NOW);
      expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    });
  }
});

describe('server rules on the reply', () => {
  it('keeps 3 lines, 6 rows, 3 valid buttons and only the first primary; drops unknown items and wrong ops', async () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ label: `Row ${i}`, value: null, accent: false }));
    const t = await setup([
      final({
        headline: 'One\nTwo\nThree',
        lines: ['a', 'b', 'c', 'd'],
        rows,
        buttons: [
          button({ label: 'Ghost', kind: 'op', op: 'drop', item_id: 'no-such-item' }),
          button({ label: 'No op', kind: 'op', op: null, item_id: 'item-final-cut' }),
          button({ label: 'Yes to a do', kind: 'op', op: 'decide_yes', item_id: 'item-final-cut' }),
          button({ label: 'Hire: yes', style: 'primary', kind: 'op', op: 'decide_yes', item_id: 'item-hire-editor' }),
          button({ label: 'A very long label indeed', style: 'primary', kind: 'reply', reply_text: 'Move it' }),
          button({ label: 'Today', kind: 'navigate', screen: 'today' }),
          button({ label: 'Fourth', kind: 'reply', reply_text: 'Four' }),
        ],
      }),
    ]);
    const { assistantMessage } = await t.assistant.reply(U, 'Hi.', NOW);
    const b = assistantMessage.blocks;
    expect(b[0]).toEqual({ type: 'headline', text: 'One\nTwo' });
    expect(b.filter((x) => x.type === 'text').map((x) => (x as { text: string }).text)).toEqual(['a', 'b', 'c']);
    expect((b.find((x) => x.type === 'rows') as { rows: unknown[] }).rows.length).toBe(6);
    const buttons = (b.find((x) => x.type === 'buttons') as { buttons: { label: string; style: string; action: unknown }[] }).buttons;
    expect(buttons.map((x) => x.label)).toEqual(['Hire: yes', 'A very long label', 'Today']);
    expect(buttons.map((x) => x.style)).toEqual(['primary', 'outline', 'outline']);
    expect(buttons[0]!.action).toEqual({ type: 'op', op: 'decide', args: { item_id: 'item-hire-editor', decision: 'yes' } });
    expect(buttons[2]!.action).toEqual({ type: 'navigate', screen: 'today' });
  });

  it('turns a chase button into a wa.me link built by the 4.6 rules, then log_chase', async () => {
    const t = await setup([
      final({
        lines: ['Client invoice, due ==today==. Tap it and press send.'],
        buttons: [
          button({ label: 'WhatsApp Ravi', style: 'primary', kind: 'chase', item_id: 'item-client-invoice' }),
          button({ label: 'Priya', kind: 'chase', item_id: 'item-reel-captions' }),
          button({ label: 'Not a chase', kind: 'chase', item_id: 'item-final-cut' }),
        ],
        cite_item_ids: ['item-client-invoice'],
      }),
    ]);
    const { assistantMessage } = await t.assistant.reply(U, 'Remind Ravi about the invoice.', NOW);
    const buttons = (assistantMessage.blocks.find((x) => x.type === 'buttons') as { buttons: { icon: string | null; action: Record<string, unknown> }[] }).buttons;
    expect(buttons.length).toBe(2);
    const ravi = chaseText({ personName: 'Ravi', title: 'Client invoice', due: '2026-12-07', today: '2026-12-07' });
    expect(buttons[0]).toMatchObject({
      icon: 'send',
      action: { type: 'open_url', url: waLink('919812345678', ravi), then: { op: 'log_chase', args: { item_id: 'item-client-invoice' } } },
    });
    expect((buttons[0]!.action.url as string).startsWith('https://wa.me/919812345678?text=Hi%20Ravi')).toBe(true);
    expect((buttons[1]!.action.url as string).startsWith('https://wa.me/?text=Hi%20Priya')).toBe(true);
    // the model never chose the link, and pressing it changes nothing until the app fires `then`
    expect((await t.store.getItem(U, 'item-client-invoice'))!.chase_count).toBe(0);
  });

  it('appends a source block for cited items, ignoring unknown ids', async () => {
    const t = await setup([
      final({ lines: ['Two things. Client invoice, ==today==. Site photos, Thursday.'], cite_item_ids: ['item-client-invoice', 'item-site-photos', 'made-up'] }),
    ]);
    const { assistantMessage } = await t.assistant.reply(U, 'What does Ravi owe me?', NOW);
    expect(assistantMessage.blocks[assistantMessage.blocks.length - 1]).toEqual({ type: 'source', text: 'Your messages · 3 and 5 Dec' });
  });
});

describe('across turns', () => {
  it('never replays thinking blocks or tool calls in the next turn and keeps system and tools byte-identical', async () => {
    const t = await setup([
      apiMessage([thinking('private'), toolUse('t1', 'close_item', { item_id: 'item-site-photos', outcome: 'dropped' })], 'tool_use'),
      final({ lines: ['Dropped the site photos chase.'] }, [thinking('more')]),
      final({ lines: ['Two left from Ravi.'] }, [thinking('again')]),
    ]);
    await t.assistant.reply(U, 'Drop the site photos chase.', NOW);
    await t.assistant.reply(U, 'What else?', LATER);
    expect(t.requests.length).toBe(3);
    const next = t.requests[2]!;
    const all = JSON.stringify(next.messages);
    expect(all).not.toContain('"thinking"');
    expect(all).not.toContain('redacted_thinking');
    expect(all).not.toContain('tool_use');
    expect(next.messages.every((m) => typeof m.content === 'string')).toBe(true);
    const prev = next.messages.slice(-3, -1);
    expect(prev).toEqual([
      { role: 'user', content: 'Drop the site photos chase.' },
      { role: 'assistant', content: 'Dropped the site photos chase.' },
    ]);
    expect(next.messages.length).toBeLessThanOrEqual(13); // 12 stored + the state turn

    expect(JSON.stringify(t.requests[0]!.system)).toBe(JSON.stringify(next.system));
    expect(JSON.stringify(t.requests[0]!.tools)).toBe(JSON.stringify(next.tools));
    expect(JSON.stringify(t.requests[0]!.output_config)).toBe(JSON.stringify(next.output_config));
  });
});
