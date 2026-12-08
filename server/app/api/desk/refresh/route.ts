import { requireUser } from '../../../../lib/auth';
import { refreshDesk } from '../../../../lib/desk';
import { getDomain } from '../../../../lib/domain/instance';
import { getState } from '../../../../lib/domain/state';
import { handle, json, nowFor } from '../../../../lib/http';
import { getStore } from '../../../../lib/store';
import { deskApiError, requireDeskAccess } from '../errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Calls the desk at most once in 30 seconds, and not at all while the key is off. */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireDeskAccess();
  const now = nowFor(req);
  const store = getStore();
  await deskApiError(() => refreshDesk(store, userId, now));
  await getDomain().ensureRollover(userId, now);
  return json({ ok: true, state: await getState(store, userId, now) });
});
