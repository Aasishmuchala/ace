import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as health } from '../../app/api/health/route';
import { POST as selftest } from '../../app/api/ops/selftest/route';
import type { Assistant } from '../../lib/assistant';
import { EVAL_CASES } from '../../lib/assistant/evals';
import { hashConnectorToken } from '../../lib/auth/connector';
import { createDomain } from '../../lib/domain';
import { readBucket, readDay, readPeople } from '../../lib/mcp/items';
import { runEvalMode } from '../../lib/ops/eval';
import { rekeyed } from '../../lib/ops/rekey';
import { CHECK_NAMES, runSelftest, type AdminUsers, type SelftestDeps } from '../../lib/ops/selftest';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, seedDesign } from '../../lib/store/seed';

const SECRET = 'x'.repeat(40);
const env = { ...process.env };
const req = (path: string, auth?: string, method = 'GET') =>
  new Request(`http://localhost${path}`, { method, headers: auth === undefined ? {} : { authorization: auth } });

beforeEach(() => {
  process.env.ACE_STORE = 'memory';
  process.env.CRON_SECRET = SECRET;
});
afterEach(() => {
  process.env = { ...env };
});

describe('bearer check', () => {
  const routes: [string, (r: Request) => Promise<Response>, string][] = [
    ['deep health', health as (r: Request) => Promise<Response>, '/api/health?deep=1'],
    ['self-test', selftest, '/api/ops/selftest'],
  ];
  for (const [name, fn, path] of routes) {
    const call = (auth?: string) => fn(req(path, auth, name === 'self-test' ? 'POST' : 'GET'));
    it(`${name}: missing header gives 401`, async () => {
      const r = await call();
      expect(r.status).toBe(401);
    });
    it(`${name}: wrong secret gives 401 with the same body`, async () => {
      const missing = await (await call()).text();
      const r = await call(`Bearer ${'y'.repeat(40)}`);
      expect(r.status).toBe(401);
      expect(await r.text()).toBe(missing);
    });
    it(`${name}: unset or short secret gives 401 even when it matches`, async () => {
      delete process.env.CRON_SECRET;
      expect((await call('Bearer ')).status).toBe(401);
      expect((await call('Bearer undefined')).status).toBe(401);
      process.env.CRON_SECRET = 'short';
      expect((await call('Bearer short')).status).toBe(401);
    });
  }
});

describe('health', () => {
  it('without deep still works with no header', async () => {
    const r = await (health as (r?: Request) => Promise<Response>)(req('/api/health'));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, store: 'memory' });
    expect((await (health as () => Promise<Response>)()).status).toBe(200);
  });
  it('deep with the secret reports the read', async () => {
    const r = await (health as (r: Request) => Promise<Response>)(req('/api/health?deep=1', `Bearer ${SECRET}`));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.deep).toBe(true);
    expect(typeof body.read_ms).toBe('number');
  });
});

describe('self-test route', () => {
  it('answers 404 in memory mode', async () => {
    const r = await selftest(req('/api/ops/selftest', `Bearer ${SECRET}`, 'POST'));
    expect(r.status).toBe(404);
  });
});

// ---- the self-test itself, with fakes ----

const PASSWORDS: string[] = [];
const TOKENS: string[] = [];

function fakes(over: Partial<SelftestDeps> = {}, adminOver: Partial<AdminUsers> = {}) {
  const store = createMemoryStore();
  const alive = new Set<string>();
  const purged: string[] = [];
  const deleted: string[] = [];
  const tokenOf = new Map<string, string>();
  const admin: AdminUsers = {
    async createUser(email, password) {
      PASSWORDS.push(password);
      const id = crypto.randomUUID();
      alive.add(id);
      tokenOf.set(email, `tok-${id}-SECRETTOKEN`);
      return id;
    },
    async deleteUser(id) {
      deleted.push(id);
      alive.delete(id);
    },
    async purgeRows(id) {
      purged.push(id);
    },
    async leftoverCount() {
      return alive.size;
    },
    ...adminOver,
  };
  const assistant: Assistant = {
    async reply(userId, text, now) {
      const m = await store.insertMessage(userId, { role: 'assistant', origin: 'chat', blocks: [{ type: 'text', text: 'Filed.' }], created_at: now.toISOString(), usage: { input: 10, output: 5, cache_read: 0, cache_write: 0, model: 'fake', calls: 1 } });
      return { userMessage: { id: 'u', role: 'user', origin: 'chat', created_at: now.toISOString(), blocks: [{ type: 'text', text }] }, assistantMessage: { id: m.id, role: 'assistant', origin: 'chat', created_at: m.created_at, blocks: m.blocks } };
    },
  };
  const userOf = new Map<string, string>(); // token -> user id
  const deps: SelftestDeps = {
    admin,
    store,
    makeDomain: createDomain,
    async signIn(email) {
      const t = tokenOf.get(email)!;
      TOKENS.push(t);
      userOf.set(t, t.split('-').slice(1, 6).join('-'));
      return t;
    },
    async rest(table, _q, token, init) {
      if (init?.method === 'POST') return { status: 403, body: { code: '42501' } };
      const uid = userOf.get(token)!;
      if (table === 'items') return { status: 200, body: (await store.listItems(uid)).map((i) => ({ id: i.id, user_id: uid })) };
      return { status: 403, body: { code: '42501' } };
    },
    async restAnon() {
      return { status: 200, body: [] };
    },
    origin: 'http://fake.invalid',
    // the fake origin: /api/mcp answers from the real read functions for the key's own user; /api/state refuses keys
    async http(url, init) {
      const path = new URL(url).pathname;
      const key = String((init.headers as Record<string, string>).authorization ?? '').replace('Bearer ', '');
      const found = await store.findConnectorTokenByHash(hashConnectorToken(key));
      if (path === '/api/state') return new Response(null, { status: 401 });
      if (!found) return new Response(null, { status: 401 });
      const { name, arguments: args } = JSON.parse(String(init.body)).params;
      const now = new Date();
      const out =
        name === 'ace_get_day' ? await readDay(store, found.userId, now)
        : name === 'ace_list_items' ? await readBucket(store, found.userId, now, args.bucket)
        : await readPeople(store, found.userId, now);
      return Response.json({ jsonrpc: '2.0', id: 1, result: { structuredContent: out, content: [{ type: 'text', text: JSON.stringify(out) }] } });
    },
    assistant,
    now: () => new Date(DEMO_NOW),
    ...over,
  };
  return { deps, store, alive, purged, deleted };
}

describe('runSelftest', () => {
  it('reports every check name and passes with good fakes', async () => {
    const { deps } = fakes();
    const report = await runSelftest(deps);
    expect(report.checks.map((c) => c.name)).toEqual([...CHECK_NAMES]);
    expect(report.checks.filter((c) => !c.pass)).toEqual([]);
    expect(report.pass).toBe(true);
    for (const c of report.checks) expect(typeof c.ms).toBe('number');
  });

  it('the ten simultaneous schedule check places exactly 3 on the memory store', async () => {
    const { deps } = fakes();
    const report = await runSelftest(deps);
    const c = report.checks.find((x) => x.name === 'ten simultaneous schedule today')!;
    expect(c.pass).toBe(true);
    expect(c.detail).toContain('3 placed');
    expect(report.checks.find((x) => x.name === 'ten simultaneous claims at the store')!.pass).toBe(true);
  });

  it('a failing check gives pass false and both users are still deleted', async () => {
    const { deps, alive, deleted, purged } = fakes({
      async rest() {
        throw new Error('network down');
      },
    });
    const report = await runSelftest(deps);
    expect(report.pass).toBe(false);
    expect(report.checks.find((c) => c.name === 'REST devices refused')!.pass).toBe(false);
    expect(deleted).toHaveLength(2);
    expect(purged).toHaveLength(2);
    expect(alive.size).toBe(0);
    expect(report.checks.find((c) => c.name === 'cleanup')!.pass).toBe(true);
  });

  it('a throw outside the checks still cleans up', async () => {
    let calls = 0;
    const { deps, alive, deleted } = fakes({
      now: () => {
        if (++calls > 0) throw new Error('clock broke');
        return new Date();
      },
    });
    const report = await runSelftest(deps);
    expect(report.pass).toBe(false);
    expect(alive.size).toBe(0);
    expect(deleted.length).toBeGreaterThanOrEqual(1);
  });

  it('fails the cleanup check when a user is left', async () => {
    const { deps } = fakes({}, { leftoverCount: async () => 1 });
    const report = await runSelftest(deps);
    expect(report.checks.find((c) => c.name === 'cleanup')!.pass).toBe(false);
    expect(report.pass).toBe(false);
  });

  it('a REST read that returns rows for connector_tokens fails', async () => {
    const { deps } = fakes();
    const rest = deps.rest;
    deps.rest = async (table, q, token) => (table === 'connector_tokens' ? { status: 200, body: [{ id: 'x' }] } : rest(table, q, token));
    const report = await runSelftest(deps);
    expect(report.checks.find((c) => c.name === 'REST connector_tokens refused')!.pass).toBe(false);
  });

  it('a missing publishable key fails the sign-in and REST checks with a clear detail', async () => {
    const { deps } = fakes({
      async signIn() {
        throw new Error('SUPABASE_PUBLISHABLE_KEY is not set');
      },
    });
    const report = await runSelftest(deps);
    expect(report.checks.find((c) => c.name === 'sign in both users')!.detail).toContain('SUPABASE_PUBLISHABLE_KEY');
    expect(report.checks.find((c) => c.name === 'REST devices refused')!.pass).toBe(false);
    expect(report.checks.find((c) => c.name === 'store contract')!.pass).toBe(true);
  });

  it('the serialized report holds no password and no token, even when an error carries one', async () => {
    const { deps } = fakes();
    const rest = deps.rest;
    deps.rest = async (table, q, token) => {
      if (table === 'devices') throw new Error(`boom with ${token}`);
      return rest(table, q, token);
    };
    deps.secrets = () => ['the-cron-secret-value'];
    const report = await runSelftest(deps);
    const text = JSON.stringify(report);
    expect(PASSWORDS.length).toBeGreaterThan(0);
    for (const p of PASSWORDS) expect(text).not.toContain(p);
    for (const t of TOKENS) expect(text).not.toContain(t);
    expect(text).toContain('[redacted]');
  });
});

describe('eval mode', () => {
  it('returns one row per case and deletes its users', async () => {
    const f = fakes();
    const seeded: string[] = [];
    const report = await runEvalMode({
      admin: f.deps.admin,
      store: f.store,
      assistant: f.deps.assistant,
      now: new Date(DEMO_NOW),
      seed: async (store, id) => {
        seeded.push(id);
        await seedDesign(rekeyed(store), id);
      },
    });
    expect(report.results).toHaveLength(EVAL_CASES.length);
    expect(report.total).toBe(EVAL_CASES.length);
    expect(seeded).toHaveLength(EVAL_CASES.length);
    expect(f.deleted.sort()).toEqual([...seeded].sort());
    expect(f.alive.size).toBe(0);
    expect(report.cleanup.pass).toBe(true);
  });

  it('stops starting cases when the time budget is used up, and still deletes users', async () => {
    const f = fakes();
    let t = 0;
    const report = await runEvalMode({
      admin: f.deps.admin,
      store: f.store,
      assistant: f.deps.assistant,
      now: new Date(DEMO_NOW),
      seed: async () => undefined,
      budgetMs: 100,
      clock: () => (t += 60),
    });
    expect(report.results).toHaveLength(EVAL_CASES.length);
    expect(report.results.some((r) => r.detail.includes('time budget'))).toBe(true);
    expect(f.alive.size).toBe(0);
  });
});

describe('rekeyed seed', () => {
  it('turns the readable seed ids into uuids and keeps the references', async () => {
    const store = createMemoryStore();
    const id = crypto.randomUUID();
    await seedDesign(rekeyed(store), id);
    const items = await store.listItems(id);
    expect(items.length).toBeGreaterThan(10);
    for (const i of items) expect(i.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
    const people = await store.listPeople(id);
    expect(items.filter((i) => i.person_id).every((i) => people.some((p) => p.id === i.person_id))).toBe(true);
  });
});

describe('the three isolation checks', () => {
  const find = (r: { checks: { name: string; pass: boolean; detail: string }[] }, name: string) => r.checks.find((c) => c.name === name)!;
  const INSERT = "REST insert with another user's id refused";
  const ANON = 'REST with the publishable key alone returns nothing';
  const CONN = 'connector isolation';

  it('all three pass with good fakes', async () => {
    const report = await runSelftest(fakes().deps);
    for (const n of [INSERT, ANON, CONN]) expect(find(report, n).pass, `${n}: ${find(report, n).detail}`).toBe(true);
    expect(find(report, ANON).detail).toContain('connector_tokens 200');
  });

  it('insert as another user fails when the endpoint accepts it', async () => {
    const f = fakes();
    const rest = f.deps.rest;
    f.deps.rest = async (t, q, tok, init) => (init?.method === 'POST' ? { status: 201, body: null } : rest(t, q, tok, init));
    expect(find(await runSelftest(f.deps), INSERT).pass).toBe(false);
  });

  it('insert as another user fails when the row lands in the other store even if the answer is an error', async () => {
    const f = fakes();
    const rest = f.deps.rest;
    f.deps.rest = async (t, q, tok, init) => {
      if (init?.method === 'POST') {
        const b = init.body as { user_id: string; title: string };
        await f.store.insertItem(b.user_id, { id: crypto.randomUUID(), kind: 'do', title: b.title, short_title: null, status: 'open', person_id: null, due_date: null, est_minutes: null, window_label: null, day: null, slot: null, slip_count: 0, needs_choice: false, decision: null, source: 'app', chase_count: 0, last_chased_at: null, created_at: DEMO_NOW, updated_at: DEMO_NOW, done_at: null });
        return { status: 403, body: null };
      }
      return rest(t, q, tok, init);
    };
    expect(find(await runSelftest(f.deps), INSERT).pass).toBe(false);
  });

  it('the publishable key alone passes on 401 and fails on a 200 with rows', async () => {
    const f = fakes();
    f.deps.restAnon = async () => ({ status: 401, body: { message: 'no' } });
    expect(find(await runSelftest(f.deps), ANON).pass).toBe(true);
    const g = fakes();
    g.deps.restAnon = async (t) => (t === 'messages' ? { status: 200, body: [{ id: 1 }] } : { status: 200, body: [] });
    const bad = find(await runSelftest(g.deps), ANON);
    expect(bad.pass).toBe(false);
    expect(bad.detail).toContain('messages 200');
  });

  it('connector isolation fails when one key shows the other user\'s marker', async () => {
    const f = fakes();
    const http = f.deps.http;
    f.deps.http = async (url, init) => {
      const res = await http(url, init);
      if (new URL(url).pathname !== '/api/mcp') return res;
      const body = JSON.parse(await res.text());
      const titles: string[] = [];
      for (const u of f.alive) for (const i of await f.store.listItems(u)) titles.push(i.title);
      body.result.content[0].text += titles.join(' ');
      return Response.json(body);
    };
    const r = find(await runSelftest(f.deps), CONN);
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("data");
  });

  it('connector isolation fails when the state route accepts a connector key, or a call is not 200', async () => {
    const f = fakes();
    const http = f.deps.http;
    f.deps.http = async (url, init) => (new URL(url).pathname === '/api/state' ? new Response('{}', { status: 200 }) : http(url, init));
    expect(find(await runSelftest(f.deps), CONN).detail).toContain('/api/state');
    const g = fakes();
    g.deps.http = async () => new Response(null, { status: 500 });
    expect(find(await runSelftest(g.deps), CONN).pass).toBe(false);
  });

  it('a hanging origin is a failed check, not a thrown self-test, and the keys stay out of the report', async () => {
    const f = fakes();
    let seenKey = '';
    f.deps.http = async (_u, init) => {
      seenKey = String((init.headers as Record<string, string>).authorization).replace('Bearer ', '');
      throw new Error(`timeout calling with ${seenKey}`);
    };
    const report = await runSelftest(f.deps);
    expect(find(report, CONN).pass).toBe(false);
    expect(seenKey.startsWith('ace_')).toBe(true);
    expect(JSON.stringify(report)).not.toContain(seenKey);
    expect(report.checks.at(-1)!.name).toBe('cleanup');
  });
});
