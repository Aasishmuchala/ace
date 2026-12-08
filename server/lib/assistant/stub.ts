import { REPLY_FAILURE_TEXT, type Block } from '../contract';
import { getDomain } from '../domain/instance';
import { toMessage } from '../http';
import type { InboxResult } from '../mail';
import { deviceCard, mailReplyCard } from '../rules';
import { getStore } from '../store';
import { sharedBlock, sharedStored, sharedTitle } from '../mail/shared';
import type { Assistant } from './index';
import { gmailAccess, MAIL_SOURCE, newMailTurn, runTool, type MailAccess, type ToolEnv, type ToolOutcome } from './live';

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

/* ---- Mail (T64): the same tools and fence as the live assistant, with the token of this request ---- */

/** The stub's reply when he names no text: "reply to the first mail". */
export const STUB_REPLY_TEXT = 'Thanks. Will confirm today.';
const NOTHING_WAITING = 'Nothing is waiting.';
const READY = 'Ready. Review it, then send.';
/** Threads listed at most. */
const LISTED = 5;

/** True for a question about his mail: holds "my mail" or "mail is waiting" (any case) and ends in "?". */
export function isStubMailQuestion(text: string): boolean {
  const t = text.trim();
  return t.endsWith('?') && /\b(my mail|mail is waiting)\b/i.test(t);
}

/**
 * "reply to the first mail" or "reply to the second mail" at the start (any case), with an optional ": {text}":
 * the thread's place in the waiting list (0 or 1) and the reply text, else null.
 */
export function stubMailReply(text: string): { index: number; text: string } | null {
  const m = /^reply to the (first|second) mail\b([\s\S]*)$/i.exec(text.trim());
  if (!m) return null;
  const rest = (m[2] ?? '').trim();
  const given = rest.startsWith(':') ? rest.slice(1).trim() : '';
  return { index: (m[1] as string).toLowerCase() === 'first' ? 0 : 1, text: (given === '' ? STUB_REPLY_TEXT : given).slice(0, 2000) };
}

/** A failed mail tool as his screen shows it: the code's fixed sentence (4.18). */
const sentence = (out: ToolOutcome): string => (out.ok ? REPLY_FAILURE_TEXT : out.message);

/** Runs the stub's two mail forms through `runTool` (so the fence and the handlers are the live ones) and returns the blocks. */
async function stubMail(env: ToolEnv, ask: { index: number; text: string } | null): Promise<Block[]> {
  const listed = await runTool(env, 'mail_inbox', { query: '' });
  if (!listed.ok || listed.isError) return [{ type: 'text', text: sentence(listed) }];
  const threads = (listed.result as InboxResult).threads;
  const source: Block = { type: 'source', text: MAIL_SOURCE };

  if (ask === null) {
    if (threads.length === 0) return [{ type: 'text', text: NOTHING_WAITING }, source];
    return [...threads.slice(0, LISTED).map((t): Block => ({ type: 'text', text: `${t.from} · ${t.subject}` })), source];
  }

  const thread = threads[ask.index];
  if (!thread) return [{ type: 'text', text: NOTHING_WAITING }, source];
  const replied = await runTool(env, 'mail_reply', { thread_id: thread.id, text: ask.text });
  const card = env.mailTurn?.card ?? null;
  if (!replied.ok || replied.isError || card === null) return [{ type: 'text', text: sentence(replied) }, source];
  // the same card the live assistant gets, from the same rules
  return [{ type: 'text', text: READY }, ...mailReplyCard(card).blocks, source];
}

/* ---- Shared text (T67, 4.24): one item filed through the fence, the turn outside from its start ---- */

/** The stub's item for shared text: `Read: {masked title}`, at most 140 characters. */
export const stubSharedTitle = (title: string): string => `Read: ${sharedTitle(title)}`.slice(0, 140).trimEnd();

/**
 * Offline assistant: answers "what mail is waiting?" and "reply to the first mail" with his Gmail (T64), files every
 * other line as a task, answers questions with a fixed line, draws a reminder card for "remind me to". With shared
 * text (4.24) it files one `do` item `Read: {masked title}` through the live fence and answers "Filed.".
 * `mail` is injected by tests; the default is T63's reader and resolver.
 */
export function createStubAssistant(mail: MailAccess = gmailAccess): Assistant {
  return {
    async reply(userId, text, now, opts = {}) {
      const store = getStore();
      const at = now.toISOString();
      // with shared text: his words and the note; the shared text itself is never stored
      const stored = opts.shared === undefined ? text : sharedStored(text, sharedBlock(opts.shared).note);
      const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text: stored }], created_at: at });

      let blocks: Block[];
      // shared text makes the turn outside from its start (4.22), as on the live path
      const mailTurn = newMailTurn(opts.shared !== undefined);
      const mailReply = stubMailReply(text);
      const reminder = stubReminderTitle(text);
      if (opts.shared !== undefined) {
        const env: ToolEnv = { store, domain: getDomain(), userId, now, mailToken: opts.mailToken ?? null, mail, mailTurn };
        const out = await runTool(env, 'add_item', { kind: 'do', title: stubSharedTitle(opts.shared.title) });
        blocks = [{ type: 'text', text: out.ok && !out.isError ? 'Filed.' : REPLY_FAILURE_TEXT }];
      } else if (mailReply !== null || isStubMailQuestion(text)) {
        const env: ToolEnv = { store, domain: getDomain(), userId, now, mailToken: opts.mailToken ?? null, mail, mailTurn };
        blocks = await stubMail(env, mailReply);
      } else if (reminder !== null) {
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
      return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage), mailError: mailTurn.auth ? 'auth' : null };
    },
  };
}

export const stubAssistant: Assistant = createStubAssistant();
