import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as health } from '../../app/api/health/route';
import { POST as addDevice, DELETE as removeDevice } from '../../app/api/devices/route';
import { POST as mintKey } from '../../app/api/connector/token/route';
import { DELETE as revokeKey } from '../../app/api/connector/token/[id]/route';
import { GET as listKeys } from '../../app/api/connector/tokens/route';
import { GET as mcpGet, POST as mcpPost } from '../../app/api/mcp/route';
import { GET as cronBrief } from '../../app/api/cron/brief/route';
import { GET as cronClose } from '../../app/api/cron/close/route';
import { POST as selftest } from '../../app/api/ops/selftest/route';
import { GET as deskGet, DELETE as deskDelete } from '../../app/api/desk/route';
import { POST as deskConnect } from '../../app/api/desk/connect/route';
import { POST as deskRefresh } from '../../app/api/desk/refresh/route';
import { GET as getState } from '../../app/api/state/route';
import { POST as mailThread } from '../../app/api/mail/thread/route';
import { POST as mailDraft } from '../../app/api/mail/draft/route';
import { POST as mailSend } from '../../app/api/mail/send/route';
import { HealthResponse } from '../../lib/contract';

// T42 (4.13): without the database secret key the server runs in session access. Every part that needs the key
// answers 503 `not_ready` "This part is not set up yet." (the desk its own 503 `desk_not_ready`), after the
// caller's credential was checked, with no call out and no log line. `@supabase/supabase-js` is a fake here.

const h = vi.hoisted(() => {
  const state = {
    users: new Map<string, string>(),
    queries: [] as { key: string; auth: string | null; table: string }[],
    settings: null as Record<string, unknown> | null,
  };
  function createClient(_url: string, key: string, opts?: { global?: { headers?: Record<string, string> } }) {
    const auth = opts?.global?.headers?.Authorization ?? null;
    return {
      auth: {
        async getUser(t: string) {
          const id = state.users.get(t);
          return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { status: 401 } };
        },
      },
      from(table: string) {
        const calls: string[] = [];
        let payload: unknown;
        const b: object = new Proxy(
          {},
          {
            get(_t, prop) {
              if (prop === 'then') {
                return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
                  state.queries.push({ key, auth, table });
                  const t = '2026-12-08T04:00:00.000Z';
                  const res = calls.includes('single')
                    ? { data: { id: '33333333-3333-4333-8333-333333333333', created_at: t, ...(payload as object) }, error: null, status: 201 }
                    : calls.includes('maybeSingle')
                      ? { data: table === 'settings' ? state.settings : null, error: null, status: 200 }
                      : { data: [], error: null, status: 200, count: 0 };
                  return Promise.resolve(res).then(ok, bad);
                };
              }
              return (...a: unknown[]) => {
                calls.push(String(prop));
                if (prop === 'insert' || prop === 'upsert' || prop === 'update') payload = a[0];
                return b;
              };
            },
          },
        );
        return b;
      },
    };
  }
  return { state, createClient };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: h.createClient }));

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;
const SESSION = `${'h'.repeat(12)}.${'p'.repeat(24)}.${'s'.repeat(16)}`;
const USER = '11111111-1111-4111-8111-111111111111';
const CRON = 'c'.repeat(40);
const KEY = `ace_${'K'.repeat(43)}`;
const NOT_READY = { error: { code: 'not_ready', message: 'This part is not set up yet.', details: {} } };
const DESK_NOT_READY = { error: { code: 'desk_not_ready', message: 'The desk connection is not set up yet.', details: {} } };

const call = (fn: unknown, path: string, opts: { method?: string; bearer?: string; body?: unknown } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (opts.bearer !== undefined) headers.authorization = `Bearer ${opts.bearer}`;
  const method = opts.method ?? 'GET';
  const body = method === 'GET' ? undefined : JSON.stringify(opts.body ?? {});
  return (fn as Handler)(new Request(`http://localhost${path}`, { method, headers, body }), { params: Promise.resolve({ id: USER }) });
};

const env = { ...process.env };
const realFetch = globalThis.fetch;
const fetched = vi.fn(async () => {
  throw new Error('no network in this test');
});
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  process.env.ACE_STORE = 'supabase';
  process.env.ACE_ASSISTANT = 'stub';
  process.env.SUPABASE_URL = 'https://db.example.invalid';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-placeholder';
  process.env.CRON_SECRET = CRON;
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.ACE_DEV_TOKEN;
  h.state.users = new Map([[SESSION, USER]]);
  h.state.queries.length = 0;
  h.state.settings = null;
  fetched.mockClear();
  globalThis.fetch = fetched as unknown as typeof fetch;
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  process.env = { ...env };
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

const device = { apns_token: 'a'.repeat(64), env: 'development' };

/** Each route that needs the secret key, with a credential that passes its own check. */
const PARTS: [string, () => Promise<Response>][] = [
  ['POST /api/devices', () => call(addDevice, '/api/devices', { method: 'POST', bearer: SESSION, body: device })],
  ['DELETE /api/devices', () => call(removeDevice, '/api/devices', { method: 'DELETE', bearer: SESSION, body: device })],
  ['POST /api/connector/token', () => call(mintKey, '/api/connector/token', { method: 'POST', bearer: SESSION, body: { label: 'Claude' } })],
  ['GET /api/connector/tokens', () => call(listKeys, '/api/connector/tokens', { bearer: SESSION })],
  ['DELETE /api/connector/token/[id]', () => call(revokeKey, `/api/connector/token/${USER}`, { method: 'DELETE', bearer: SESSION })],
  ['POST /api/mcp', () => call(mcpPost, '/api/mcp', { method: 'POST', bearer: KEY, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })],
  ['GET /api/mcp', () => call(mcpGet, '/api/mcp', { bearer: KEY })],
  ['GET /api/cron/brief', () => call(cronBrief, '/api/cron/brief?force=1', { bearer: CRON })],
  ['GET /api/cron/close', () => call(cronClose, '/api/cron/close?force=1', { bearer: CRON })],
  ['POST /api/ops/selftest', () => call(selftest, '/api/ops/selftest', { method: 'POST', bearer: CRON })],
  ['GET /api/health?deep=1', () => call(health, '/api/health?deep=1', { bearer: CRON })],
];

/** Mail draft and send need the turn secret (4.18): with none on a Supabase server they answer `not_ready`. */
const MAIL_TOKEN = `ya29.placeholder.${'m'.repeat(24)}`;
const mailCall = (fn: unknown, body: unknown) =>
  (fn as Handler)(
    new Request('http://localhost/api/mail/x', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${SESSION}`, 'x-ace-mail': MAIL_TOKEN }, body: JSON.stringify(body) }),
  );
const MAIL_PARTS: [string, () => Promise<Response>][] = [
  ['POST /api/mail/draft', () => mailCall(mailDraft, { thread_id: '19b0c1d2e3f40001', basis: '19b0c1d2e3f40001', body: 'x', all: false })],
  ['POST /api/mail/send', () => mailCall(mailSend, { draft_id: 'r-1', ticket: `v1.1.${'A'.repeat(43)}` })],
];

describe('session access: parts that need the secret key', () => {
  for (const [name, run] of PARTS) {
    it(`${name} answers 503 not_ready, with no call out, no query and no log line`, async () => {
      const res = await run();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(NOT_READY);
      expect(fetched).not.toHaveBeenCalled();
      expect(h.state.queries).toEqual([]);
      expect(logged).not.toHaveBeenCalled();
    });
  }

  const DESK: [string, () => Promise<Response>][] = [
    ['GET /api/desk', () => call(deskGet, '/api/desk', { bearer: SESSION })],
    ['DELETE /api/desk', () => call(deskDelete, '/api/desk', { method: 'DELETE', bearer: SESSION })],
    ['POST /api/desk/connect', () => call(deskConnect, '/api/desk/connect', { method: 'POST', bearer: SESSION, body: { code: 'x' } })],
    ['POST /api/desk/refresh', () => call(deskRefresh, '/api/desk/refresh', { method: 'POST', bearer: SESSION })],
  ];
  for (const [name, run] of DESK) {
    it(`${name} answers its existing 503 desk_not_ready`, async () => {
      const res = await run();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(DESK_NOT_READY);
      expect(fetched).not.toHaveBeenCalled();
      expect(h.state.queries).toEqual([]);
    });
  }

  for (const [name, run] of MAIL_PARTS) {
    it(`${name} answers 503 not_ready with no turn secret, with no call out and no log line`, async () => {
      delete process.env.ACE_TURN_SECRET;
      const res = await run();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(NOT_READY);
      expect(fetched).not.toHaveBeenCalled();
      expect(logged).not.toHaveBeenCalled();
    });
  }

  it('POST /api/mail/thread still reads with no turn secret: it goes to Gmail itself, never to ACE_GMAIL_BASE', async () => {
    delete process.env.ACE_TURN_SECRET;
    process.env.ACE_GMAIL_BASE = 'http://127.0.0.1:4392';
    const res = await mailCall(mailThread, { thread_id: '19b0c1d2e3f40001' });
    // the fake fetch throws, so Gmail "did not answer"
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe('mail_unreachable');
    const urls = (fetched.mock.calls as unknown as [string][]).map((c) => String(c[0]));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/'))).toBe(true);
    expect(logged).not.toHaveBeenCalled();
  });

  it('the credential is still checked first: no session, a wrong cron secret, a malformed key are all 401', async () => {
    expect((await call(addDevice, '/api/devices', { method: 'POST', body: device })).status).toBe(401);
    expect((await call(listKeys, '/api/connector/tokens', { bearer: `${SESSION}x` })).status).toBe(401);
    expect((await call(cronBrief, '/api/cron/brief', { bearer: 'wrong' })).status).toBe(401);
    expect((await call(health, '/api/health?deep=1')).status).toBe(401);
    expect((await call(mcpPost, '/api/mcp', { method: 'POST', bearer: 'ace_short' })).status).toBe(401);
    expect((await call(deskGet, '/api/desk')).status).toBe(401);
  });

  it('GET /api/state works as him and leaves the desk card out, though the prompt was never dismissed', async () => {
    h.state.settings = { user_id: USER, display_name: 'Owner', desk_prompt_dismissed: false };
    const res = await call(getState, '/api/state', { bearer: SESSION });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.brief).not.toHaveProperty('desk');
    expect(h.state.queries.length).toBeGreaterThan(0);
    expect(h.state.queries.every((q) => q.auth === `Bearer ${SESSION}` && q.key === 'pk-placeholder')).toBe(true);
    expect(h.state.queries.some((q) => q.table.startsWith('desk'))).toBe(false);
  });
});

describe('health reports the access', () => {
  const plain = async () => (await call(health, '/api/health')).json();

  it('session without the secret key, service with it, memory in memory mode', async () => {
    expect(await plain()).toMatchObject({ ok: true, store: 'supabase', access: 'session' });
    process.env.SUPABASE_SECRET_KEY = 'sk-placeholder';
    expect(await plain()).toMatchObject({ store: 'supabase', access: 'service' });
    process.env.ACE_STORE = 'memory';
    const body = await plain();
    expect(body).toMatchObject({ store: 'memory', access: 'memory' });
    expect(HealthResponse.safeParse(body).success).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('mail is off on Supabase with no turn secret, ready with one, drafts when Send is off', async () => {
    delete process.env.ACE_TURN_SECRET;
    expect((await plain()).mail).toBe('off');
    process.env.ACE_TURN_SECRET = Buffer.alloc(32, 3).toString('base64');
    expect((await plain()).mail).toBe('ready');
    process.env.ACE_MAIL_SEND = 'off';
    const body = await plain();
    expect(body.mail).toBe('drafts');
    expect(HealthResponse.safeParse(body).success).toBe(true);
  });

  it('assistant is none when live is chosen with no model key, live with one, stub otherwise', async () => {
    process.env.ACE_ASSISTANT = 'live';
    delete process.env.ANTHROPIC_API_KEY;
    expect((await plain()).assistant).toBe('none');
    process.env.ANTHROPIC_API_KEY = '  ';
    expect((await plain()).assistant).toBe('none');
    process.env.ANTHROPIC_API_KEY = 'placeholder';
    expect((await plain()).assistant).toBe('live');
    process.env.ACE_ASSISTANT = 'stub';
    delete process.env.ANTHROPIC_API_KEY;
    const body = await plain();
    expect(body.assistant).toBe('stub');
    expect(HealthResponse.safeParse(body).success).toBe(true);
  });

  it('deep health in service access still does its read', async () => {
    process.env.SUPABASE_SECRET_KEY = 'sk-placeholder';
    const res = await call(health, '/api/health?deep=1', { bearer: CRON });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deep: true, access: 'service' });
    expect(h.state.queries.map((q) => [q.table, q.key, q.auth])).toEqual([['settings', 'sk-placeholder', null]]);
  });
});

describe('service access: the same parts are open as before', () => {
  beforeEach(() => {
    process.env.SUPABASE_SECRET_KEY = 'sk-placeholder';
  });

  it('devices, connector keys and the desk answer, through the secret-key client', async () => {
    expect((await call(addDevice, '/api/devices', { method: 'POST', bearer: SESSION, body: device })).status).toBe(200);
    expect((await call(listKeys, '/api/connector/tokens', { bearer: SESSION })).status).toBe(200);
    const desk = await call(deskGet, '/api/desk', { bearer: SESSION });
    expect(desk.status).toBe(200);
    expect((await desk.json()).connected).toBe(false);
    expect(h.state.queries.every((q) => q.key === 'sk-placeholder' && q.auth === null)).toBe(true);
    expect(h.state.queries.map((q) => q.table)).toEqual(['devices', 'connector_tokens', 'desk_connections']);
  });

  it('a well-formed connector key is looked up (unknown here, so 401), not refused as not_ready', async () => {
    const res = await call(mcpPost, '/api/mcp', { method: 'POST', bearer: KEY, body: {} });
    expect(res.status).toBe(401);
    expect(h.state.queries.map((q) => q.table)).toEqual(['connector_tokens']);
  });

  it('the cron job reads the users across the table', async () => {
    const res = await call(cronBrief, '/api/cron/brief?force=1', { bearer: CRON });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sent: 0 });
  });
});
