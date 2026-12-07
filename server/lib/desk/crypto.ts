import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { storeMode } from '../http';
import { DeskError } from './errors';

// The desk key at rest (4.12): AES-256-GCM, 12 random bytes of IV, additional data `ace-desk-v1:{userId}`,
// written as `v1.{iv}.{ciphertext}.{tag}` with base64url parts.

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const aad = (userId: string) => Buffer.from(`ace-desk-v1:${userId}`, 'utf8');

function checkSecret(secret: Buffer): void {
  if (!Buffer.isBuffer(secret) || secret.length !== 32) throw new Error('desk seal: the secret must be 32 bytes');
}

export function sealKey(key: string, userId: string, secret: Buffer): string {
  checkSecret(secret);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', secret, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(userId));
  const ct = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), ct.toString('base64url'), tag.toString('base64url')].join('.');
}

const B64URL = /^[A-Za-z0-9_-]+$/;

/** Reverses sealKey. Throws on any mismatch: another user, another secret, an altered part, a wrong layout. */
export function openKey(sealed: string, userId: string, secret: Buffer): string {
  checkSecret(secret);
  const fail = () => new Error('desk seal: the sealed key does not open');
  if (typeof sealed !== 'string') throw fail();
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw fail();
  const [, ivText, ctText, tagText] = parts as [string, string, string, string];
  if (![ivText, ctText, tagText].every((p) => B64URL.test(p))) throw fail();
  const iv = Buffer.from(ivText, 'base64url');
  const ct = Buffer.from(ctText, 'base64url');
  const tag = Buffer.from(tagText, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ct.length === 0) throw fail();
  try {
    const decipher = createDecipheriv('aes-256-gcm', secret, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad(userId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    throw fail();
  }
}

/** The built-in secret of memory mode: SHA-256 of `ace-dev`. Never used on Supabase. */
export const DEV_DESK_SECRET: Buffer = createHash('sha256').update('ace-dev', 'utf8').digest();

/**
 * The sealing secret. Memory mode: the dev secret. Supabase mode: the 32 bytes of `DESK_KEY_SECRET` (base64);
 * missing or another length is `desk_not_ready`.
 */
export function loadDeskSecret(mode: 'memory' | 'supabase' = storeMode(), raw: string | undefined = process.env.DESK_KEY_SECRET): Buffer {
  if (mode === 'memory') return DEV_DESK_SECRET;
  const t = (raw ?? '').trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(t)) throw new DeskError('desk_not_ready');
  const b = Buffer.from(t, t.includes('-') || t.includes('_') ? 'base64url' : 'base64');
  if (b.length !== 32) throw new DeskError('desk_not_ready');
  return b;
}
