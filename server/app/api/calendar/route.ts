import { CalendarRequest } from '../../../lib/contract';
import { requireUser } from '../../../lib/auth';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { handle, json, nowFor, readBody } from '../../../lib/http';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const PUT = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const body = await readBody(req, CalendarRequest);
  const store = getStore();
  await getDomain().ensureRollover(userId, now);
  for (const d of body.days) await store.replaceCalendarDay(userId, d.day, d.blocks, now.toISOString());
  return json({ ok: true, state: await getState(store, userId, now) });
});
