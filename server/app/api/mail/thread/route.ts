import { requireUser } from '../../../../lib/auth';
import { MailThreadRequest } from '../../../../lib/contract';
import { handle, json, readBody } from '../../../../lib/http';
import { requireMailToken } from '../../../../lib/mail/header';
import { resolve } from '../../../../lib/mail/reply';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Who a reply to this thread goes to, for his eyes in the reply sheet (4.21). Gmail calls 1 and 3. Nothing of it
 * is stored; the lent token is used for this request only.
 */
export const POST = handle(async (req: Request) => {
  await requireUser(req);
  const token = requireMailToken(req);
  const { thread_id } = await readBody(req, MailThreadRequest);
  const r = await resolve(token, thread_id);
  return json({ ok: true, basis: r.basis, to: r.toShown, others: r.othersShown, subject: r.subject });
});
