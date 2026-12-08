import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nowFor } from '../../lib/http';

// Review (T29): which kind of credential opens which route, in production mode (`ACE_STORE=supabase`).
// The routes are found on disk, so a route added later is covered without touching this file. Nothing here
// reaches the network: every refusal below has to happen before any call out, and `fetch` is replaced to prove it.

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const modules = import.meta.glob('../../app/api/**/route.ts', { eager: true }) as Record<string, Record<string, unknown>>;

const routes = Object.entries(modules).flatMap(([file, mod]) => {
  const path = file.replace('../../app', '').replace('/route.ts', '').replace('[id]', 'some-id');
  return METHODS.filter((m) => typeof mod[m] === 'function').map((method) => ({ path, method, handler: mod[method] as Handler }));
});

const OPS = ['/api/cron/brief', '/api/cron/close', '/api/ops/selftest'];
const DEV = ['/api/dev/reset', '/api/dev/desk'];
const kindOf = (path: string) =>
  path === '/api/health' ? 'public' : path === '/api/mcp' ? 'connector' : OPS.includes(path) ? 'ops' : DEV.includes(path) ? 'dev' : 'app';
const of = (kind: string) => routes.filter((r) => kindOf(r.path) === kind);

// One made-up credential of each kind. None is a real one.
const CRON = 'c'.repeat(40);
const CONNECTOR = `ace_${'A'.repeat(43)}`;
const SESSION = `${'a'.repeat(20)}.${'b'.repeat(40)}.${'c'.repeat(20)}`; // shaped like an app session token
const DEV_TOKEN = 'dev';

function call(r: { path: string; method: string; handler: Handler }, bearer?: string, query = ''): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (bearer !== undefined) headers.authorization = `Bearer ${bearer}`;
  const body = r.method === 'GET' || r.method === 'DELETE' ? undefined : '{}';
  return r.handler(new Request(`http://localhost${r.path}${query}`, { method: r.method, headers, body }), { params: Promise.resolve({ id: 'some-id' }) });
}

const env = { ...process.env };
const realFetch = globalThis.fetch;
const fetched = vi.fn(async () => {
  throw new Error('no network in this test');
});

beforeEach(() => {
  process.env.ACE_STORE = 'supabase';
  process.env.CRON_SECRET = CRON;
  // present on purpose: in production mode the dev token must open nothing even if the variable is set
  process.env.ACE_DEV_TOKEN = DEV_TOKEN;
  for (const k of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
  fetched.mockClear();
  globalThis.fetch = fetched as unknown as typeof fetch;
});
afterEach(() => {
  process.env = { ...env };
  globalThis.fetch = realFetch;
});

describe('the routes on disk', () => {
  it('are the ones this file sorts into kinds', () => {
    expect(of('app').length).toBeGreaterThanOrEqual(17);
    expect(of('connector').map((r) => r.method).sort()).toEqual(['GET', 'POST']);
    expect(of('ops').map((r) => r.path).sort()).toEqual([...OPS].sort());
    expect(of('dev').map((r) => r.path).sort()).toEqual([...DEV].sort());
    expect(of('public')).toHaveLength(1);
    expect(of('app').map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining([
        'POST /api/devices',
        'DELETE /api/devices',
        'POST /api/desk/connect',
        'POST /api/desk/refresh',
        'GET /api/desk',
        'DELETE /api/desk',
        'POST /api/mail/thread',
        'POST /api/mail/draft',
        'POST /api/mail/send',
      ]),
    );
  });
});

// T42: the same refusals in both accesses (with the secret key, and without it, where the server acts with his
// session). A credential that does not pass never reaches a `not_ready` answer, a query or a call out.
for (const access of ['session', 'service'] as const) {
  describe(`${access} access`, () => {
    beforeEach(() => {
      if (access === 'service') process.env.SUPABASE_SECRET_KEY = 'placeholder-not-a-key';
    });

    describe('app routes', () => {
      for (const r of of('app')) {
        it(`${r.method} ${r.path}: no header, a connector key, the cron secret and the dev token all get 401, with no call out`, async () => {
          for (const bearer of [undefined, CONNECTOR, CRON, DEV_TOKEN, '']) {
            const res = await call(r, bearer);
            expect(res.status, String(bearer)).toBe(401);
            expect((await res.json()).error.code).toBe('unauthorized');
          }
          expect(fetched).not.toHaveBeenCalled();
        });
      }
    });

    describe('the connector route', () => {
      for (const r of of('connector')) {
        it(`${r.method} ${r.path}: no header, an app session token, the cron secret and the dev token all get 401, with no call out`, async () => {
          for (const bearer of [undefined, SESSION, CRON, DEV_TOKEN, 'ace_short']) {
            const res = await call(r, bearer);
            expect(res.status, String(bearer)).toBe(401);
          }
          expect(fetched).not.toHaveBeenCalled();
        });
      }
    });

    describe('ops routes', () => {
      for (const r of [...of('ops'), ...of('public')]) {
        const query = r.path === '/api/health' ? '?deep=1' : '?force=1';
        it(`${r.method} ${r.path}${query}: no header, a connector key, an app session token and the dev token all get 401`, async () => {
          for (const bearer of [undefined, CONNECTOR, SESSION, DEV_TOKEN, CRON.slice(0, 39), `${CRON}c`]) {
            const res = await call(r, bearer, query);
            expect(res.status, String(bearer)).toBe(401);
          }
          expect(fetched).not.toHaveBeenCalled();
        });
      }
    });
  });
}

describe('dev routes and the dev clock', () => {
  for (const r of of('dev')) {
    it(`${r.method} ${r.path} answers 404 whatever is sent`, async () => {
      for (const bearer of [undefined, DEV_TOKEN, CRON, CONNECTOR, SESSION]) {
        expect((await call(r, bearer)).status, String(bearer)).toBe(404);
      }
      expect(fetched).not.toHaveBeenCalled();
    });
  }

  it('x-ace-now is ignored', () => {
    const before = Date.now();
    const now = nowFor(new Request('http://localhost/api/state', { headers: { 'x-ace-now': '2001-01-01T00:00:00.000Z' } })).getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    // even a value that is not a time is not read
    expect(() => nowFor(new Request('http://localhost/api/state', { headers: { 'x-ace-now': 'junk' } }))).not.toThrow();
  });

  it('any other value of ACE_STORE is memory mode, where the dev token is needed and x-ace-now is read', async () => {
    process.env.ACE_STORE = 'Supabase'; // a mistyped value
    const reset = of('dev').find((r) => r.path === '/api/dev/reset')!;
    delete process.env.ACE_DEV_TOKEN; // as in production, where it is not set
    expect((await call(reset, DEV_TOKEN)).status).toBe(401);
    expect((await call(reset, '')).status).toBe(401);
    expect((await call(reset, undefined)).status).toBe(401);
    expect(nowFor(new Request('http://localhost/', { headers: { 'x-ace-now': '2001-01-01T00:00:00.000Z' } })).toISOString()).toBe('2001-01-01T00:00:00.000Z');
  });
});
