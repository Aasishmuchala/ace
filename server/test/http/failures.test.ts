import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as action } from '../../app/api/action/route';
import { POST as assistantRoute } from '../../app/api/assistant/route';
import { PUT as calendar } from '../../app/api/calendar/route';
import { POST as devDesk } from '../../app/api/dev/desk/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { GET as health } from '../../app/api/health/route';
import { GET as mcpGet, POST as mcpPost } from '../../app/api/mcp/route';
import { GET as getState } from '../../app/api/state/route';
import { GET as cronBrief } from '../../app/api/cron/brief/route';
import { GET as cronClose } from '../../app/api/cron/close/route';
import { mintConnectorToken } from '../../lib/auth/connector';
import { runTool } from '../../lib/assistant/live';
import { createDomain } from '../../lib/domain';
import { getStore } from '../../lib/store';
import { memoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID } from '../../lib/store/seed';
import { ConstraintError, StoreError } from '../../lib/store/types';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const NOW = '2026-12-07T02:30:00.000Z';
const ROW_TEXT = 'value from a row: Priya 9845000000';
const req = (path: string, init: { method?: string; body?: unknown; auth?: string } = {}) =>
  new Request(`http://localhost${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: init.auth ?? 'Bearer dev',
      'x-ace-now': NOW,
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      accept: 'application/json, text/event-stream',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const FIXED = { error: { code: 'server_error', message: 'Something went wrong.', details: {} } };

let logs: string[];
beforeEach(async () => {
  vi.restoreAllMocks();
  delete process.env.VERCEL_ENV;
  process.env.ACE_STORE = 'memory';
  expect((await reset(req('/api/dev/reset', { method: 'POST', body: { seed: 'design' } }))).status).toBe(200);
  logs = [];
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.VERCEL_ENV;
  process.env.ACE_STORE = 'memory';
});

const dbFailure = (method: string) => new StoreError(`store.${method}: database error 22008 ${ROW_TEXT}`, method, '22008');

describe('a store failure', () => {
  it('the app gets the fixed server_error, and the server logs one line with the method and the code only', async () => {
    vi.spyOn(memoryStore, 'insertItem').mockRejectedValue(dbFailure('insertItem'));
    const body = { op: 'add_item', args: { kind: 'do', title: `Call Priya ${ROW_TEXT}` } };
    const r = await action(req('/api/action', { method: 'POST', body }));
    expect(r.status).toBe(500);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual(FIXED);
    expect(text).not.toContain('22008');
    expect(text).not.toContain('insertItem');
    expect(logs).toEqual(['[ace] POST /api/action StoreError insertItem 22008']);
  });

  it('a constraint failure of the store logs its name, method and code', async () => {
    vi.spyOn(memoryStore, 'insertItem').mockRejectedValue(new ConstraintError(`store.insertItem: 23514 ${ROW_TEXT}`, 'insertItem', '23514'));
    const r = await action(req('/api/action', { method: 'POST', body: { op: 'add_item', args: { kind: 'do', title: 'x' } } }));
    expect(await r.json()).toEqual(FIXED);
    expect(logs).toEqual(['[ace] POST /api/action ConstraintError insertItem 23514']);
  });

  it('an unexpected failure outside the domain is logged by name, and the body is the fixed one', async () => {
    vi.spyOn(memoryStore, 'getSettings').mockRejectedValue(new TypeError(`cannot read ${ROW_TEXT}`));
    const r = await getState(req('/api/state?before=secret-query'));
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual(FIXED);
    expect(logs).toEqual(['[ace] GET /api/state TypeError']);
  });

  it('the log line never holds the message, the body, a header or a token', async () => {
    vi.spyOn(memoryStore, 'replaceCalendarDay').mockRejectedValue(dbFailure('replaceCalendarDay'));
    const r = await calendar(req('/api/calendar', { method: 'PUT', body: { days: [{ day: '2026-12-08', blocks: [{ start_min: 600, end_min: 660 }] }] } }));
    expect(r.status).toBe(500);
    expect(logs).toHaveLength(1);
    const line = logs[0] as string;
    expect(line).toBe('[ace] PUT /api/calendar StoreError replaceCalendarDay 22008');
    for (const s of ['Priya', '9845', 'database error', 'Bearer', 'dev', '2026-12-08', 'start_min', 'x-ace-now', NOW]) expect(line).not.toContain(s);
  });

  it('the connector gets the fixed sentence, not the store text', async () => {
    const { token } = await mintConnectorToken(getStore(), DEMO_USER_ID, 'test', new Date(NOW));
    vi.spyOn(memoryStore, 'insertItem').mockRejectedValue(dbFailure('insertItem'));
    const r = await mcpPost(req('/api/mcp', {
      method: 'POST',
      auth: `Bearer ${token}`,
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ace_add_item', arguments: { kind: 'do', title: 'Call Priya' } } },
    }));
    const text = await r.text();
    expect(text).toContain('server_error');
    expect(text).toContain('Something went wrong.');
    for (const s of ['22008', 'insertItem', 'database error', 'Priya 98']) expect(text).not.toContain(s);
  });

  it('the connector logs one line: connector, the tool, the error name, the store method and the code', async () => {
    const { token } = await mintConnectorToken(getStore(), DEMO_USER_ID, 'test', new Date(NOW));
    vi.spyOn(memoryStore, 'insertItem').mockRejectedValue(dbFailure('insertItem'));
    const added = await mcpPost(req('/api/mcp', {
      method: 'POST',
      auth: `Bearer ${token}`,
      body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ace_add_item', arguments: { kind: 'do', title: 'Call Priya' } } },
    }));
    expect(await added.text()).toContain('Something went wrong.');
    expect(logs).toEqual(['[ace] connector ace_add_item StoreError insertItem 22008']);
    // a read tool that fails outside the domain is logged the same way
    logs.length = 0;
    vi.spyOn(memoryStore, 'listItems').mockRejectedValue(dbFailure('listItems'));
    const r = await mcpPost(req('/api/mcp', {
      method: 'POST',
      auth: `Bearer ${token}`,
      body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ace_list_items', arguments: { bucket: 'all_open' } } },
    }));
    const text = await r.text();
    expect(text).toContain('Something went wrong.');
    expect(text).not.toContain('database error');
    expect(logs).toEqual(['[ace] connector ace_list_items StoreError listItems 22008']);
    for (const l of logs) for (const s of ['Priya', '9845', 'database error', token]) expect(l).not.toContain(s);
  });

  it('the model gets the fixed sentence, not the store text, and the server logs one line', async () => {
    const store = getStore();
    vi.spyOn(memoryStore, 'insertItem').mockRejectedValue(dbFailure('insertItem'));
    const out = await runTool({ store, domain: createDomain(store), userId: DEMO_USER_ID, now: new Date(NOW) }, 'add_item', { kind: 'do', title: 'Call Priya' });
    expect(out).toEqual({ ok: false, error: 'server_error', message: 'Something went wrong.' });
    expect(JSON.stringify(out)).not.toContain('22008');
    expect(JSON.stringify(out)).not.toContain('database error');
    expect(logs).toEqual(['[ace] assistant add_item StoreError insertItem 22008']);
    logs.length = 0;
    vi.spyOn(memoryStore, 'listPeople').mockRejectedValue(dbFailure('listPeople'));
    const found = await runTool({ store, domain: createDomain(store), userId: DEMO_USER_ID, now: new Date(NOW) }, 'find_items', { query: 'Priya', include_closed: false });
    expect(found).toEqual({ ok: false, error: 'server_error', message: 'Something went wrong.' });
    expect(logs).toEqual(['[ace] assistant find_items StoreError listPeople 22008']);
  });
});

describe('memory mode in production', () => {
  const ask = async (r: Response) => ({ status: r.status, body: await r.json() });

  it('every API route answers the fixed server_error and logs that memory mode is refused', async () => {
    process.env.VERCEL_ENV = 'production';
    for (const store of ['memory', '', 'Supabase']) {
      process.env.ACE_STORE = store;
      logs.length = 0;
      const answers = [
        await ask(await health(req('/api/health'))),
        await ask(await health()),
        await ask(await getState(req('/api/state'))),
        await ask(await action(req('/api/action', { method: 'POST', body: { op: 'dismiss_suggestion', args: {} } }))),
        await ask(await assistantRoute(req('/api/assistant', { method: 'POST', body: { text: 'hello' } }))),
        await ask(await mcpPost(req('/api/mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} } }))),
        await ask(await mcpGet(req('/api/mcp'))),
        await ask(await cronBrief(req('/api/cron/brief'))),
      ];
      for (const a of answers) expect(a).toEqual({ status: 500, body: FIXED });
      expect(logs).toHaveLength(answers.length);
      for (const l of logs) expect(l).toMatch(/^\[ace\] (GET|POST|-) (\/api\/[a-z/]+|-) memory mode is refused in production$/);
    }
  });

  it('the cron routes answer the same with the right secret, and no job runs', async () => {
    process.env.VERCEL_ENV = 'production';
    process.env.ACE_STORE = 'memory';
    process.env.CRON_SECRET = 'test-cron-secret-0123456789abcdef0123';
    const users = vi.spyOn(memoryStore, 'listUserIds');
    const devices = vi.spyOn(memoryStore, 'listDevices');
    for (const [route, path] of [[cronBrief, '/api/cron/brief?force=1'], [cronClose, '/api/cron/close?force=1']] as const) {
      expect(await ask(await route(req(path, { auth: `Bearer ${process.env.CRON_SECRET}` })))).toEqual({ status: 500, body: FIXED });
    }
    expect(users).not.toHaveBeenCalled();
    expect(devices).not.toHaveBeenCalled();
    expect(logs).toEqual([
      '[ace] GET /api/cron/brief memory mode is refused in production',
      '[ace] GET /api/cron/close memory mode is refused in production',
    ]);
  });

  it('the dev routes stay 404 there', async () => {
    process.env.VERCEL_ENV = 'production';
    process.env.ACE_STORE = 'memory';
    expect(await ask(await reset(req('/api/dev/reset', { method: 'POST', body: { seed: 'empty' } })))).toEqual({
      status: 404, body: { error: { code: 'not_found', message: 'Not found.', details: {} } },
    });
    expect((await devDesk(req('/api/dev/desk', { method: 'POST', body: {} }))).status).toBe(404);
    // nothing was reset: the design seed is still there
    expect((await getStore().listItems(DEMO_USER_ID)).length).toBeGreaterThan(0);
  });

  it('memory mode outside production, and supabase in production, still serve health', async () => {
    process.env.VERCEL_ENV = 'preview';
    expect((await health(req('/api/health'))).status).toBe(200);
    process.env.VERCEL_ENV = 'production';
    process.env.ACE_STORE = 'supabase';
    const h = await ask(await health(req('/api/health')));
    expect(h.status).toBe(200);
    expect(h.body).toMatchObject({ ok: true, store: 'supabase' });
    expect(logs).toEqual([]);
  });
});
