import { requireUser } from '../../../../lib/auth';
import { MailSendRequest } from '../../../../lib/contract';
import { handle, json, readBody } from '../../../../lib/http';
import { sendDraft } from '../../../../lib/mail/gmail';
import { requireMailToken } from '../../../../lib/mail/header';
import { openTicket, requireMailWrite, requireSendOn } from '../../../../lib/mail/ticket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sends a draft ACE made, on his tap (4.21, Decision 31). Gmail call 6 only, once; the server never repeats it.
 * Gmail deletes a draft when it sends it, so the same request again answers `mail_gone` and sends nothing.
 */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireMailWrite();
  requireSendOn();
  const token = requireMailToken(req);
  const b = await readBody(req, MailSendRequest);
  openTicket(b.ticket, userId, b.draft_id);
  await sendDraft(token, b.draft_id);
  return json({ ok: true });
});
