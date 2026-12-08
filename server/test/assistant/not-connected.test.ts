import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as assistantRoute } from '../../app/api/assistant/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { DAILY_CAP_TEXT, getAssistant, NOT_CONNECTED_TEXT, notConnectedAssistant, withDailyCap } from '../../lib/assistant';
import { getStore } from '../../lib/store';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_DEV_TOKEN = 'dev';

const U = DEMO_USER_ID;
const NOW = new Date(DEMO_NOW);
const saved = { mode: process.env.ACE_ASSISTANT, key: process.env.ANTHROPIC_API_KEY, turns: process.env.ACE_DAILY_TURNS };

function restore(name: string, v: string | undefined) {
  if (v === undefined) delete process.env[name];
  else process.env[name] = v;
}
afterEach(() => {
  restore('ACE_ASSISTANT', saved.mode);
  restore('ANTHROPIC_API_KEY', saved.key);
  restore('ACE_DAILY_TURNS', saved.turns);
});

const post = (body: unknown) =>
  new Request('http://localhost/api/assistant', {
    method: 'POST',
    headers: { authorization: 'Bearer dev', 'content-type': 'application/json', 'x-ace-now': DEMO_NOW },
    body: JSON.stringify(body),
  });

describe('the not-connected assistant (4.13)', () => {
  it('the fixed sentence', () => {
    expect(NOT_CONNECTED_TEXT).toBe('The assistant is not connected. Connect ChatGPT in Settings.');
  });

  it('stores his message and the fixed reply after it, with usage.error NotConnected and no model call', async () => {
    const store = createMemoryStore();
    const { userMessage, assistantMessage } = await notConnectedAssistant(() => store).reply(U, 'Call the bank', NOW);
    expect(userMessage.blocks).toEqual([{ type: 'text', text: 'Call the bank' }]);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: NOT_CONNECTED_TEXT }]);
    expect(assistantMessage.created_at > userMessage.created_at).toBe(true);
    const { messages } = await store.listMessages(U, { limit: 5 });
    expect(messages.length).toBe(2);
    expect(messages[1]!.usage).toEqual({ input: 0, output: 0, cache_read: 0, cache_write: 0, model: null, ms: 0, calls: 0, stop: null, tools: [], error: 'NotConnected' });
    expect(await store.listItems(U)).toEqual([]); // nothing filed
  });

  it('sits behind the daily cap like the others', async () => {
    const store = createMemoryStore();
    const capped = withDailyCap(notConnectedAssistant(() => store), () => store, () => 1);
    expect((await capped.reply(U, 'one', NOW)).assistantMessage.blocks[0]).toEqual({ type: 'text', text: NOT_CONNECTED_TEXT });
    expect((await capped.reply(U, 'two', new Date(NOW.getTime() + 1000))).assistantMessage.blocks[0]).toEqual({ type: 'text', text: DAILY_CAP_TEXT });
  });
});

describe('getAssistant()', () => {
  it('live with no key, or a blank key, is the not-connected assistant; with a key it is the live one; stub otherwise', () => {
    process.env.ACE_ASSISTANT = 'live';
    delete process.env.ANTHROPIC_API_KEY;
    const none = getAssistant();
    process.env.ANTHROPIC_API_KEY = '   ';
    expect(getAssistant()).toBe(none);
    process.env.ANTHROPIC_API_KEY = 'test-placeholder-not-a-key';
    const live = getAssistant();
    expect(live).not.toBe(none);
    process.env.ACE_ASSISTANT = 'stub';
    delete process.env.ANTHROPIC_API_KEY;
    const stub = getAssistant();
    expect(stub).not.toBe(none);
    expect(stub).not.toBe(live);
  });
});

describe('POST /api/assistant with ACE_ASSISTANT=live and no ANTHROPIC_API_KEY', () => {
  beforeEach(async () => {
    process.env.ACE_ASSISTANT = 'stub';
    const r = await reset(new Request('http://localhost/api/dev/reset', { method: 'POST', headers: { authorization: 'Bearer dev', 'content-type': 'application/json' }, body: '{"seed":"empty"}' }));
    expect(r.status).toBe(200);
  });

  it('answers 200 with the fixed reply and files nothing', async () => {
    process.env.ACE_ASSISTANT = 'live';
    delete process.env.ANTHROPIC_API_KEY;
    const r = await assistantRoute(post({ text: 'Call the bank' }));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.assistant_message.blocks).toEqual([{ type: 'text', text: NOT_CONNECTED_TEXT }]);
    expect(body.user_message.blocks).toEqual([{ type: 'text', text: 'Call the bank' }]);
    expect(await getStore().listItems(U)).toEqual([]);
  });

  it('is capped: at a cap of 1 the second turn gets the cap text', async () => {
    process.env.ACE_ASSISTANT = 'live';
    delete process.env.ANTHROPIC_API_KEY;
    process.env.ACE_DAILY_TURNS = '1';
    await assistantRoute(post({ text: 'one' }));
    const body = await (await assistantRoute(post({ text: 'two' }))).json();
    expect(body.assistant_message.blocks).toEqual([{ type: 'text', text: DAILY_CAP_TEXT }]);
  });
});
