import { requireUser } from '../../../lib/auth';
import { disconnectDesk, deskStatus } from '../../../lib/desk';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { handle, json, nowFor } from '../../../lib/http';
import { getStore } from '../../../lib/store';
import { requireDeskAccess } from './errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The connection as Settings shows it. Never the key or the sealed key. */
export const GET = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireDeskAccess();
  return json(await deskStatus(getStore(), userId));
});

/** Forgets the key and the digest, and stops offering the connect card. */
export const DELETE = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireDeskAccess();
  const now = nowFor(req);
  const store = getStore();
  await disconnectDesk(store, userId);
  await getDomain().ensureRollover(userId, now);
  return json({ ok: true, state: await getState(store, userId, now) });
});
