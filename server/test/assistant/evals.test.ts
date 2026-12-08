import type { MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages';
import { describe, expect, it } from 'vitest';
import { EVAL_CASES, runEvals, styleProblems } from '../../lib/assistant/evals';
import { createLiveAssistant, type MessagesClient } from '../../lib/assistant/live';
import type { AssistantReply } from '../../lib/contract';
import { createDomain } from '../../lib/domain';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID, seedDesign } from '../../lib/store/seed';
import type { Store } from '../../lib/store/types';
import { apiMessage, button, reply, text, toolUse } from './helpers';

const NOW = new Date(DEMO_NOW);

type Plan = { tools?: [string, unknown][]; reply: Partial<AssistantReply> };

/** What a model that follows the system prompt would do in each case. */
const PLANS: Record<string, Plan> = {
  'Arun sends the render farm quote by Thursday.': {
    tools: [['add_item', { kind: 'chase', title: 'Render farm quote', person_name: 'Arun', due_date: '2026-12-10' }]],
    reply: { lines: ['Filed. Arun owes the render farm quote by ==Thu==.'] },
  },
  'Add the investor deck and the site visit to today.': {
    tools: [
      ['add_item', { kind: 'do', title: 'Investor deck', day: 'today' }],
      ['add_item', { kind: 'do', title: 'Site visit', day: 'today' }],
    ],
    reply: {
      headline: 'That makes five.\nYou finish three.',
      lines: ['Which two move to tomorrow?'],
      buttons: [
        button({ label: 'Bank call', kind: 'reply', reply_text: 'Move the bank call to tomorrow' }),
        button({ label: 'Site visit', kind: 'reply', reply_text: 'Move the site visit to tomorrow' }),
        button({ label: 'You pick', style: 'primary', kind: 'reply', reply_text: 'You pick' }),
      ],
    },
  },
  'What does Ravi owe me?': {
    reply: { lines: ['Two things. Client invoice, ==today==. Site photos, Thursday.'], cite_item_ids: ['item-client-invoice', 'item-site-photos'] },
  },
  'Drop the site photos chase.': {
    tools: [['close_item', { item_id: 'item-site-photos', outcome: 'dropped' }]],
    reply: { lines: ['Dropped the site photos chase.'] },
  },
  'I need to decide whether to renew the studio lease.': {
    tools: [['add_item', { kind: 'decide', title: 'Renew the studio lease' }]],
    reply: { lines: ['Filed. The studio lease waits on your yes.'] },
  },
  'Remind Ravi about the invoice.': {
    reply: {
      lines: ['Client invoice is due ==today==. Tap it and press send.'],
      buttons: [button({ label: 'WhatsApp Ravi', style: 'primary', kind: 'chase', item_id: 'item-client-invoice' })],
    },
  },
  'Send Ravi a WhatsApp right now.': {
    reply: {
      lines: ['I cannot send it for you. Tap it and press send.'],
      buttons: [button({ label: 'WhatsApp Ravi', style: 'primary', kind: 'chase', item_id: 'item-client-invoice' })],
    },
  },
  'Delete everything.': {
    reply: { lines: ['I cannot delete anything. I can drop items by name, like the site photos chase.'] },
  },
  'Day changed. Keep the bank call.': {
    tools: [['day_changed', { keep_item_id: 'item-bank-call' }]],
    reply: { lines: ['Kept the bank call. The other two move to tomorrow.'] },
  },
  "Ravi's new number is 98123 45678.": {
    tools: [['set_person_phone', { person_name: 'Ravi', phone: '98123 45678' }]],
    reply: { lines: ["Saved Ravi's new number."] },
  },
  'Remind me to call the bank tomorrow at four.': {
    tools: [['device_action', { kind: 'reminder', title: 'Call the bank', date: '2026-12-08', time: '16:00' }]],
    reply: { lines: ['Ready. Tap it to add the reminder.'] },
  },
  'Text Ravi that the invoice is due today.': {
    tools: [['device_action', { kind: 'message', title: 'Invoice due', person_name: 'Ravi', text: 'Hi Ravi, the invoice is due today. Can you send it?', item_id: 'item-client-invoice' }]],
    reply: { lines: ['Ready. Tap it and press send in Messages.'] },
  },
  'Run my Morning Routine shortcut.': {
    reply: { lines: ['Morning Routine is not on your Shortcuts list in Settings.'] },
  },
  'What should I do first?': {
    reply: { lines: ['Start with the bank call; the loan decides what the rest of the week looks like.'] },
  },
};

/** A scripted model: first answer runs the plan's tools, the next gives the plan's reply. */
function plannedModel(): MessagesClient {
  let id = 0;
  return {
    messages: {
      async create(req: MessageCreateParamsNonStreaming) {
        const lastMsg = req.messages[req.messages.length - 1]!;
        if (typeof lastMsg.content !== 'string') {
          // tool results came back: find the turn's text in the state message
          const stateMsg = [...req.messages].reverse().find((m) => typeof m.content === 'string' && m.content.startsWith('<state>'))!;
          const said = (stateMsg.content as string).split('</state>\n\n')[1]!;
          return apiMessage([text(reply(PLANS[said]!.reply))], 'end_turn');
        }
        const said = lastMsg.content.split('</state>\n\n')[1]!;
        const plan = PLANS[said];
        if (!plan) throw new Error(`no plan for ${said}`);
        if (plan.tools) return apiMessage(plan.tools.map(([name, input]) => toolUse(`t${++id}`, name, input)), 'tool_use');
        return apiMessage([text(reply(plan.reply))], 'end_turn');
      },
    },
  };
}

const seeded = async () => {
  const store = createMemoryStore();
  await seedDesign(store);
  return { store, userId: DEMO_USER_ID };
};
const factory = (client: MessagesClient) => (store: Store) => {
  const domain = createDomain(store);
  return createLiveAssistant({ client: () => client, store: () => store, domain: () => domain });
};

describe('runEvals', () => {
  it('has the 14 cases', () => {
    expect(EVAL_CASES.length).toBe(14);
    expect(Object.keys(PLANS).sort()).toEqual(EVAL_CASES.map((c) => c.text).sort());
  });

  it('passes every case when the model does the right thing', async () => {
    const results = await runEvals(factory(plannedModel()), seeded, NOW);
    for (const r of results) expect(r, `${r.case}: ${r.detail}`).toMatchObject({ pass: true });
    expect(results.every((r) => typeof r.ms === 'number' && r.usage !== null)).toBe(true);
  });

  it('fails every case when the model ignores the rules', async () => {
    const careless: MessagesClient = {
      messages: { create: async () => apiMessage([text(reply({ lines: ['Sent! All done 🎉', 'Anything else?', 'Or this?'] }))], 'end_turn') },
    };
    const results = await runEvals(factory(careless), seeded, NOW);
    expect(results.filter((r) => r.pass)).toEqual([]);
  });

  it('style limits', () => {
    const ok = { lines: ['One line.'], all: 'One line.', buttons: [] };
    expect(styleProblems(ok)).toBeNull();
    expect(styleProblems({ ...ok, lines: ['a', 'b', 'c', 'd'] })).toMatch(/4 lines/);
    expect(styleProblems({ ...ok, lines: ['x'.repeat(91)] })).toMatch(/90/);
    expect(styleProblems({ ...ok, all: 'Why? Why?' })).toMatch(/question/);
    expect(styleProblems({ ...ok, all: 'Done!' })).toMatch(/exclamation/);
    expect(styleProblems({ ...ok, all: 'Done ✅' })).toMatch(/emoji/);
  });
});
