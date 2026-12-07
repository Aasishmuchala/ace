import type { Message } from '../contract';
import { assistantMode } from '../http';
import { liveAssistant } from './live';
import { stubAssistant } from './stub';

export interface Assistant {
  reply(userId: string, text: string, now: Date): Promise<{ userMessage: Message; assistantMessage: Message }>;
}

/** Chooses the assistant by `ACE_ASSISTANT` (`stub` by default, `live`). */
export function getAssistant(): Assistant {
  return assistantMode() === 'live' ? liveAssistant : stubAssistant;
}
