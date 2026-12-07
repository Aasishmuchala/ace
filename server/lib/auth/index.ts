import { ApiError, storeMode } from '../http';
import { DEMO_USER_ID } from '../store/seed';
import { verifySession } from './session';

/** Resolves the caller from `Authorization: Bearer ...`. Memory mode: the dev token maps to the demo user. */
export async function requireUser(req: Request): Promise<{ userId: string }> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) throw new ApiError('unauthorized', 'Sign in again.');
  const token = (match[1] as string).trim();
  if (storeMode() === 'memory') {
    const dev = process.env.ACE_DEV_TOKEN;
    if (dev && token === dev) return { userId: DEMO_USER_ID };
    throw new ApiError('unauthorized', 'Sign in again.');
  }
  return verifySession(token);
}
