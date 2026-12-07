import { DevResetRequest } from '../../../../lib/contract';
import { requireUser } from '../../../../lib/auth';
import { resetFakeDesk } from '../../../../lib/desk/fake';
import { ApiError, handle, json, readBody } from '../../../../lib/http';
import { getMemoryStore } from '../../../../lib/store';
import { loadSeed } from '../../../../lib/store/seed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = handle(async (req: Request) => {
  const store = getMemoryStore();
  if (!store) throw new ApiError('not_found', 'Not found.');
  await requireUser(req);
  const { seed } = await readBody(req, DevResetRequest);
  await loadSeed(store, seed);
  resetFakeDesk();
  return json({ ok: true });
});
