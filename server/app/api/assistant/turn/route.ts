import { startTurn } from '../../../../lib/assistant/relay';
import { requireUser } from '../../../../lib/auth';
import { RelayStartRequest } from '../../../../lib/contract';
import { handle, json, nowFor, readBody } from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Starts a ChatGPT plan turn (4.14): the first request for the phone to forward, or the cap's reply. */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const body = await readBody(req, RelayStartRequest);
  return json(await startTurn(userId, body, now));
});
