import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as mcpGet, POST as mcpPost } from '../../app/api/mcp/route';
import { POST as createToken } from '../../app/api/connector/token/route';
import { DELETE as deleteToken } from '../../app/api/connector/token/[id]/route';
import { GET as listTokens } from '../../app/api/connector/tokens/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { ConnectorTokenList, ConnectorTokenResponse } from '../../lib/contract';
import { hashConnectorToken, mintConnectorToken } from '../../lib/auth/connector';
import { connectorContext } from '../../lib/mcp/context';
import { TOOL_NAMES } from '../../lib/mcp/tools';
import { getStore } from '../../lib/store';
import { DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const NOW = '2026-12-07T02:30:00Z';
const SERVER_ROOT = path.resolve(import.meta.dirname, '../..');

type Init = { auth?: string | null; headers?: Record<string, string>; url?: string; accept?: string };
let nextId = 1;

function mcpRequest(body: unknown, init: Init = {}): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: init.accept ?? 'application/json, text/event-stream',
    'x-ace-now': NOW,
    ...(init.headers ?? {}),
  };
  if (init.auth !== null) headers.authorization = init.auth ?? 'Bearer dev';
  return new Request(init.url ?? 'http://localhost/api/mcp', { method: 'POST', headers, body: JSON.stringify(body) });
}

/** Reads a JSON-RPC answer from either a JSON body or an SSE stream. */
async function readRpc(res: Response): Promise<any> {
  const text = await res.text();
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const data = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());
    return JSON.parse(data[data.length - 1] as string);
  }
  return JSON.parse(text);
}

async function rpc(method: string, params: unknown = {}, init: Init = {}): Promise<{ status: number; body: any; raw: string }> {
  const res = await mcpPost(mcpRequest({ jsonrpc: '2.0', id: nextId++, method, params }, init));
  const clone = res.clone();
  const raw = await clone.text();
  return { status: res.status, body: res.status === 200 ? await readRpc(res) : null, raw };
}

const INIT_PARAMS = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
const call = (name: string, args: Record<string, unknown> = {}, init: Init = {}) => rpc('tools/call', { name, arguments: args }, init);

function appRequest(urlPath: string, init: { method?: string; body?: unknown; auth?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'x-ace-now': NOW };
  if (init.auth !== null) headers.authorization = init.auth ?? 'Bearer dev';
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`http://localhost${urlPath}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function mint(label = 'Claude'): Promise<{ id: string; token: string }> {
  const r = await createToken(appRequest('/api/connector/token', { method: 'POST', body: { label } }));
  expect(r.status).toBe(200);
  return r.json();
}

async function expectBare401(res: Response) {
  expect(res.status).toBe(401);
  expect(res.headers.get('www-authenticate')).toBe('Bearer');
  expect(await res.text()).toBe('');
}

beforeEach(async () => {
  const r = await reset(appRequest('/api/dev/reset', { method: 'POST', body: { seed: 'design' } }));
  expect(r.status).toBe(200);
});

describe('connector authentication', () => {
  afterEach(() => {
    process.env.ACE_STORE = 'memory';
    process.env.ACE_DEV_TOKEN = 'dev';
  });

  const listBody = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };

  it('no header: 401, bare, Bearer challenge without resource_metadata', async () => {
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: null })));
    await expectBare401(await mcpGet(new Request('http://localhost/api/mcp', { headers: { accept: 'text/event-stream' } })));
  });

  it('malformed header: 401', async () => {
    for (const auth of ['Basic ZGV2OmRldg==', 'Bearer', 'Bearer ', 'dev', 'Bearer dev extra', 'Token dev', `Bearer  ${'x'}`]) {
      await expectBare401(await mcpPost(mcpRequest(listBody, { auth })));
    }
  });

  it('wrong token: 401 (well-formed and not)', async () => {
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: `Bearer ace_${'A'.repeat(43)}` })));
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: 'Bearer ace_short' })));
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: 'Bearer nope' })));
  });

  it('revoked token: 401', async () => {
    const { id, token } = await mint();
    expect((await rpc('tools/list', {}, { auth: `Bearer ${token}` })).status).toBe(200);
    const d = await deleteToken(appRequest(`/api/connector/token/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });
    expect(d.status).toBe(200);
    expect(await d.json()).toEqual({ ok: true });
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: `Bearer ${token}` })));
  });

  it('session token: 401 (a Supabase access token, and the dev token outside memory mode)', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMGFjZTAifQ.c2lnbmF0dXJl';
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: `Bearer ${jwt}` })));
    process.env.ACE_STORE = 'supabase';
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: 'Bearer dev' })));
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: `Bearer ${jwt}` })));
  });

  it('dev token is refused in memory mode when ACE_DEV_TOKEN is unset', async () => {
    delete process.env.ACE_DEV_TOKEN;
    await expectBare401(await mcpPost(mcpRequest(listBody, { auth: 'Bearer dev' })));
  });

  it('token in the query string is ignored: 401', async () => {
    const { token } = await mint();
    for (const q of ['token', 'access_token', 'key', 'authorization']) {
      await expectBare401(await mcpPost(mcpRequest(listBody, { auth: null, url: `http://localhost/api/mcp?${q}=${token}` })));
    }
  });

  it('a valid key works and sets last_used_at', async () => {
    const { id, token } = await mint();
    const init = await rpc('initialize', INIT_PARAMS, { auth: `Bearer ${token}` });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe('ace');
    const rows = await (await listTokens(appRequest('/api/connector/tokens'))).json();
    expect(rows.find((r: any) => r.id === id).last_used_at).not.toBeNull();
  });

  it('serves no OAuth discovery routes', () => {
    expect(existsSync(path.join(SERVER_ROOT, 'app/.well-known'))).toBe(false);
    expect(existsSync(path.join(SERVER_ROOT, 'app/api/.well-known'))).toBe(false);
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name, ...walk(path.join(dir, e.name))] : []));
    expect(walk(path.join(SERVER_ROOT, 'app')).filter((n) => n.includes('well-known') || n.includes('oauth'))).toEqual([]);
  });
});

describe('connector keys (4.4)', () => {
  it('creation returns ace_ + 43 base64url once; only the hash is stored', async () => {
    const out = await mint('Claude');
    expect(ConnectorTokenResponse.safeParse(out).success).toBe(true);
    expect(Object.keys(out).sort()).toEqual(['id', 'token']);
    const stored = await getStore().listConnectorTokens(DEMO_USER_ID);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).toBe(hashConnectorToken(out.token));
    expect(stored[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(out.token);
  });

  it('list returns no token and no hash', async () => {
    const { token } = await mint('Claude');
    const r = await listTokens(appRequest('/api/connector/tokens'));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(ConnectorTokenList.safeParse(body).success).toBe(true);
    expect(Object.keys(body[0]).sort()).toEqual(['created_at', 'id', 'label', 'last_used_at', 'revoked_at']);
    const text = JSON.stringify(body);
    expect(text).not.toContain(token);
    expect(text).not.toContain(hashConnectorToken(token));
    expect(text).not.toContain('hash');
  });

  it('two keys differ', async () => {
    const a = await mint('a');
    const b = await mint('b');
    expect(a.token).not.toBe(b.token);
  });

  it('the key endpoints need the app session, not a connector key', async () => {
    const { id, token } = await mint();
    const bearer = `Bearer ${token}`;
    expect((await createToken(appRequest('/api/connector/token', { method: 'POST', body: { label: 'x' }, auth: bearer }))).status).toBe(401);
    expect((await listTokens(appRequest('/api/connector/tokens', { auth: bearer }))).status).toBe(401);
    expect((await deleteToken(appRequest(`/api/connector/token/${id}`, { method: 'DELETE', auth: bearer }), { params: Promise.resolve({ id }) })).status).toBe(401);
    expect((await listTokens(appRequest('/api/connector/tokens', { auth: null }))).status).toBe(401);
  });

  it('bad label is 400; unknown id is 404', async () => {
    expect((await createToken(appRequest('/api/connector/token', { method: 'POST', body: { label: '' } }))).status).toBe(400);
    const d = await deleteToken(appRequest('/api/connector/token/nope', { method: 'DELETE' }), { params: Promise.resolve({ id: 'nope' }) });
    expect(d.status).toBe(404);
    expect((await d.json()).error.code).toBe('not_found');
  });
});

describe('connector tools (4.9)', () => {
  it('initialize then tools/list returns exactly the eight names with hints', async () => {
    expect((await rpc('initialize', INIT_PARAMS)).status).toBe(200);
    const r = await rpc('tools/list');
    expect(r.status).toBe(200);
    const tools = r.body.result.tools as any[];
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(8);
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const n of ['ace_get_day', 'ace_list_items', 'ace_list_people']) {
      expect(by[n].annotations.readOnlyHint).toBe(true);
      expect(by[n].annotations.destructiveHint).toBe(false);
    }
    for (const n of ['ace_add_item', 'ace_update_item', 'ace_schedule_item', 'ace_close_item', 'ace_hand_off']) {
      expect(by[n].annotations.readOnlyHint).toBe(false);
    }
    expect(by.ace_close_item.annotations.destructiveHint).toBe(true);
    for (const t of tools) {
      expect(typeof t.title).toBe('string');
      expect(typeof t.annotations.idempotentHint).toBe('boolean');
      expect(t.name).not.toMatch(/send|delete|pay|desk/);
    }
  });

  it('a JSON-only client gets a JSON body', async () => {
    const res = await mcpPost(mcpRequest({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }, { accept: 'application/json' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(body.id).toBe(7);
    expect(body.result.tools).toHaveLength(8);
  });

  it('ace_get_day returns the design day', async () => {
    const r = await call('ace_get_day');
    const out = r.body.result.structuredContent;
    expect(r.body.result.isError).toBeFalsy();
    expect(JSON.parse(r.body.result.content[0].text)).toEqual(out);
    expect(out.three.map((i: any) => i.title)).toEqual(['Approve the final cut', 'Sign the client contract', 'Bank call about the loan']);
    expect(out.decisions.map((i: any) => i.title)).toEqual(['Hire a second editor', 'Approve the January budget']);
    expect(out.chases_due.map((i: any) => i.title)).toEqual(['Client invoice']);
    expect(out.free_minutes).toBe(100);
    expect(out.needed_minutes).toBe(180);
    expect(out.summary).toBe('Two wait on your yes. One to chase.');
    expect(out.day_line).toBe('Three need 3 h. Move the bank call?');
    expect(Object.keys(out.three[0]).sort()).toEqual(
      ['day', 'due_date', 'est_minutes', 'id', 'kind', 'needs_choice', 'person', 'slip_count', 'slot', 'source', 'status', 'title'].sort(),
    );
  });

  it('ace_list_items buckets and person filter', async () => {
    const titles = async (args: Record<string, unknown>) => (await call('ace_list_items', args)).body.result.structuredContent.items.map((i: any) => i.title);
    expect(await titles({ bucket: 'today' })).toHaveLength(3);
    expect(await titles({ bucket: 'tomorrow' })).toEqual([]);
    expect(await titles({ bucket: 'decide' })).toEqual(['Hire a second editor', 'Approve the January budget']);
    expect(await titles({ bucket: 'chase' })).toHaveLength(5);
    expect(await titles({ bucket: 'later' })).toHaveLength(3);
    expect(await titles({ bucket: 'all_open' })).toHaveLength(13);
    expect(await titles({ bucket: 'chase', person: 'ravi' })).toEqual(['Client invoice', 'Site photos']);
    expect(await titles({ bucket: 'all_open', person: 'Nobody' })).toEqual([]);
    const bad = await call('ace_list_items', { bucket: 'everything' });
    expect(bad.body.error ?? bad.body.result.isError).toBeTruthy();
  });

  it('ace_list_people: owes-you and you-owe per person, no phone', async () => {
    const out = (await call('ace_list_people')).body.result.structuredContent;
    expect(out.people.map((p: any) => p.name)).toEqual(['Ravi', 'Priya', 'Arun', 'Meera']);
    const ravi = out.people[0];
    expect(ravi.owes_you).toHaveLength(2);
    expect(ravi.you_owe).toHaveLength(1);
    expect(Object.keys(ravi).sort()).toEqual(['name', 'owes_you', 'you_owe']);
  });

  it('a write creates an item with source connector and one thread message with origin connector', async () => {
    const store = getStore();
    const before = (await store.listMessages(DEMO_USER_ID, { limit: 100 })).messages.length;
    const r = await call('ace_add_item', { kind: 'decide', title: 'Approve the March shoot budget' });
    expect(r.body.result.isError).toBeFalsy();
    const item = r.body.result.structuredContent.item;
    expect(item.source).toBe('connector');
    expect((await store.getItem(DEMO_USER_ID, item.id))!.source).toBe('connector');
    const msgs = (await store.listMessages(DEMO_USER_ID, { limit: 100 })).messages;
    expect(msgs).toHaveLength(before + 1);
    const last = msgs[msgs.length - 1]!;
    expect(last.origin).toBe('connector');
    expect(last.blocks).toEqual([{ type: 'text', text: 'Connector added: Approve the March shoot budget' }]);
  });

  it('every change marks the item connector and adds one "Connector changed" message', async () => {
    const store = getStore();
    const count = async () => (await store.listMessages(DEMO_USER_ID, { limit: 200 })).messages.filter((m) => m.origin === 'connector').length;
    const steps: [string, Record<string, unknown>][] = [
      ['ace_update_item', { item_id: 'item-reel-feedback', est_minutes: 45 }],
      ['ace_schedule_item', { item_id: 'item-reel-feedback', day: 'tomorrow' }],
      ['ace_hand_off', { item_id: 'item-reel-feedback', person_name: 'Ravi', due_date: '2026-12-12' }],
      ['ace_close_item', { item_id: 'item-hire-editor', outcome: 'yes' }],
      ['ace_close_item', { item_id: 'item-final-cut', outcome: 'done' }],
      ['ace_close_item', { item_id: 'item-vendor-list', outcome: 'dropped' }],
    ];
    let n = await count();
    for (const [name, args] of steps) {
      const r = await call(name, args);
      expect(r.body.result.isError, name).toBeFalsy();
      const item = r.body.result.structuredContent.item;
      expect(item.source).toBe('connector');
      expect((await store.getItem(DEMO_USER_ID, item.id))!.source).toBe('connector');
      expect(await count()).toBe(++n);
      const msgs = (await store.listMessages(DEMO_USER_ID, { limit: 200 })).messages;
      expect(msgs[msgs.length - 1]!.blocks).toEqual([{ type: 'text', text: `Connector changed: ${item.title}` }]);
    }
    expect((await store.getItem(DEMO_USER_ID, 'item-reel-feedback'))!.kind).toBe('chase');
    expect((await store.getItem(DEMO_USER_ID, 'item-hire-editor'))!.decision).toBe('yes');
    expect((await store.getItem(DEMO_USER_ID, 'item-vendor-list'))!.status).toBe('dropped');
  });

  it('a failed write returns the error code, changes nothing and adds no message', async () => {
    const store = getStore();
    const before = (await store.listMessages(DEMO_USER_ID, { limit: 200 })).messages.length;
    const full = await call('ace_schedule_item', { item_id: 'item-reel-feedback', day: 'today' });
    expect(full.body.result.isError).toBe(true);
    expect(full.body.result.structuredContent.error.code).toBe('day_full');
    expect(full.body.result.structuredContent.error.details.day_items).toHaveLength(3);
    const nf = await call('ace_close_item', { item_id: 'nope', outcome: 'done' });
    expect(nf.body.result.structuredContent.error.code).toBe('not_found');
    const wk = await call('ace_close_item', { item_id: 'item-final-cut', outcome: 'yes' });
    expect(wk.body.result.structuredContent.error.code).toBe('wrong_kind');
    expect((await store.listMessages(DEMO_USER_ID, { limit: 200 })).messages).toHaveLength(before);
    expect((await store.getItem(DEMO_USER_ID, 'item-reel-feedback'))!.source).toBe('app');
  });

  it('add on a full day still adds, with day_full info', async () => {
    const r = await call('ace_add_item', { kind: 'do', title: 'Call the auditor', day: 'today' });
    const out = r.body.result.structuredContent;
    expect(out.placed).toBe(false);
    expect(out.day_full).toBe(true);
    expect(out.day_items).toHaveLength(3);
    expect(out.item.day).toBeNull();
  });

  it('no response contains a phone number or the word phone (every tool, success and error)', async () => {
    const bodies: string[] = [];
    const record = async (p: Promise<{ raw: string; body: any }>) => {
      const r = await p;
      bodies.push(r.raw, JSON.stringify(r.body));
      return r;
    };
    await record(rpc('initialize', INIT_PARAMS));
    await record(rpc('tools/list'));
    await record(call('ace_get_day'));
    for (const bucket of ['today', 'tomorrow', 'decide', 'chase', 'later', 'all_open']) {
      await record(call('ace_list_items', { bucket }));
      await record(call('ace_list_items', { bucket, person: 'Ravi' }));
    }
    await record(call('ace_list_people'));
    const added = await record(call('ace_add_item', { kind: 'chase', title: 'Signed NDA', person_name: 'Ravi', due_date: '2026-12-08' }));
    const id = added.body.result.structuredContent.item.id;
    await record(call('ace_add_item', { kind: 'chase', title: 'No person' }));
    await record(call('ace_add_item', { kind: 'do', title: 'Full day', day: 'today' }));
    await record(call('ace_update_item', { item_id: id, title: 'Signed NDA back' }));
    await record(call('ace_update_item', { item_id: 'nope' }));
    await record(call('ace_schedule_item', { item_id: 'item-reference-letter', day: 'tomorrow' }));
    await record(call('ace_schedule_item', { item_id: id, day: 'today' }));
    await record(call('ace_hand_off', { item_id: 'item-review-script', person_name: 'Ravi', due_date: '2026-12-10' }));
    await record(call('ace_hand_off', { item_id: id, person_name: 'Ravi', due_date: '2026-12-10' }));
    await record(call('ace_close_item', { item_id: id, outcome: 'done' }));
    await record(call('ace_close_item', { item_id: 'item-january-budget', outcome: 'no' }));
    await record(call('ace_close_item', { item_id: 'nope', outcome: 'dropped' }));
    await record(call('ace_add_item', { kind: 'nope', title: '' }));
    await record(call('ace_get_day'));
    await record(call('ace_list_people'));
    await record(call('ace_list_items', { bucket: 'all_open' }));
    expect(bodies.length).toBeGreaterThan(40);
    for (const b of bodies) {
      expect(b.toLowerCase()).not.toContain('phone');
      expect(b).not.toContain('919812345678');
      expect(b).not.toContain('9812345678');
      expect(b).not.toMatch(/wa\.me/);
      expect(b.toLowerCase()).not.toContain('desk');
    }
  });

  it('the user comes from the key, never from tool arguments', async () => {
    const store = getStore();
    const other = '11111111-1111-4111-8111-111111111111';
    const { token } = await mintConnectorToken(store, other, 'other', new Date(NOW));
    const auth = `Bearer ${token}`;
    const theirs = await call('ace_list_items', { bucket: 'all_open' }, { auth });
    expect(theirs.body.result.structuredContent.items).toEqual([]);
    const sneaky = await call('ace_list_items', { bucket: 'all_open', user_id: DEMO_USER_ID, userId: DEMO_USER_ID }, { auth });
    expect(sneaky.body.result.structuredContent?.items ?? []).toEqual([]);
    const add = await call('ace_add_item', { kind: 'decide', title: 'Their own', user_id: DEMO_USER_ID }, { auth });
    const id = add.body.result.structuredContent.item.id;
    expect(await store.getItem(other, id)).not.toBeNull();
    expect(await store.getItem(DEMO_USER_ID, id)).toBeNull();
    // the demo user's items are invisible to the other key
    const peek = await call('ace_close_item', { item_id: 'item-final-cut', outcome: 'done' }, { auth });
    expect(peek.body.result.structuredContent.error.code).toBe('not_found');
    expect((await store.getItem(DEMO_USER_ID, 'item-final-cut'))!.status).toBe('open');
  });

  it('requests running at once each see their own user', async () => {
    const store = getStore();
    const other = '22222222-2222-4222-8222-222222222222';
    const { token } = await mintConnectorToken(store, other, 'other', new Date(NOW));
    const runs = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        call('ace_list_items', { bucket: 'all_open' }, i % 2 ? { auth: `Bearer ${token}` } : {}).then((r) => [i, r.body.result.structuredContent.items.length] as const),
      ),
    );
    for (const [i, n] of runs) expect(n).toBe(i % 2 ? 0 : 13);
  });

  it('there is no user context outside a verified request', () => {
    expect(() => connectorContext()).toThrow();
  });
});
