import { REPLY_FAILURE_TEXT, type Block } from '../contract';
import { getDomain } from '../domain/instance';
import { toMessage } from '../http';
import { deviceCard } from '../rules';
import { getStore } from '../store';
import type { Assistant } from './index';

/** The stub's reminder line (4.15): "remind me to …" in any case, then the rest of the line. */
const REMIND = /^remind me to (.*)$/im;

/**
 * The reminder title of a stub line, or null: the rest of the first line after "remind me to ", first letter
 * upper-case, a final full stop removed, at most 120 characters.
 */
export function stubReminderTitle(text: string): string | null {
  const m = REMIND.exec(text.trim().split('\n')[0] ?? '');
  if (!m) return null;
  const rest = (m[1] ?? '').trim().replace(/\.+$/, '').trim().slice(0, 120).trimEnd();
  return rest === '' ? null : rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Offline assistant: files every line as a task, answers questions with a fixed line, draws a reminder card for "remind me to". */
export const stubAssistant: Assistant = {
  async reply(userId, text, now) {
    const store = getStore();
    const at = now.toISOString();
    const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: at });

    let blocks: Block[];
    const reminder = stubReminderTitle(text);
    if (reminder !== null) {
      // the same card the live assistant gets, from the same rules
      const card = deviceCard({ kind: 'reminder', title: reminder, text: null, date: null, time: null, minutes: null, person: null, chaseItemId: null }, { n: 0 });
      blocks = [{ type: 'text', text: 'Ready. Tap to add.' }, ...card.blocks];
    } else if (text.trim().endsWith('?')) {
      blocks = [{ type: 'text', text: 'Stub mode. No answer yet.' }];
    } else {
      const out = await getDomain().runOp(userId, 'add_item', { kind: 'do', title: text.trim().slice(0, 140) }, { now, actor: 'assistant' });
      blocks = [{ type: 'text', text: out.ok ? 'Filed.' : REPLY_FAILURE_TEXT }];
    }
    // One millisecond later, so the reply always sorts after the question.
    const assistantMessage = await store.insertMessage(userId, {
      role: 'assistant',
      origin: 'chat',
      blocks,
      created_at: new Date(now.getTime() + 1).toISOString(),
    });
    return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage) };
  },
};
