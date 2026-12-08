import { startTurn } from '../../../../lib/assistant/relay';
import { requireUser } from '../../../../lib/auth';
import { RelayStartRequest } from '../../../../lib/contract';
import { handle, json, nowFor, readBody } from '../../../../lib/http';
import { mailToken } from '../../../../lib/mail/header';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Starts a ChatGPT plan turn (4.14): the first request for the phone to forward, or the cap's reply. `shared` (4.24)
 * rides in the body: its masked block goes into the first `request_body` only, never into the signed turn.
 */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const body = await readBody(req, RelayStartRequest);
  // the lent Google token (4.18) is read from this request only; it never enters the signed turn
  return json(await startTurn(userId, body, now, {}, mailToken(req)));
});
