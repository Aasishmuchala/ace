import { describe, expect, it } from 'vitest';
import { connectDesk, ensureDesk, type DeskEnv } from '../../lib/desk';
import overview from '../../lib/desk/fixtures/overview.json';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID, seedEmpty } from '../../lib/store/seed';

// The digest is checked against its own shape before it is stored (4.12: an expected field missing is a desk that did not answer).

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const C = JSON.stringify({ app: 'sthyra-desk', v: 1, address: 'https://sthyra-desk.vercel.app/api/v1', key: K });
const T0 = '2026-12-07T02:30:00.000Z';
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();
const U = DEMO_USER_ID;

/** A desk that answers each path from `answers`: a value, or a thrown `DeskError`. Records the paths asked. */
async function setup(answers: (path: string) => unknown) {
  const store = createMemoryStore();
  await seedEmpty(store);
  const seen: string[] = [];
  const env: DeskEnv = {
    allowedHosts: ['sthyra-desk.vercel.app'],
    secret: () => Buffer.alloc(32, 7),
    client: () => ({
      get: async (path: string) => {
        seen.push(path);
        return answers(path);
      },
    }),
  };
  return { store, env, seen };
}

const ROOT = { version: 1, desk: 'Test desk' };

describe('a desk answer that does not fit the digest', () => {
  const badDay = () => {
    const o = structuredClone(overview) as { deadlines: { week: { due_on: string }[] } };
    expect(o.deadlines.week.length).toBeGreaterThan(0);
    (o.deadlines.week[0] as { due_on: string }).due_on = 'next week';
    return o;
  };

  it('is not stored: the desk counts as not answering for one minute', async () => {
    const t = await setup((path) => (path === '' ? ROOT : path === '/overview' ? badDay() : { items: [] }));
    await connectDesk(t.store, U, C, new Date(T0), t.env);
    expect(t.seen).toEqual(['', '/overview', '/deliverables']);
    const conn = await t.store.getDesk(U);
    expect(conn?.digest).toBeNull();
    expect(conn?.digest_at).toBeNull();
    expect(conn?.retry_at).toBe(at(1));

    // state reads inside the wait do not ask again (before: two calls on every state read, for ever)
    await ensureDesk(t.store, U, new Date(at(0.3)), t.env);
    await ensureDesk(t.store, U, new Date(at(0.6)), t.env);
    expect(t.seen).toHaveLength(3);
  });

  it('the same answers with a real day are stored', async () => {
    const t = await setup((path) => (path === '' ? ROOT : path === '/overview' ? structuredClone(overview) : { items: [] }));
    await connectDesk(t.store, U, C, new Date(T0), t.env);
    const conn = await t.store.getDesk(U);
    expect(conn?.digest?.counts.projects).toBe(overview.counts.projects);
    expect(conn?.digest_at).toBe(T0);
    expect(conn?.retry_at).toBeNull();
  });
});
