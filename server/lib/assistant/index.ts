import type { Message } from '../contract';
import { assistantMode, toMessage } from '../http';
import { addDays, istDay } from '../rules';
import { getStore } from '../store';
import type { Store } from '../store/types';
import { liveAssistant } from './live';
import { stubAssistant } from './stub';

export interface Assistant {
  reply(userId: string, text: string, now: Date): Promise<{ userMessage: Message; assistantMessage: Message }>;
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

/**
 * The daily cap on assistant turns, around any assistant. A turn is one stored chat reply of the assistant; once
 * the user's count for the IST day of `now` has reached the cap, his message is stored as usual and the fixed
 * reply is stored and returned without the assistant being called.
 */
export function withDailyCap(inner: Assistant, storeOf: () => Store = getStore, cap: () => number = dailyTurns): Assistant {
  return {
    async reply(userId, text, now) {
      const store = storeOf();
      const day = istDay(now);
      const used = await store.countMessages(userId, {
        role: 'assistant',
        origin: 'chat',
        from: istDayStart(day),
        to: istDayStart(addDays(day, 1)),
      });
      if (used < cap()) return inner.reply(userId, text, now);

      const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: now.toISOString() });
      const assistantMessage = await store.insertMessage(userId, {
        role: 'assistant',
        origin: 'chat',
        blocks: [{ type: 'text', text: DAILY_CAP_TEXT }],
        usage: { input: 0, output: 0, cache_read: 0, cache_write: 0, model: null, ms: 0, calls: 0, stop: null, tools: [], error: 'DailyCap' },
        // one millisecond later, so the reply always sorts after the question
        created_at: new Date(now.getTime() + 1).toISOString(),
      });
      return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage) };
    },
  };
}

const capped = { live: withDailyCap(liveAssistant), stub: withDailyCap(stubAssistant) };

/** Chooses the assistant by `ACE_ASSISTANT` (`stub` by default, `live`), behind the daily cap. */
export function getAssistant(): Assistant {
  return assistantMode() === 'live' ? capped.live : capped.stub;
}
