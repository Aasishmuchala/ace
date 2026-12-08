import type { Message, SharedText } from '../contract';
import { assistantMode, toMessage } from '../http';
import { sharedBlock, sharedStored } from '../mail/shared';
import { addDays, istDay } from '../rules';
import { getStore } from '../store';
import type { Store } from '../store/types';
import { liveAssistant } from './live';
import { stubAssistant } from './stub';

/**
 * What the phone sent with his text besides it: the names of his Shortcuts ACE may run (4.15), the Google token
 * it lent with this request (`x-ace-mail`, 4.18), used for this turn's mail tools only and never kept, and the text
 * he shared from another app (4.24), which reaches the model masked in a `<shared>` block and is never stored.
 */
export interface TurnOptions {
  shortcuts?: string[];
  mailToken?: string | null;
  shared?: SharedText;
}

/** His message as every assistant stores it: his text, and with shared text the note line of 4.24 (never the text). */
export const storedText = (text: string, opts: TurnOptions = {}): string =>
  opts.shared === undefined ? text : sharedStored(text, sharedBlock(opts.shared).note);

export interface TurnAnswer {
  userMessage: Message;
  assistantMessage: Message;
  /** `"auth"` when a Gmail call of the turn was refused with `mail_auth` (4.20); absent for a fixed reply. */
  mailError?: 'auth' | null;
}

export interface Assistant {
  reply(userId: string, text: string, now: Date, opts?: TurnOptions): Promise<TurnAnswer>;
}

/** Assistant turns one user may start in one IST day, by default. */
export const DEFAULT_DAILY_TURNS = 300;
/** The fixed reply once the day's turns are used up (stored with `usage.error = "DailyCap"`). */
export const DAILY_CAP_TEXT = 'That is the limit for today. It starts again tomorrow.';

/** `ACE_DAILY_TURNS` as a whole number of at least 1; anything else (missing, not a number, below 1) is 300. */
export function dailyTurns(): number {
  const raw = process.env.ACE_DAILY_TURNS?.trim() ?? '';
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : DEFAULT_DAILY_TURNS;
}

/** The UTC instant an IST day starts (IST is UTC+05:30 all year). */
const istDayStart = (day: string): string => new Date(Date.parse(`${day}T00:00:00+05:30`)).toISOString();

/** True when the user's assistant turns for the IST day of `now` have reached the cap. */
export async function dailyCapReached(store: Store, userId: string, now: Date, cap: () => number = dailyTurns): Promise<boolean> {
  const day = istDay(now);
  const used = await store.countMessages(userId, {
    role: 'assistant',
    origin: 'chat',
    from: istDayStart(day),
    to: istDayStart(addDays(day, 1)),
  });
  return used >= cap();
}

/** Stores his message at `now`, then a fixed reply one millisecond later (so it always sorts after the question). */
export async function storeFixedReply(
  store: Store,
  userId: string,
  text: string,
  now: Date,
  reply: string,
  error: string,
): Promise<{ userMessage: Message; assistantMessage: Message }> {
  const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: now.toISOString() });
  const assistantMessage = await store.insertMessage(userId, {
    role: 'assistant',
    origin: 'chat',
    blocks: [{ type: 'text', text: reply }],
    usage: { input: 0, output: 0, cache_read: 0, cache_write: 0, model: null, ms: 0, calls: 0, stop: null, tools: [], error },
    created_at: new Date(now.getTime() + 1).toISOString(),
  });
  return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage) };
}

/**
 * The daily cap on assistant turns, around any assistant. A turn is one stored chat reply of the assistant; once
 * the user's count for the IST day of `now` has reached the cap, his message is stored as usual and the fixed
 * reply is stored and returned without the assistant being called.
 */
export function withDailyCap(inner: Assistant, storeOf: () => Store = getStore, cap: () => number = dailyTurns): Assistant {
  return {
    async reply(userId, text, now, opts) {
      const store = storeOf();
      if (!(await dailyCapReached(store, userId, now, cap))) return inner.reply(userId, text, now, opts);
      return storeFixedReply(store, userId, storedText(text, opts), now, DAILY_CAP_TEXT, 'DailyCap');
    },
  };
}

/** The fixed reply when the server has no model key (4.13): the ChatGPT plan is then the way in. */
export const NOT_CONNECTED_TEXT = 'The assistant is not connected. Connect ChatGPT in Settings.';

/** `ACE_ASSISTANT=live` with no `ANTHROPIC_API_KEY`: stores his message and the fixed reply, with no model call. */
export function notConnectedAssistant(storeOf: () => Store = getStore): Assistant {
  return {
    reply: (userId, text, now, opts) => storeFixedReply(storeOf(), userId, storedText(text, opts), now, NOT_CONNECTED_TEXT, 'NotConnected'),
  };
}

const capped = { live: withDailyCap(liveAssistant), stub: withDailyCap(stubAssistant), none: withDailyCap(notConnectedAssistant()) };

/** True when the Claude path has its key. Read at call time; the key itself is never kept or logged. */
const hasAnthropicKey = (): boolean => (process.env.ANTHROPIC_API_KEY ?? '').trim() !== '';

/**
 * Chooses the assistant by `ACE_ASSISTANT` (`stub` by default, `live`), behind the daily cap. `live` without
 * `ANTHROPIC_API_KEY` is the not-connected assistant.
 */
export function getAssistant(): Assistant {
  if (assistantMode() !== 'live') return capped.stub;
  return hasAnthropicKey() ? capped.live : capped.none;
}
