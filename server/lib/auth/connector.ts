import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { ApiError, storeMode } from '../http';
import { getStore } from '../store';
import { DEMO_USER_ID } from '../store/seed';
import { requireUser } from './index';
import type { ConnectorToken, Store } from '../store/types';

/** A connector key: `ace_` + 43 base64url characters (32 random bytes). */
export const CONNECTOR_TOKEN_PATTERN = /^ace_[A-Za-z0-9_-]{43}$/;

/** SHA-256 hex of a key: the only form of it that is ever stored. */
export function hashConnectorToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Makes a new key and stores its hash. The key itself is returned once and kept nowhere. */
export async function mintConnectorToken(
  store: Store,
  userId: string,
  label: string,
  now: Date,
): Promise<{ id: string; token: string }> {
  const token = `ace_${randomBytes(32).toString('base64url')}`;
  const row: ConnectorToken = {
    id: randomUUID(),
    token_hash: hashConnectorToken(token),
    label,
    created_at: now.toISOString(),
    last_used_at: null,
    revoked_at: null,
  };
  await store.insertConnectorToken(userId, row);
  return { id: row.id, token };
}

/** The bearer value of `Authorization`, or null. Only the header is read; never the query string or a cookie. */
export function bearerOf(req: Request): string | null {
  const header = req.headers.get('authorization');
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  return match ? (match[1] as string) : null;
}

const sameSecret = (a: string, b: string): boolean => {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
};

/** The app session for the key endpoints of 4.4. A connector key never passes here, whatever the session check says. */
export async function requireAppSession(req: Request): Promise<{ userId: string }> {
  const token = bearerOf(req);
  if (token !== null && token.startsWith('ace_')) throw new ApiError('unauthorized', 'Sign in again.');
  return requireUser(req);
}

/** The id reported for the dev bearer (memory mode only); it is not a stored key. */
export const DEV_TOKEN_ID = 'dev';

/**
 * Resolves the connector caller from `Authorization: Bearer ace_...`. Refuses (as `unauthorized`, with the
 * same message whatever the reason) a missing or malformed header, an unknown or revoked key, and anything
 * that is not a connector key, such as an app session token. In memory mode `ACE_DEV_TOKEN` maps to the demo user.
 * Marks the key used.
 */
export async function verifyConnector(req: Request, now: Date = new Date()): Promise<{ userId: string; tokenId: string }> {
  const refuse = () => new ApiError('unauthorized', 'Unauthorized.');
  const token = bearerOf(req);
  if (token === null) throw refuse();

  if (storeMode() === 'memory') {
    const dev = process.env.ACE_DEV_TOKEN;
    if (dev && sameSecret(token, dev)) return { userId: DEMO_USER_ID, tokenId: DEV_TOKEN_ID };
  }

  if (!CONNECTOR_TOKEN_PATTERN.test(token)) throw refuse();
  const store = getStore();
  const found = await store.findConnectorTokenByHash(hashConnectorToken(token));
  if (!found || found.token.revoked_at !== null) throw refuse();
  await store.touchConnectorToken(found.userId, found.token.id, now.toISOString());
  return { userId: found.userId, tokenId: found.token.id };
}
