import { requireUser } from '../../../lib/auth';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { handle, json, nowFor } from '../../../lib/http';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  await getDomain().ensureRollover(userId, now);
  return json(await getState(getStore(), userId, now));
});
