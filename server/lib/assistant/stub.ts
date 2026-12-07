import { REPLY_FAILURE_TEXT } from '../contract';
import { getDomain } from '../domain/instance';
import { toMessage } from '../http';
import { getStore } from '../store';
import type { Assistant } from './index';

/** Offline assistant: files every line as a task, answers questions with a fixed line. */
export const stubAssistant: Assistant = {
  async reply(userId, text, now) {
    const store = getStore();
    const at = now.toISOString();
    const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: at });

    let answer: string;
    if (text.trim().endsWith('?')) {
      answer = 'Stub mode. No answer yet.';
    } else {
      const out = await getDomain().runOp(userId, 'add_item', { kind: 'do', title: text.trim().slice(0, 140) }, { now, actor: 'assistant' });
      answer = out.ok ? 'Filed.' : REPLY_FAILURE_TEXT;
    }
    // One millisecond later, so the reply always sorts after the question.
    const assistantMessage = await store.insertMessage(userId, {
      role: 'assistant',
      origin: 'chat',
      blocks: [{ type: 'text', text: answer }],
      created_at: new Date(now.getTime() + 1).toISOString(),
    });
    return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage) };
  },
};
