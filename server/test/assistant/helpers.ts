import type { ContentBlock, Message as ApiMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages';
import { createDomain } from '../../lib/domain';
import { createLiveAssistant, type MessagesClient } from '../../lib/assistant/live';
import { createMemoryStore, type MemoryStore } from '../../lib/store/memory';
import { seedDesign } from '../../lib/store/seed';
import type { AssistantReply } from '../../lib/contract';
import type { DeskReader } from '../../lib/desk';
import type { Store } from '../../lib/store/types';

/** One scripted model answer: a fixed message, or a function of the request. */
export type Step = ApiMessage | ((req: MessageCreateParamsNonStreaming) => ApiMessage);

let n = 0;
export function apiMessage(content: unknown[], stop: ApiMessage['stop_reason'], usage: Partial<ApiMessage['usage']> = {}): ApiMessage {
  n += 1;
  return {
    id: `msg_${n}`,
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: content as ContentBlock[],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, ...usage },
  } as unknown as ApiMessage;
}

export const thinking = (text = '') => ({ type: 'thinking', thinking: text, signature: 'sig-abc' });
export const toolUse = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input, caller: { type: 'direct' } });
export const text = (t: string) => ({ type: 'text', text: t });

export function reply(r: Partial<AssistantReply>): string {
  return JSON.stringify({ headline: null, lines: [], rows: [], buttons: [], cite_item_ids: [], ...r });
}
export const final = (r: Partial<AssistantReply>, extra: unknown[] = []) => apiMessage([...extra, text(reply(r))], 'end_turn');

export type ReplyButtonIn = AssistantReply['buttons'][number];
export const button = (b: Partial<ReplyButtonIn>): ReplyButtonIn => ({
  label: 'Button',
  style: 'outline',
  kind: 'reply',
  reply_text: null,
  op: null,
  item_id: null,
  screen: null,
  ...b,
});

/** A mock client that records every request (deep-copied) and answers from the script. */
export function mockClient(script: Step[]) {
  const requests: MessageCreateParamsNonStreaming[] = [];
  const client: MessagesClient = {
    messages: {
      async create(params) {
        requests.push(structuredClone(params));
        const next = script.shift();
        if (!next) throw new Error('mock: no scripted answer left');
        return typeof next === 'function' ? next(params) : next;
      },
    },
  };
  return { client, requests, script };
}

export async function setup(script: Step[], opts: { desk?: (store: Store) => DeskReader } = {}) {
  const store: MemoryStore = createMemoryStore();
  await seedDesign(store);
  const domain = createDomain(store);
  const mock = mockClient(script);
  const assistant = createLiveAssistant({ client: () => mock.client, store: () => store, domain: () => domain, desk: opts.desk, model: 'claude-opus-5-5' });
  return { store, domain, assistant, ...mock };
}
