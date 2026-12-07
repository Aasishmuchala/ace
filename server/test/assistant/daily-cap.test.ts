import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as assistantRoute } from '../../app/api/assistant/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { DAILY_CAP_TEXT, dailyTurns, withDailyCap, type Assistant } from '../../lib/assistant';
import { toMessage } from '../../lib/http';
import { getStore } from '../../lib/store';
import { createMemoryStore, type MemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

// 2026-12-07 08:00 IST; the IST day ends at 18:30 UTC
const T0 = Date.parse('2026-12-07T02:30:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000);
const U1 = '00000000-0000-4000-8000-0000000000a1';
const U2 = '00000000-0000-4000-8000-0000000000a2';

/** An assistant that stores both messages like the real ones do and counts its calls. */
function spyAssistant(store: MemoryStore) {
  const calls: string[] = [];
  const assistant: Assistant = {
    async reply(userId, text, now) {
      calls.push(userId);
      const u = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: now.toISOString() });
      const a = await store.insertMessage(userId, {
        role: 'assistant', origin: 'chat', blocks: [{ type: 'text', text: 'Answered.' }], created_at: new Date(now.getTime() + 1).toISOString(),
      });
      return { userMessage: toMessage(u), assistantMessage: toMessage(a) };
    },
  };
  return { assistant, calls };
}

describe('the daily cap on assistant turns', () => {
  let store: MemoryStore;
  let spy: ReturnType<typeof spyAssistant>;
  let capped: Assistant;
  beforeEach(() => {
    store = createMemoryStore();
    spy = spyAssistant(store);
    capped = withDailyCap(spy.assistant, () => store, () => 3);
  });

  it('three turns answer; the fourth gets the fixed text without the assistant being called', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await capped.reply(U1, `turn ${i}`, at(i));
      expect(r.assistantMessage.blocks).toEqual([{ type: 'text', text: 'Answered.' }]);
    }
    expect(spy.calls).toHaveLength(3);
    const r = await capped.reply(U1, 'turn 4', at(10));
    expect(spy.calls).toHaveLength(3);
    expect(r.userMessage.blocks).toEqual([{ type: 'text', text: 'turn 4' }]);
    expect(r.assistantMessage.blocks).toEqual([{ type: 'text', text: DAILY_CAP_TEXT }]);
    expect(DAILY_CAP_TEXT).toBe('That is the limit for today. It starts again tomorrow.');
    expect(r.assistantMessage.role).toBe('assistant');
    expect(r.assistantMessage.origin).toBe('chat');
    // both messages are stored, the reply after the question, with usage.error DailyCap
    const { messages } = await store.listMessages(U1, { limit: 50 });
    expect(messages).toHaveLength(8);
    const last = messages[messages.length - 1]!;
    expect(last.id).toBe(r.assistantMessage.id);
    expect((last.usage as { error?: string }).error).toBe('DailyCap');
    expect(messages[messages.length - 2]!.id).toBe(r.userMessage.id);
    expect(last.created_at > messages[messages.length - 2]!.created_at).toBe(true);
    // a fifth stays capped
    await capped.reply(U1, 'turn 5', at(20));
    expect(spy.calls).toHaveLength(3);
  });

  it('the next IST day answers normally again', async () => {
    // 23:55 IST on 7 Dec, then 00:05 IST on 8 Dec
    const late = new Date('2026-12-07T18:25:00.000Z');
    const next = new Date('2026-12-07T18:35:00.000Z');
    for (let i = 0; i < 3; i++) await capped.reply(U1, `turn ${i}`, new Date(late.getTime() + i * 1000));
    expect((await capped.reply(U1, 'one more', new Date(late.getTime() + 60_000))).assistantMessage.blocks[0]).toEqual({ type: 'text', text: DAILY_CAP_TEXT });
    const r = await capped.reply(U1, 'new day', next);
    expect(r.assistantMessage.blocks).toEqual([{ type: 'text', text: 'Answered.' }]);
    expect(spy.calls).toHaveLength(4);
  });

  it('another user is not affected', async () => {
    for (let i = 0; i < 4; i++) await capped.reply(U1, `turn ${i}`, at(i));
    const r = await capped.reply(U2, 'mine', at(5));
    expect(r.assistantMessage.blocks).toEqual([{ type: 'text', text: 'Answered.' }]);
    expect(spy.calls.filter((u) => u === U2)).toHaveLength(1);
  });

  it('only chat replies count: brief, close and connector messages do not', async () => {
    for (const origin of ['brief', 'close', 'connector'] as const) {
      for (let i = 0; i < 3; i++) {
        await store.insertMessage(U1, { role: 'assistant', origin, blocks: [{ type: 'text', text: 'x' }], created_at: at(i).toISOString() });
      }
    }
    expect((await capped.reply(U1, 'hello', at(5))).assistantMessage.blocks[0]).toEqual({ type: 'text', text: 'Answered.' });
  });
});

describe('ACE_DAILY_TURNS', () => {
  const saved = process.env.ACE_DAILY_TURNS;
  afterEach(() => {
    if (saved === undefined) delete process.env.ACE_DAILY_TURNS;
    else process.env.ACE_DAILY_TURNS = saved;
  });

  it('a whole number of at least 1 is the cap', () => {
    for (const [v, n] of [['1', 1], ['3', 3], [' 7 ', 7], ['1000', 1000]] as const) {
      process.env.ACE_DAILY_TURNS = v;
      expect(dailyTurns()).toBe(n);
    }
  });
  it('missing, not a number, or below 1 means 300', () => {
    delete process.env.ACE_DAILY_TURNS;
    expect(dailyTurns()).toBe(300);
    for (const v of ['', 'abc', '0', '-2', '2.5', '1e3', 'NaN', 'Infinity', '3 turns']) {
      process.env.ACE_DAILY_TURNS = v;
      expect(dailyTurns()).toBe(300);
    }
  });
});

describe('POST /api/assistant with the stub assistant', () => {
  const saved = process.env.ACE_DAILY_TURNS;
  afterEach(() => {
    if (saved === undefined) delete process.env.ACE_DAILY_TURNS;
    else process.env.ACE_DAILY_TURNS = saved;
  });
  const call = (path: string, body: unknown, now: Date) =>
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { authorization: 'Bearer dev', 'content-type': 'application/json', 'x-ace-now': now.toISOString() },
      body: JSON.stringify(body),
    });

  it('the cap covers the stub: the third turn at a cap of 2 gets the fixed text with HTTP 200, and nothing is filed', async () => {
    process.env.ACE_DAILY_TURNS = '2';
    expect((await reset(call('/api/dev/reset', { seed: 'empty' }, at(0)))).status).toBe(200);
    for (let i = 0; i < 2; i++) {
      const r = await assistantRoute(call('/api/assistant', { text: `Task ${i}` }, at(i)));
      expect(r.status).toBe(200);
      expect((await r.json()).assistant_message.blocks).toEqual([{ type: 'text', text: 'Filed.' }]);
    }
    const before = (await getStore().listItems(DEMO_USER_ID)).length;
    const r = await assistantRoute(call('/api/assistant', { text: 'Task 3' }, at(2)));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(Object.keys(body).sort()).toEqual(['assistant_message', 'state', 'user_message']);
    expect(body.assistant_message.blocks).toEqual([{ type: 'text', text: DAILY_CAP_TEXT }]);
    expect(body.user_message.blocks).toEqual([{ type: 'text', text: 'Task 3' }]);
    expect((await getStore().listItems(DEMO_USER_ID)).length).toBe(before);
  });
});
