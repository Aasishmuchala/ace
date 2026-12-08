import { z } from 'zod';
import { getAssistant } from '../../../lib/assistant';
import { requireUser } from '../../../lib/auth';
import { ShortcutNames } from '../../../lib/contract';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { ApiError, handle, json, nowFor, readBody } from '../../../lib/http';
import { mailToken } from '../../../lib/mail/header';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `shortcuts` (4.15): the names of his Shortcuts ACE may run; at most 12, each 1 to 40 characters. */
const Body = z.object({ text: z.string().max(4000), shortcuts: ShortcutNames.optional() });

export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const { text, shortcuts } = await readBody(req, Body);
  if (text.trim() === '') throw new ApiError('bad_request', 'Say something first.');
  const domain = getDomain();
  await domain.ensureRollover(userId, now);
  // the lent Google token (4.18): for this turn's mail tools only; never logged, stored or returned
  const { userMessage, assistantMessage, mailError } = await getAssistant().reply(userId, text, now, { shortcuts, mailToken: mailToken(req) });
  return json({
    user_message: userMessage,
    assistant_message: assistantMessage,
    state: await getState(getStore(), userId, now),
    // 4.20: sent by every turn of the assistant; a fixed reply (the daily cap, not connected) has none
    ...(mailError !== undefined ? { mail_error: mailError } : {}),
  });
});
