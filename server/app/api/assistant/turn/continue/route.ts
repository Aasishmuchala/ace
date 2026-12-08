import { continueTurn } from '../../../../../lib/assistant/relay';
import { requireUser } from '../../../../../lib/auth';
import { RelayContinueRequest } from '../../../../../lib/contract';
import { handle, json, nowFor, readBody } from '../../../../../lib/http';
import { mailToken } from '../../../../../lib/mail/header';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Hands the server what the stream ended with (4.14): the next request, or the stored reply. */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const body = await readBody(req, RelayContinueRequest);
  // the lent Google token (4.18) is read again from each continue request; the signed turn never holds it
  return json(await continueTurn(userId, body, now, {}, mailToken(req)));
});
