import { describe, expect, it } from 'vitest';
import { DeskError, connectDesk, deskReader, ensureDesk, refreshDesk, type DeskEnv } from '../../lib/desk';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID, seedEmpty } from '../../lib/store/seed';

// The outcome table of 4.12, applied to answers the fake desk never gives.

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
const notFound = (): never => {
  throw new DeskError('not_found');
};

describe('404 from the desk', () => {
  it('on a fixed path is a desk that does not answer: one minute wait, and it does not count as an answer', async () => {
    const t = await setup((path) => (path === '' ? ROOT : notFound()));
    await connectDesk(t.store, U, C, new Date(T0), t.env);
    expect(t.seen).toEqual(['', '/overview']);
    expect((await t.store.getDesk(U))?.retry_at).toBe(at(1));

    // inside the wait: a state read, a refresh and the assistant's reader make no call
    await ensureDesk(t.store, U, new Date(at(0.5)), t.env);
    await expect(refreshDesk(t.store, U, new Date(at(0.6)), t.env)).rejects.toMatchObject({ code: 'desk_busy' });
    const r = deskReader(t.store, t.env);
    expect(await r.overview(U, new Date(at(0.7)))).toEqual({ error: 'desk_busy' });
    expect(t.seen).toHaveLength(2);

    // after it: `/projects` is asked once, answers 404, and the wait starts again
    expect(await r.project(U, 'lake', new Date(at(2)))).toEqual({ error: 'desk_unreachable' });
    expect(t.seen).toEqual(['', '/overview', '/projects']);
    const conn = await t.store.getDesk(U);
    expect(conn?.retry_at).toBe(at(3));
    expect(conn?.last_ok_at).toBe(T0); // the root at connect; no 404 since
  });

  it('a refresh that meets a 404 answers desk_unreachable, never not_found', async () => {
    const t = await setup((path) => (path === '' ? ROOT : notFound()));
    await connectDesk(t.store, U, C, new Date(T0), t.env);
    await expect(refreshDesk(t.store, U, new Date(at(5)), t.env)).rejects.toMatchObject({ code: 'desk_unreachable' });
  });

  it('on one project is not_found for desk_project: the desk answered, no wait', async () => {
    const list = { items: [{ code: 'A-1', name: 'Lake House', client_name: 'Rao' }] };
    const t = await setup((path) => (path === '' ? ROOT : path === '/projects' ? list : notFound()));
    await connectDesk(t.store, U, C, new Date(T0), t.env);
    await t.store.patchDesk(U, { retry_at: null });
    const r = deskReader(t.store, t.env);
    expect(await r.project(U, 'lake', new Date(at(2)))).toEqual({ error: 'not_found', projects: [{ code: 'A-1', name: 'Lake House' }] });
    expect(t.seen.slice(-2)).toEqual(['/projects', '/projects/A-1']);
    const conn = await t.store.getDesk(U);
    expect(conn?.retry_at).toBeNull();
    expect(conn?.last_ok_at).toBe(at(2));
  });
});
