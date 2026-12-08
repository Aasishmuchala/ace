// The lent Google token (4.18, Decision 28): one header, read on six routes, used for that request only.
import { MAIL_MESSAGES } from '../contract';
import { ApiError } from '../http';
import { MAIL_TOKEN } from './gmail';

/** The `x-ace-mail` token when it has the shape of 4.18; anything else counts as absent. Never logged. */
export function mailToken(req: Request): string | null {
  const v = req.headers.get('x-ace-mail');
  return v !== null && MAIL_TOKEN.test(v) ? v : null;
}

/** The token, or 409 `mail_not_connected`. */
export function requireMailToken(req: Request): string {
  const t = mailToken(req);
  if (t === null) throw new ApiError('mail_not_connected', MAIL_MESSAGES.mail_not_connected);
  return t;
}
