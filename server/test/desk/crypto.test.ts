import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DeskError, loadDeskSecret, openKey, sealKey } from '../../lib/desk';

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const U = '00000000-0000-4000-8000-00000000ace0';
const S = randomBytes(32);
const SEALED = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/;

const flip = (part: string) => {
  const b = Buffer.from(part, 'base64url');
  b[0] = (b[0] as number) ^ 1;
  return b.toString('base64url');
};

describe('sealKey and openKey', () => {
  const sealed = sealKey(K, U, S);

  it('round-trips', () => {
    expect(openKey(sealed, U, S)).toBe(K);
  });
  it('has the v1 layout with parts of 16, 60 and 22 characters', () => {
    expect(sealed).toMatch(SEALED);
    expect(sealed.split('.').map((p) => p.length)).toEqual([2, 16, 60, 22]);
  });
  it('the sealed text does not contain the key or any part of it', () => {
    for (const part of [K, 'abcdefghij', 'ABCDEFGHIJ', '0123456789', K.slice(5)]) expect(sealed).not.toContain(part);
  });
  it('a fresh IV each time', () => {
    expect(sealKey(K, U, S)).not.toBe(sealed);
  });
  it('another user cannot open it', () => {
    expect(() => openKey(sealed, '11111111-1111-4111-8111-111111111111', S)).toThrow();
  });
  it('another secret cannot open it', () => {
    expect(() => openKey(sealed, U, randomBytes(32))).toThrow();
  });
  it('an altered tag, ciphertext or IV does not open', () => {
    const [v, iv, ct, tag] = sealed.split('.') as [string, string, string, string];
    expect(() => openKey([v, iv, ct, flip(tag)].join('.'), U, S)).toThrow();
    expect(() => openKey([v, iv, flip(ct), tag].join('.'), U, S)).toThrow();
    expect(() => openKey([v, flip(iv), ct, tag].join('.'), U, S)).toThrow();
  });
  it('a wrong layout does not open, and the error carries no key', () => {
    for (const bad of ['', 'v1', sealed.replace('v1.', 'v2.'), `${sealed}.x`, sealed.slice(0, -1), sealed.replace(/\./g, ':')]) {
      try {
        openKey(bad, U, S);
        expect.unreachable();
      } catch (e) {
        expect(String((e as Error).message)).not.toContain(K);
      }
    }
  });
  it('refuses a secret that is not 32 bytes', () => {
    expect(() => sealKey(K, U, randomBytes(16))).toThrow();
  });
});

describe('the sealing secret', () => {
  it('memory mode uses the SHA-256 of ace-dev', () => {
    expect(loadDeskSecret('memory', undefined).equals(createHash('sha256').update('ace-dev').digest())).toBe(true);
  });
  it('supabase mode without a secret, or with the wrong length, is desk_not_ready', () => {
    for (const raw of [undefined, '', 'not base64 !', randomBytes(16).toString('base64'), randomBytes(48).toString('base64')]) {
      try {
        loadDeskSecret('supabase', raw);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(DeskError);
        expect((e as DeskError).code).toBe('desk_not_ready');
        expect((e as DeskError).message).toBe('The desk connection is not set up yet.');
      }
    }
  });
  it('supabase mode takes 32 bytes of base64', () => {
    const b = randomBytes(32);
    expect(loadDeskSecret('supabase', b.toString('base64')).equals(b)).toBe(true);
    expect(loadDeskSecret('supabase', b.toString('base64url')).equals(b)).toBe(true);
  });
});
