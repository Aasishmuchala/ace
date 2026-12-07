import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Assistant } from '../../lib/assistant';
import { EVAL_CASES } from '../../lib/assistant/evals';
import { runEvalMode } from '../../lib/ops/eval';
import { STALE_AFTER_MS, sweepBeforeRun, sweepStaleUsers, TEMP_EMAIL, tempEmail, type AdminUserApi, type AdminUsers } from '../../lib/ops/selftest';
import { createMemoryStore } from '../../lib/store/memory';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

interface FakeUser {
  id: string;
  email: string | null;
  created_at: string | null;
}

/** A fake of the two admin calls, paged like the real one. */
function fakeAdminApi(users: FakeUser[]) {
  const alive = new Map(users.map((u) => [u.id, u]));
  const pagesRead: number[] = [];
  const api: AdminUserApi = {
    async listUsers(page, perPage) {
      pagesRead.push(page);
      return [...alive.values()].slice((page - 1) * perPage, page * perPage);
    },
    async deleteUser(id) {
      if (!alive.delete(id)) throw new Error('no such user');
    },
  };
  return { api, alive, pagesRead };
}

const user = (email: string | null, minutesOld: number): FakeUser => ({ id: randomUUID(), email, created_at: ago(minutesOld) });

describe('sweepStaleUsers', () => {
  it('the pattern is exactly what the generator makes', () => {
    for (let i = 0; i < 50; i++) expect(TEMP_EMAIL.test(tempEmail())).toBe(true);
    expect(STALE_AFTER_MS).toBe(600_000);
  });

  it('deletes a stale temporary user and nothing else', async () => {
    const generated = tempEmail();
    const stale = user(generated, 11);
    const keep = [
      user(tempEmail(), 9), // a temporary user 9 minutes old: maybe a run still going
      user('owner@example.com', 600),
      user('selftest-abc@ace.invalid.example.com', 600),
      user('xselftest-abc@ace.invalid', 600),
      user('selftest-abc@ace.invalid', 600), // the right domain, but not what the generator makes
      user(generated.toUpperCase(), 600), // differs only in letter case: the generator never makes it
      user(generated.replace('selftest-', 'SELFTEST-'), 600),
      user(`${generated}\n`, 600),
      user(` ${generated}`, 600),
      user(generated.replace('@ace.invalid', '@ACE.INVALID'), 600),
      user(null, 600),
      { id: randomUUID(), email: tempEmail(), created_at: null }, // no creation time: never stale
      { id: randomUUID(), email: tempEmail(), created_at: 'not a time' },
    ];
    const f = fakeAdminApi([stale, ...keep]);
    expect(await sweepStaleUsers(f.api, NOW)).toBe(1);
    expect(f.alive.has(stale.id)).toBe(false);
    for (const k of keep) expect(f.alive.has(k.id)).toBe(true);
  });

  it('a temporary user exactly 10 minutes old stays; one a moment older goes', async () => {
    const edge = user(tempEmail(), 10);
    const older: FakeUser = { id: randomUUID(), email: tempEmail(), created_at: new Date(NOW.getTime() - STALE_AFTER_MS - 1).toISOString() };
    const f = fakeAdminApi([edge, older]);
    expect(await sweepStaleUsers(f.api, NOW)).toBe(1);
    expect(f.alive.has(edge.id)).toBe(true);
    expect(f.alive.has(older.id)).toBe(false);
  });

  it('pages through the whole list before deleting, and sweeps the second page', async () => {
    const users: FakeUser[] = [];
    for (let i = 0; i < 5; i++) users.push(user(`person${i}@example.com`, 600));
    const onPageTwo = user(tempEmail(), 30);
    users.push(user('owner@example.com', 600), onPageTwo, user(tempEmail(), 45));
    const f = fakeAdminApi(users);
    expect(await sweepStaleUsers(f.api, NOW, 3)).toBe(2);
    expect(f.pagesRead).toEqual([1, 2, 3]);
    expect(f.alive.has(onPageTwo.id)).toBe(false);
    expect(f.alive.size).toBe(6);
  });
});

describe('the sweep before a run', () => {
  const admin = (over: Partial<AdminUsers> = {}): AdminUsers => ({
    async createUser() {
      return randomUUID();
    },
    async deleteUser() {},
    async purgeRows() {},
    async leftoverCount() {
      return 0;
    },
    ...over,
  });

  it('an admin without a sweep is fine; a failing sweep is a line, never a throw', async () => {
    expect(await sweepBeforeRun(admin(), () => NOW)).toEqual({ swept: 0, problem: null });
    expect(await sweepBeforeRun(admin({ sweepStale: async () => 2 }), () => NOW)).toEqual({ swept: 2, problem: null });
    const failed = await sweepBeforeRun(admin({ sweepStale: async () => { throw new Error('admin listUsers failed (500)'); } }), () => NOW);
    expect(failed).toEqual({ swept: 0, problem: 'the sweep of stale temporary users failed' });
    const clockBroke = await sweepBeforeRun(admin({ sweepStale: async () => 1 }), () => { throw new Error('clock broke'); });
    expect(clockBroke.problem).not.toBeNull();
  });

  const assistant: Assistant = {
    async reply() {
      throw new Error('not reached in these tests');
    },
  };
  const evalDeps = (a: AdminUsers, over: { clock?: () => number; budgetMs?: number } = {}) => ({
    admin: a,
    store: createMemoryStore(),
    assistant,
    deskAssistant: () => assistant,
    now: NOW,
    seed: async () => undefined,
    ...over,
  });

  it('eval mode sweeps first; when the sweep fails the run goes on and its cleanup says so', async () => {
    const order: string[] = [];
    const ok = await runEvalMode(evalDeps(admin({
      sweepStale: async () => (order.push('sweep'), 3),
      createUser: async () => (order.push('create'), randomUUID()),
    })));
    expect(order[0]).toBe('sweep');
    expect(ok.cleanup.detail).toContain('3 stale ones from an earlier run first');

    const bad = await runEvalMode(evalDeps(admin({ sweepStale: async () => { throw new Error('boom'); } })));
    expect(bad.results).toHaveLength(EVAL_CASES.length);
    expect(bad.cleanup.pass).toBe(false);
    expect(bad.cleanup.detail).toContain('the sweep of stale temporary users failed');
  });

  it("eval mode's time budget is 220 seconds", async () => {
    const run = async (elapsed: number) => {
      let first = true;
      const r = await runEvalMode(evalDeps(admin(), { clock: () => (first ? ((first = false), 0) : elapsed) }));
      return r.results.some((x) => x.detail.includes('time budget'));
    };
    expect(await run(220_000)).toBe(false);
    expect(await run(220_001)).toBe(true);
  });
});
