import { z } from 'zod';
import { getAssistant } from '../../../lib/assistant';
import { requireUser } from '../../../lib/auth';
import { ShortcutNames } from '../../../lib/contract';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { ApiError, handle, json, nowFor, readBody } from '../../../lib/http';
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
  const { userMessage, assistantMessage } = await getAssistant().reply(userId, text, now, { shortcuts });
  return json({ user_message: userMessage, assistant_message: assistantMessage, state: await getState(getStore(), userId, now) });
});
