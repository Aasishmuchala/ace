import type { Message as ApiMessage } from '@anthropic-ai/sdk/resources/messages';
import { describe, expect, it } from 'vitest';
import { REPLY_FAILURE_TEXT } from '../../lib/contract';
import { createDomain } from '../../lib/domain';
import { createLiveAssistant, TURN_BUDGET_MS, type MessagesClient, type TurnUsage } from '../../lib/assistant/live';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID, seedDesign } from '../../lib/store/seed';
import { apiMessage, final, toolUse } from './helpers';

const U = DEMO_USER_ID;
const NOW = new Date(DEMO_NOW);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One scripted model call: the answer, or `null` for a call that never answers; `afterMs` delays the answer. */
type Call = { answer: ApiMessage | null; afterMs?: number };

async function setup(calls: Call[], turnBudgetMs: number) {
  const store = createMemoryStore();
  await seedDesign(store);
  const domain = createDomain(store);
  const signals: (AbortSignal | undefined)[] = [];
  const client: MessagesClient = {
    messages: {
      // ignores the signal on purpose: the turn must end even when the client does not
      async create(_params, options) {
        signals.push(options?.signal);
        const next = calls.shift();
        if (!next || next.answer === null) return new Promise<ApiMessage>(() => {});
        if (next.afterMs) await sleep(next.afterMs);
        return next.answer;
      },
    },
  };
  const assistant = createLiveAssistant({ client: () => client, store: () => store, domain: () => domain, model: 'claude-opus-5-5', turnBudgetMs });
  const usage = async () => (await store.listMessages(U, { limit: 1 })).messages[0]!.usage as TurnUsage;
  return { store, assistant, signals, usage };
}

const ADD = toolUse('t1', 'add_item', { kind: 'do', title: 'Call the bank' });

describe('the turn budget', () => {
  it('is below the app request timeout of 30 seconds and the route limit of 60', () => {
    expect(TURN_BUDGET_MS).toBeLessThanOrEqual(25_000);
  });

  it('a model call that never answers ends the turn with the failure reply, stored with its usage', async () => {
    const t = await setup([{ answer: null }], 40);
    const started = Date.now();
    const { userMessage, assistantMessage } = await t.assistant.reply(U, 'Anything?', NOW);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(userMessage.blocks).toEqual([{ type: 'text', text: 'Anything?' }]);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    expect(await t.usage()).toMatchObject({ calls: 0, tools: [], error: 'TurnTimeout' });
    // the client was told to stop, so the SDK drops the request and does not retry it
    expect(t.signals).toHaveLength(1);
    expect(t.signals[0]?.aborted).toBe(true);
  });

  it('an answer that arrives after the time is up is not acted on', async () => {
    const t = await setup([{ answer: apiMessage([ADD], 'tool_use'), afterMs: 120 }, { answer: final({ lines: ['Added.'] }) }], 40);
    const before = (await t.store.listItems(U)).length;
    const { assistantMessage } = await t.assistant.reply(U, 'Add: call the bank.', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    await sleep(200);
    expect((await t.store.listItems(U)).length).toBe(before);
    expect(t.signals).toHaveLength(1);
  });

  it('what ran before the time was up stays, and no further model call is made', async () => {
    const t = await setup([{ answer: apiMessage([ADD], 'tool_use') }, { answer: null }], 60);
    const before = (await t.store.listItems(U)).length;
    const { assistantMessage } = await t.assistant.reply(U, 'Add: call the bank.', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: REPLY_FAILURE_TEXT }]);
    expect((await t.store.listItems(U)).length).toBe(before + 1);
    expect(await t.usage()).toMatchObject({ calls: 1, tools: [{ name: 'add_item', ok: true }], error: 'TurnTimeout' });
    expect(t.signals).toHaveLength(2);
  });

  it('a turn inside its budget is unchanged', async () => {
    const t = await setup([{ answer: final({ lines: ['Nothing waits on you.'] }) }], 5000);
    const { assistantMessage } = await t.assistant.reply(U, 'Anything?', NOW);
    expect(assistantMessage.blocks).toEqual([{ type: 'text', text: 'Nothing waits on you.' }]);
    expect((await t.usage()).error).toBeUndefined();
    expect(t.signals[0]?.aborted).toBe(false);
  });
});
