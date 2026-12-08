import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDomain } from '../../lib/domain';
import { getState } from '../../lib/domain/state';
import { deskReader } from '../../lib/desk/service';
import { requireUser } from '../../lib/auth';
import { ApiError, handle, json, NotReadyError } from '../../lib/http';
import { storeAccess } from '../../lib/store';
import { accessMode, createSupabaseStore, storeFailure } from '../../lib/store/supabase';
import { ConstraintError, StoreError, type Store } from '../../lib/store/types';

// T42, Decision 27: with no secret key the server reaches the database as the signed-in user. Everything here
// runs against a fake of `@supabase/supabase-js`: no network, no real project, no real key or token.

const h = vi.hoisted(() => {
  interface Query {
    key: string;
    token: string | null;
    table: string;
    calls: string[];
    args: unknown[][];
    payload?: unknown;
  }
  type Answer = { data?: unknown; error?: unknown; status?: number; count?: number };
  const state = {
    log: [] as Query[],
    made: [] as { key: string; auth: string | null }[],
    users: new Map<string, string>(),
    getUser: [] as { key: string; token: string }[],
    delay: 0,
    respond: null as null | ((q: Query) => Answer | undefined),
  };
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

  function answer(q: Query): Answer {
    const custom = state.respond?.(q);
    if (custom) return { data: null, error: null, status: 200, ...custom };
    if (q.calls.includes('single')) {
      const t = '2026-12-08T04:00:00.000Z';
      return { data: { id: id(), created_at: t, updated_at: t, ...(q.payload as object) }, error: null, status: 201 };
    }
    if (q.calls.includes('maybeSingle')) return { data: null, error: null, status: 200 };
    return { data: [], error: null, status: 200, count: 0 };
  }

  function createClient(_url: string, key: string, opts?: { global?: { headers?: Record<string, string> } }) {
    const auth = opts?.global?.headers?.Authorization ?? null;
    state.made.push({ key, auth });
    const token = auth === null ? null : auth.replace(/^Bearer /, '');
    return {
      auth: {
        async getUser(t: string) {
          state.getUser.push({ key, token: t });
          const uid = state.users.get(t);
          return uid ? { data: { user: { id: uid } }, error: null } : { data: { user: null }, error: { status: 401 } };
        },
      },
      from(table: string) {
        const q: Query = { key, token, table, calls: [], args: [] };
        const builder: object = new Proxy(
          {},
          {
            get(_t, prop) {
              if (prop === 'then') {
                return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
                  state.log.push(q);
                  const wait = state.delay > 0 ? new Promise((r) => setTimeout(r, state.delay)) : Promise.resolve();
                  return wait.then(() => answer(q)).then(ok, bad);
                };
              }
              return (...a: unknown[]) => {
                q.calls.push(String(prop));
                q.args.push(a);
                if (prop === 'insert' || prop === 'upsert' || prop === 'update') q.payload = a[0];
                return builder;
              };
            },
          },
        );
        return builder;
      },
    };
  }
  return { state, createClient };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: h.createClient }));

type Q = (typeof h.state.log)[number];
/** The user id a query is limited to: its `.eq('user_id', …)` filter, or the `user_id` it writes. */
const userOf = (q: Q): string | null => {
  const i = q.args.findIndex((a, k) => q.calls[k] === 'eq' && a[0] === 'user_id');
  if (i >= 0) return q.args[i]![1] as string;
  const p = q.payload as { user_id?: string } | undefined;
  return p?.user_id ?? null;
};

const jwt = (s: string) => `${'h'.repeat(12)}.${s.repeat(24)}.${'s'.repeat(16)}`;
const TA = jwt('a');
const TB = jwt('b');
const TC = jwt('c');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-08T04:30:00Z');
const PUBLISHABLE = 'pk-placeholder';
const SECRET = 'sk-placeholder';

const env = { ...process.env };
beforeEach(() => {
  process.env.ACE_STORE = 'supabase';
  process.env.SUPABASE_URL = 'https://db.example.invalid';
  process.env.SUPABASE_PUBLISHABLE_KEY = PUBLISHABLE;
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.ACE_DEV_TOKEN;
  h.state.log.length = 0;
  h.state.made.length = 0;
  h.state.getUser.length = 0;
  h.state.users = new Map([[TA, U1], [TB, U1], [TC, U2]]);
  h.state.delay = 0;
  h.state.respond = null;
});
afterEach(() => {
  process.env = { ...env };
  vi.restoreAllMocks();
});

const req = (token: string, extra: Record<string, string> = {}) =>
  new Request('http://localhost/api/test', { method: 'POST', headers: { authorization: `Bearer ${token}`, ...extra } });

/** A store whose session clients come from a recording fake factory. */
function recordingStore(): { store: Store; made: string[] } {
  const made: string[] = [];
  const store = createSupabaseStore({
    sessionClient: (token) => {
      made.push(token);
      return h.createClient('https://db.example.invalid', PUBLISHABLE, { global: { headers: { Authorization: `Bearer ${token}` } } }) as never;
    },
  });
  return { store, made };
}

describe('access mode', () => {
  it('is service only when the secret key is set and not empty', () => {
    process.env.SUPABASE_SECRET_KEY = SECRET;
    expect(accessMode()).toBe('service');
    for (const v of [undefined, '', '   ']) {
      if (v === undefined) delete process.env.SUPABASE_SECRET_KEY;
      else process.env.SUPABASE_SECRET_KEY = v;
      expect(accessMode()).toBe('session');
    }
  });

  it('storeAccess names memory, service and session', () => {
    expect(storeAccess()).toBe('session');
    process.env.SUPABASE_SECRET_KEY = SECRET;
    expect(storeAccess()).toBe('service');
    process.env.ACE_STORE = 'memory';
    expect(storeAccess()).toBe('memory');
  });
});

describe('session access: whose token each query carries', () => {
  it('two interleaved requests with different tokens each use their own client, also for work waiting in the per-user queue', async () => {
    const { store, made } = recordingStore();
    const domain = createDomain(store);
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      const out = await domain.runOp(userId, 'add_item', { kind: 'decide', title: r.headers.get('x-title') }, { now: NOW, actor: 'app' });
      await getState(store, userId, NOW);
      return json({ ok: out.ok });
    });
    h.state.delay = 3;

    const [ra, rb] = await Promise.all([route(req(TA, { 'x-title': 'From A' })), route(req(TB, { 'x-title': 'From B' }))]);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);

    // one client per request, made from that request's own token
    expect(made.sort()).toEqual([TA, TB].sort());
    // every query went out as one of the two, never with the publishable key alone
    expect(h.state.log.length).toBeGreaterThan(12);
    expect(h.state.log.every((q) => q.token === TA || q.token === TB)).toBe(true);
    // the item each request filed carries that request's token
    const insertOf = (title: string) => h.state.log.find((q) => q.table === 'items' && q.calls[0] === 'insert' && (q.payload as { title: string }).title === title)!;
    expect(insertOf('From A').token).toBe(TA);
    expect(insertOf('From B').token).toBe(TB);

    // the two requests really did interleave on the wire (A, then B, then A again, or the other way round)
    const seq = h.state.log.map((q) => q.token);
    const alternates = seq.some((t, i) => seq.slice(i + 1).some((u, j) => u !== t && seq.slice(i + j + 2).includes(t as string)));
    expect(alternates).toBe(true);

    // the second request's queued op ran only after the first one's insert, and still with its own token
    const firstIdx = Math.min(h.state.log.indexOf(insertOf('From A')), h.state.log.indexOf(insertOf('From B')));
    const second = h.state.log[firstIdx]!.token === TA ? TB : TA;
    const secondOp = h.state.log.findIndex((q) => q.token === second && q.table === 'items' && q.calls[0] === 'insert');
    const secondRollover = h.state.log.findIndex((q, i) => i < secondOp && q.token === second && q.table === 'settings' && q.calls[0] === 'upsert');
    expect(secondRollover).toBeGreaterThan(firstIdx);
  });

  it('two users at the same moment: each query is filtered on, and sent as, its own user', async () => {
    const { store, made } = recordingStore();
    const domain = createDomain(store);
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      await domain.ensureRollover(userId, NOW);
      await getState(store, userId, NOW);
      return json({ ok: true });
    });
    h.state.delay = 2;
    await Promise.all([route(req(TA)), route(req(TC)), route(req(TA))]);
    expect(made.sort()).toEqual([TA, TA, TC].sort());
    for (const q of h.state.log) {
      expect(userOf(q)).toBe(q.token === TC ? U2 : U1);
    }
  });

  it('the default client is made from the publishable key and his token, once per request', async () => {
    const store = createSupabaseStore();
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      await getState(store, userId, NOW);
      await store.listPeople(userId);
      return json({ ok: true });
    });
    expect((await route(req(TA))).status).toBe(200);
    const sessionClients = h.state.made.filter((m) => m.auth !== null);
    expect(sessionClients).toEqual([{ key: PUBLISHABLE, auth: `Bearer ${TA}` }]);
    expect(h.state.made.every((m) => m.key === PUBLISHABLE)).toBe(true);
    expect(h.state.log.every((q) => q.token === TA && q.key === PUBLISHABLE)).toBe(true);
  });

  it('verifySession asks with the publishable-key client', async () => {
    const route = handle(async (r: Request) => json(await requireUser(r)));
    const res = await route(req(TC));
    expect(await res.json()).toEqual({ userId: U2 });
    expect(h.state.getUser).toEqual([{ key: PUBLISHABLE, token: TC }]);
  });

  it('a token that does not verify is unauthorized and makes no database client', async () => {
    const { store, made } = recordingStore();
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      return json(await store.getSettings(userId));
    });
    const res = await route(req(jwt('z')));
    expect(res.status).toBe(401);
    expect(made).toEqual([]);
    expect(h.state.log).toEqual([]);
  });

  it('a store call with no token in scope is NotReadyError, inside or outside a request', async () => {
    const { store, made } = recordingStore();
    await expect(store.getSettings(U1)).rejects.toBeInstanceOf(NotReadyError);
    const route = handle(async (_r: Request) => json(await store.listItems(U1)));
    const res = await route(req(TA)); // the header alone is not a verified token
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: 'not_ready', message: 'This part is not set up yet.', details: {} } });
    expect(made).toEqual([]);
  });

  it('a token never outlives its request', async () => {
    const { store, made } = recordingStore();
    await handle(async (r: Request) => (await requireUser(r), json({})))(req(TA));
    const res = await handle(async (_r: Request) => json(await store.getSettings(U1)))(new Request('http://localhost/x'));
    expect(res.status).toBe(503);
    expect(made).toEqual([]);
  });
});

describe('session access: server-only tables and the read across users', () => {
  const T = { apns_token: 'a'.repeat(64), env: 'development' as const, updated_at: NOW.toISOString() };
  const tok = { id: U2, token_hash: 'f'.repeat(64), label: 'x', created_at: NOW.toISOString(), last_used_at: null, revoked_at: null };
  const calls: [string, (s: Store) => Promise<unknown>][] = [
    ['listUserIds', (s) => s.listUserIds()],
    ['upsertDevice', (s) => s.upsertDevice(U1, T)],
    ['deleteDevice', (s) => s.deleteDevice(U1, T.apns_token)],
    ['listDevices', (s) => s.listDevices(U1)],
    ['insertConnectorToken', (s) => s.insertConnectorToken(U1, tok)],
    ['findConnectorTokenByHash', (s) => s.findConnectorTokenByHash('f'.repeat(64))],
    ['listConnectorTokens', (s) => s.listConnectorTokens(U1)],
    ['revokeConnectorToken', (s) => s.revokeConnectorToken(U1, U2, NOW.toISOString())],
    ['touchConnectorToken', (s) => s.touchConnectorToken(U1, U2, NOW.toISOString())],
    ['getDeskSecret', (s) => s.getDeskSecret(U1)],
    ['putDesk', (s) => s.putDesk(U1, {} as never)],
    ['patchDesk', (s) => s.patchDesk(U1, { status: 'ok' })],
    ['deleteDesk', (s) => s.deleteDesk(U1)],
    ['putHandled', (s) => s.putHandled(U1, { ref: 'r', outcome: 'skipped', item_id: null, created_at: NOW.toISOString() })],
    ['getDeskGate', (s) => s.getDeskGate(U1)],
    ['putDeskGate', (s) => s.putDeskGate(U1, { refused_at: [], busy_until: null })],
  ];

  for (const [name, run] of calls) {
    it(`${name} is NotReadyError even with his token, and sends nothing`, async () => {
      const { store } = recordingStore();
      const route = handle(async (r: Request) => {
        await requireUser(r);
        await run(store);
        return json({ ok: true });
      });
      const res = await route(req(TA));
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe('not_ready');
      expect(h.state.log).toEqual([]);
    });
  }

  it('the two desk reads of the state builder answer no connection and an empty list, without a query', async () => {
    const { store } = recordingStore();
    expect(await store.getDesk(U1)).toBeNull();
    expect(await store.listHandled(U1)).toEqual([]);
    expect(h.state.log).toEqual([]);
  });

  it("the assistant's desk tools answer desk_not_connected", async () => {
    const { store } = recordingStore();
    const reader = deskReader(store);
    expect(await reader.overview(U1, NOW)).toEqual({ error: 'desk_not_connected' });
    expect(await reader.project(U1, 'tula', NOW)).toEqual({ error: 'desk_not_connected' });
  });

  it('the state leaves the desk card out, even when the prompt was never dismissed', async () => {
    const { store } = recordingStore();
    h.state.respond = (q) => (q.table === 'settings' && q.calls.includes('maybeSingle') ? { data: { desk_prompt_dismissed: false, last_rollover_on: '2026-12-08' } } : undefined);
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      return json(await getState(store, userId, NOW));
    });
    const body = await (await route(req(TA))).json();
    expect(body.brief).toBeDefined();
    expect(body.brief).not.toHaveProperty('desk');
  });
});

describe('session access: refused tokens and what reaches the log', () => {
  const stateRoute = (store: Store) =>
    handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      return json(await store.getSettings(userId));
    });

  for (const [what, answer] of [
    ['PGRST301', { error: { code: 'PGRST301', message: `JWT expired ${TA}` }, status: 401 }],
    ['PGRST303', { error: { code: 'PGRST303', message: 'JWT claims invalid' }, status: 401 }],
    ['HTTP 401 with no code', { error: { message: 'Invalid JWT' }, status: 401 }],
  ] as const) {
    it(`a database answer of ${what} becomes unauthorized, with nothing logged`, async () => {
      const { store } = recordingStore();
      h.state.respond = () => answer;
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const res = await stateRoute(store)(req(TA));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: { code: 'unauthorized', message: 'Sign in again.', details: {} } });
      expect(log).not.toHaveBeenCalled();
    });
  }

  it('any other database failure is server_error; the log line names no token, key or database message', async () => {
    const { store } = recordingStore();
    h.state.respond = () => ({ error: { code: '57014', message: `canceled while reading ${TA} ${PUBLISHABLE}` }, status: 500 });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await stateRoute(store)(req(TA));
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]![0]);
    expect(line).toContain('getSettings 57014');
    for (const s of [TA, PUBLISHABLE, 'canceled']) {
      expect(line).not.toContain(s);
      expect(text).not.toContain(s);
    }
  });

  it('storeFailure maps refused tokens only in session access; service access is exactly dbError', () => {
    for (const res of [{ error: { code: 'PGRST301' } }, { error: { code: 'PGRST303' } }, { error: { code: 'XX000' }, status: 401 }]) {
      const s = storeFailure('getItem', res, 'session');
      expect(s).toBeInstanceOf(ApiError);
      expect((s as ApiError).code).toBe('unauthorized');
      const v = storeFailure('getItem', res, 'service');
      expect(v).toBeInstanceOf(StoreError);
      expect(v).not.toBeInstanceOf(ApiError);
    }
    expect(storeFailure('x', { error: { code: '23505', message: 'dup "items_user_day_slot_key"' } }, 'session')).toBeInstanceOf(ConstraintError);
    expect(storeFailure('getItem', { error: { code: '57014', message: 'row data' }, status: 500 }, 'session').message).toBe('store.getItem: database error 57014');
  });
});

describe('service access is unchanged', () => {
  beforeEach(() => {
    process.env.SUPABASE_SECRET_KEY = SECRET;
  });

  it('every query goes through the one secret-key client; the session factory is never used', async () => {
    const { store, made } = recordingStore();
    const domain = createDomain(store);
    const route = handle(async (r: Request) => {
      const { userId } = await requireUser(r);
      await domain.ensureRollover(userId, NOW);
      await getState(store, userId, NOW);
      await store.upsertDevice(userId, { apns_token: 'b'.repeat(64), env: 'development', updated_at: NOW.toISOString() });
      await store.listConnectorTokens(userId);
      await store.listUserIds();
      return json({ ok: true });
    });
    const res = await route(req(TA));
    expect(res.status).toBe(200);
    expect(made).toEqual([]);
    expect(h.state.log.length).toBeGreaterThan(5);
    expect(h.state.log.every((q) => q.key === SECRET && q.token === null)).toBe(true);
    expect(h.state.getUser.every((c) => c.key === SECRET)).toBe(true);
    // the desk reads still reach the database, and the server-only tables answer
    expect(h.state.log.some((q) => q.table === 'desk_connections')).toBe(true);
    expect(h.state.log.some((q) => q.table === 'devices')).toBe(true);
    expect(h.state.log.some((q) => q.table === 'connector_tokens')).toBe(true);
  });

  it('a refused-token code is still the plain store error (server_error), as before', async () => {
    const { store } = recordingStore();
    h.state.respond = () => ({ error: { code: 'PGRST301', message: 'x' }, status: 401 });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await handle(async (_r: Request) => json(await store.getSettings(U1)))(req(TA));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('server_error');
  });
});
