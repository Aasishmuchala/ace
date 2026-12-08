import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { runStoreContract } from '../../lib/store/contract';
import { createMemoryStore } from '../../lib/store/memory';
import { createSupabaseStore, dbError } from '../../lib/store/supabase';
import { verifySession } from '../../lib/auth/session';
import { ConstraintError } from '../../lib/store/types';
import { ApiError } from '../../lib/http';

describe('runStoreContract on the memory store', () => {
  it('has at least 15 checks and every one passes', async () => {
    const results = await runStoreContract(createMemoryStore(), randomUUID());
    expect(results.length).toBeGreaterThanOrEqual(15);
    expect(results.filter((r) => !r.pass)).toEqual([]);
    expect(new Set(results.map((r) => r.name)).size).toBe(results.length);
  });
  it('can run twice on the same user and store', async () => {
    const store = createMemoryStore();
    const u = randomUUID();
    expect((await runStoreContract(store, u)).filter((r) => !r.pass)).toEqual([]);
    expect((await runStoreContract(store, u)).filter((r) => !r.pass)).toEqual([]);
  });
  it('reports a failing store as failed checks, never as a throw', async () => {
    const broken = new Proxy(createMemoryStore(), {
      get: (t, k) => (k === 'getItem' ? async () => { throw new Error('boom'); } : (t as never)[k]),
    });
    const results = await runStoreContract(broken, randomUUID());
    expect(results.some((r) => !r.pass && r.detail.includes('boom'))).toBe(true);
  });
});

describe('supabase store without a database', () => {
  const saved = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY };
  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
  });
  afterEach(() => {
    if (saved.url !== undefined) process.env.SUPABASE_URL = saved.url;
    if (saved.key !== undefined) process.env.SUPABASE_SECRET_KEY = saved.key;
  });

  it('creating the store needs no environment', () => {
    expect(() => createSupabaseStore()).not.toThrow();
  });
  it('a method with an empty user id throws before any client is made', async () => {
    const s = createSupabaseStore();
    await expect(s.getSettings('')).rejects.toThrow('no user id');
    await expect(s.listItems('  ')).rejects.toThrow('no user id');
    await expect(s.claimSlot('', 'x', '2026-12-07')).rejects.toThrow('no user id');
    await expect(s.touchConnectorToken('', 'x', 't')).rejects.toThrow('no user id');
  });
  it('a missing configuration is a plain error that names no value', async () => {
    // service access (a secret key is set) with no URL; without the key the store is in session access (T42)
    process.env.SUPABASE_SECRET_KEY = 'placeholder-not-a-key';
    const s = createSupabaseStore();
    await expect(s.getSettings(randomUUID())).rejects.toThrow('not configured');
  });
  it('maps database errors by SQLSTATE', () => {
    expect(dbError('x', { code: '23505', message: 'duplicate key value violates unique constraint "items_user_day_slot_key"' })).toBeInstanceOf(ConstraintError);
    expect(dbError('x', { code: '23514', message: 'new row violates check constraint "items_chase_check"' })).toBeInstanceOf(ConstraintError);
    expect(dbError('x', { code: '23503', message: 'fk' })).toBeInstanceOf(ConstraintError);
    const plain = dbError('getItem', { code: '57014', message: 'canceled; secret-row-data' });
    expect(plain).not.toBeInstanceOf(ConstraintError);
    expect(plain.message).toBe('store.getItem: database error 57014');
  });
});

describe('verifySession refuses before any network call', () => {
  it('rejects a connector token, the dev token, junk and empty text', async () => {
    process.env.ACE_DEV_TOKEN = 'dev-token-for-test';
    try {
      for (const t of ['ace_abcdef', 'dev-token-for-test', 'not-a-jwt', '', '   ', 'a.b']) {
        await expect(verifySession(t)).rejects.toBeInstanceOf(ApiError);
        await expect(verifySession(t)).rejects.toMatchObject({ code: 'unauthorized' });
      }
    } finally {
      delete process.env.ACE_DEV_TOKEN;
    }
  });
  it('a JWT-shaped token with no configuration is unauthorized, not a crash', async () => {
    await expect(verifySession('aaa.bbb.ccc')).rejects.toMatchObject({ code: 'unauthorized' });
  });
});
