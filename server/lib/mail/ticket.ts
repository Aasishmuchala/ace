// The send ticket (4.21): proof that ACE made this draft itself, for him, minutes ago. Signed with the turn
// secret; it holds no token and no address. Also the two settings of 4.18 that decide what the routes may do.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { MAIL_MESSAGES, NOT_READY_MESSAGES } from '../contract';
import { turnSecret } from '../assistant/relay';
import { ApiError } from '../http';
import { MailError } from './gmail';

/** A ticket is good for 10 minutes; one issued more than a minute ahead of this server's clock is not valid. */
export const TICKET_MS = 10 * 60_000;
const AHEAD_MS = 60_000;
const TICKET = /^v1\.(\d{1,16})\.([A-Za-z0-9_-]{43})$/;

/** `ACE_MAIL_SEND=off` removes Send; anything else leaves it on. */
export const sendIsOn = (): boolean => (process.env.ACE_MAIL_SEND ?? '').trim().toLowerCase() !== 'off';

/** Health's `mail` (4.18): `off` when draft and send cannot be signed, `drafts` when Send is off, else `ready`. */
export function mailHealth(): 'ready' | 'drafts' | 'off' {
  if (turnSecret() === null) return 'off';
  return sendIsOn() ? 'ready' : 'drafts';
}

/** The turn secret, or 503 `not_ready` (a Supabase server with no usable `ACE_TURN_SECRET`). */
function secret(): Buffer {
  const s = turnSecret();
  if (s === null) throw new ApiError('not_ready', NOT_READY_MESSAGES.part);
  return s;
}

/** Draft and send need the secret: 503 `not_ready` without it. */
export function requireMailWrite(): void {
  secret();
}

/** Send must be on: 409 `mail_send_off` otherwise, before any Gmail call. */
export function requireSendOn(): void {
  if (!sendIsOn()) throw new MailError('mail_send_off');
}

const mac = (key: Buffer, userId: string, draftId: string, issued: string): Buffer =>
  createHmac('sha256', key).update(`mail-send\n${userId}\n${draftId}\n${issued}`, 'utf8').digest();

/** `v1.{issued_ms}.{mac}` for this user and this draft. */
export function signTicket(userId: string, draftId: string, issuedMs: number = Date.now()): string {
  const issued = String(Math.trunc(issuedMs));
  return `v1.${issued}.${mac(secret(), userId, draftId, issued).toString('base64url')}`;
}

/**
 * Checks a ticket for this user and this draft on this server's real clock. A bad one is 400 "That send is not
 * valid."; one older than 10 minutes is 400 "That send ran out of time. Open the reply again." The mac is checked
 * first, so a forged ticket never learns about time.
 */
export function openTicket(ticket: string, userId: string, draftId: string, nowMs: number = Date.now()): void {
  const key = secret();
  const m = typeof ticket === 'string' ? TICKET.exec(ticket) : null;
  const bad = () => new ApiError('bad_request', MAIL_MESSAGES.ticket_bad);
  if (!m) throw bad();
  const issued = m[1] as string;
  if (String(Number(issued)) !== issued) throw bad();
  const given = Buffer.from(m[2] as string, 'base64url');
  const expected = mac(key, userId, draftId, issued);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw bad();
  // the 43rd character carries 2 spare bits: only the canonical spelling is accepted
  if (given.toString('base64url') !== m[2]) throw bad();
  const age = nowMs - Number(issued);
  if (age < -AHEAD_MS) throw bad();
  if (age > TICKET_MS) throw new ApiError('bad_request', MAIL_MESSAGES.ticket_old);
}
