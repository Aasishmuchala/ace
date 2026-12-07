import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createMemoryStore } from '../../lib/store/memory';
import type { Device } from '../../lib/store/types';

// `devices.apns_token` is unique across all users (4.2). The Supabase store upserts on it, so a token that is
// registered again by another user changes owner; the memory store has to do the same.

const TOKEN = 'ab'.repeat(32);
const device = (updated_at: string, env: Device['env'] = 'production'): Device => ({ apns_token: TOKEN, env, updated_at });

describe('a device token belongs to one user at a time (memory store)', () => {
  it('registering it for a second user takes it from the first', async () => {
    const store = createMemoryStore();
    const a = randomUUID();
    const b = randomUUID();
    await store.upsertDevice(a, device('2026-12-07T01:00:00.000Z'));
    await store.upsertDevice(b, device('2026-12-07T02:00:00.000Z', 'development'));
    expect(await store.listDevices(a)).toEqual([]);
    expect(await store.listDevices(b)).toEqual([device('2026-12-07T02:00:00.000Z', 'development')]);
  });

  it('the first user can no longer delete it, and registering it again for the same user keeps one row', async () => {
    const store = createMemoryStore();
    const a = randomUUID();
    const b = randomUUID();
    await store.upsertDevice(a, device('2026-12-07T01:00:00.000Z'));
    await store.upsertDevice(b, device('2026-12-07T02:00:00.000Z'));
    await store.deleteDevice(a, TOKEN);
    expect(await store.listDevices(b)).toHaveLength(1);
    await store.upsertDevice(b, device('2026-12-07T03:00:00.000Z'));
    expect(await store.listDevices(b)).toEqual([device('2026-12-07T03:00:00.000Z')]);
  });
});
