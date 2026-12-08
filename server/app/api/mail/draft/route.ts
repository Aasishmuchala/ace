import { requireUser } from '../../../../lib/auth';
import { MailDraftRequest } from '../../../../lib/contract';
import { handle, json, readBody } from '../../../../lib/http';
import { requireMailToken } from '../../../../lib/mail/header';
import { draft } from '../../../../lib/mail/reply';
import { requireMailWrite, signTicket } from '../../../../lib/mail/ticket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Saves his reply as a Gmail draft in the thread (4.21). Gmail calls 1, 3 and 5. The recipients are worked out
 * again from the thread; none come from the phone. The ticket lets `send` send this draft, and only this one.
 */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireMailWrite();
  const token = requireMailToken(req);
  const b = await readBody(req, MailDraftRequest);
  const draftId = await draft(token, b.thread_id, b.basis, b.body, b.all);
  return json({ ok: true, draft_id: draftId, ticket: signTicket(userId, draftId) });
});
