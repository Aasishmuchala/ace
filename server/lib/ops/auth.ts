import { createHash, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../http';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * The bearer check of the ops routes (deep health, self-test). Constant time; an unset or short
 * `CRON_SECRET` (under 32 characters) refuses everything. Missing, wrong and unset all give the same 401.
 */
export function requireOpsSecret(req: Request): void {
  const secret = process.env.CRON_SECRET ?? '';
  const header = req.headers.get('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  const same = timingSafeEqual(digest(given), digest(secret));
  if (!same || secret.length < 32) throw new ApiError('unauthorized', 'Not authorised.');
}

/** Replaces every given secret in `text`. Used on every detail line a report carries. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) if (s.length >= 4) out = out.split(s).join('[redacted]');
  return out;
}
