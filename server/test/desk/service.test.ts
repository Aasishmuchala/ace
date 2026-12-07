import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getStateRoute } from '../../app/api/state/route';
import { POST as action } from '../../app/api/action/route';
import { POST as reset } from '../../app/api/dev/reset/route';
import { POST as devDesk } from '../../app/api/dev/desk/route';
import { POST as connect } from '../../app/api/desk/connect/route';
import { POST as refresh } from '../../app/api/desk/refresh/route';
import { DELETE as disconnect, GET as deskInfo } from '../../app/api/desk/route';
import { State } from '../../lib/contract';
import { DeskError, connectDesk, deskReader, liveDesk, sealKey, type DeskEnv } from '../../lib/desk';
import { getState } from '../../lib/domain/state';
import { getStore } from '../../lib/store';
import { createMemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID, seedDesign, seedEmpty } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const C = JSON.stringify({ app: 'sthyra-desk', v: 1, address: 'https://sthyra-desk.vercel.app/api/v1', key: K });
const T0 = '2026-12-07T02:30:00.000Z';
const at = (minutes: number, base = T0) => new Date(Date.parse(base) + minutes * 60_000).toISOString();

/** Every response body seen in this file; none may hold the key. */
const bodies: string[] = [];

const req = (path: string, init: { method?: string; body?: unknown; raw?: string; now?: string; auth?: string } = {}) => {
  const headers: Record<string, string> = { authorization: init.auth ?? 'Bearer dev', 'x-ace-now': init.now ?? T0 };
  let body: string | undefined;
  if (init.raw !== undefined) body = init.raw;
  else if (init.body !== undefined) body = JSON.stringify(init.body);
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`http://localhost${path}`, { method: init.method ?? 'GET', headers, body });
};
async function read(r: Response): Promise<{ status: number; body: any }> {
  const text = await r.text();
  bodies.push(text);
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

const doReset = async (seed: 'design' | 'empty') => {
  const r = await reset(req('/api/dev/reset', { method: 'POST', body: { seed } }));
  expect(r.status).toBe(200);
};
const mode = async (m?: string) => read(await devDesk(req('/api/dev/desk', { method: 'POST', body: m === undefined ? {} : { mode: m } })));
const calls = async () => (await mode()).body.calls as number;
const state = async (now = T0) => {
  const r = await read(await getStateRoute(req('/api/state', { now })));
  expect(r.status).toBe(200);
  return r.body;
};
const doConnect = async (code: string = C, now = T0) => read(await connect(req('/api/desk/connect', { method: 'POST', body: { code }, now })));
const doRefresh = async (now = T0) => read(await refresh(req('/api/desk/refresh', { method: 'POST', now })));
const op = async (o: string, args: unknown, now = T0) => read(await action(req('/api/action', { method: 'POST', body: { op: o, args }, now })));
const items = async () => getStore().listItems(DEMO_USER_ID);

beforeEach(async () => {
  await doReset('empty');
});

describe('seeds and the connect prompt', () => {
  it('the design seed draws no desk card; the empty seed draws the connect card', async () => {
    await doReset('design');
    expect('desk' in (await state()).brief).toBe(false);
    await doReset('empty');
    const d = (await state()).brief.desk;
    expect(d).toMatchObject({ connected: false, status: 'none', connect_label: 'Connect', line_rest: "Scan the desk's code once. Late work and deadlines show here." });
    expect(d.buttons).toEqual([{ id: 'desk:dismiss', label: 'Not now', style: 'outline', icon: null, action: { type: 'op', op: 'dismiss_desk_prompt', args: {} } }]);
  });
  it('"Not now" removes the card', async () => {
    const r = await op('dismiss_desk_prompt', {});
    expect(r.status).toBe(200);
    expect('desk' in r.body.state.brief).toBe(false);
  });
  it('the empty seed state equals the empty fixture except now', async () => {
    const fixture = (await import('../../../contract/fixtures/state.empty.json')).default as Record<string, unknown>;
    expect({ ...(await state()), now: undefined }).toEqual({ ...fixture, now: undefined });
  });
});

describe('POST /api/desk/connect', () => {
  it('connects with the code: the card fills, the answer holds no part of the key', async () => {
    const r = await doConnect();
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(State.safeParse(r.body.state).success).toBe(true);
    const d = r.body.state.brief.desk;
    expect(d.connected).toBe(true);
    expect(d.line_accent).toBe('One project late.');
    expect(d.line_rest).toBe('Two wait on a client.');
    expect(d.stats.map((s: { value: string }) => s.value)).toEqual(['4', '1', '3', '1']);
    expect(d.rows).toEqual([{ label: 'The Banyan Residences', value: 'Still renders · In 4 days', accent: false }]);
    expect(d.source).toBe('Sthyra Desk · just now');
    expect(d.suggestions).toEqual([]);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain('abcdefghij');
    expect(text).not.toContain(K);
    expect(await calls()).toBe(3); // root, overview, deliverables
  });
  it('connects with a pasted key too', async () => {
    expect((await doConnect(K)).status).toBe(200);
    expect((await read(await deskInfo(req('/api/desk')))).body.connected).toBe(true);
  });
  it('a code that is not a desk code, or points elsewhere, makes no call and stores nothing', async () => {
    const bad = await doConnect('hello');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: 'bad_code', message: 'That is not a desk code.' });
    const evil = await doConnect(C.replace('sthyra-desk.vercel.app', 'evil.example'));
    expect(evil.status).toBe(400);
    expect(evil.body.error).toMatchObject({ code: 'bad_address', message: 'That code points somewhere else. Not connected.' });
    expect(JSON.stringify(evil.body)).not.toContain('evil');
    expect(await calls()).toBe(0);
    expect((await read(await deskInfo(req('/api/desk')))).body.connected).toBe(false);
  });
  it('a body over 2,000 bytes, or with no code, is bad_code', async () => {
    const big = await read(await connect(req('/api/desk/connect', { method: 'POST', raw: JSON.stringify({ code: C, pad: 'x'.repeat(2100) }) })));
    expect(big.status).toBe(400);
    expect(big.body.error.code).toBe('bad_code');
    const none = await read(await connect(req('/api/desk/connect', { method: 'POST', raw: '{"nope":1}' })));
    expect(none.body.error.code).toBe('bad_code');
    const junk = await read(await connect(req('/api/desk/connect', { method: 'POST', raw: 'not json' })));
    expect(junk.body.error.code).toBe('bad_code');
  });
  it('a refused key answers desk_key_off (409, never 401) and stores nothing', async () => {
    await mode('key_off');
    const r = await doConnect();
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'desk_key_off', message: 'That key is switched off. Make a new one in the desk.' });
    expect(await calls()).toBe(1);
    expect(await getStore().getDesk(DEMO_USER_ID)).toBeNull();
  });
  it('a busy desk answers desk_busy with retry_in_s; a desk that is down answers desk_unreachable', async () => {
    await mode('busy');
    const b = await doConnect();
    expect(b.status).toBe(429);
    expect(b.body.error).toMatchObject({ code: 'desk_busy', details: { retry_in_s: 120 } });
    await mode('down');
    // after the 120 seconds the 429 asked for (the gate keeps connect away from the desk until then)
    const d = await doConnect(C, at(3));
    expect(d.status).toBe(502);
    expect(d.body.error.code).toBe('desk_unreachable');
    expect(await getStore().getDesk(DEMO_USER_ID)).toBeNull();
  });
  it('a connector key or no session gets 401', async () => {
    expect((await connect(req('/api/desk/connect', { method: 'POST', body: { code: C }, auth: `Bearer ace_${'a'.repeat(43)}` }))).status).toBe(401);
    expect((await deskInfo(req('/api/desk', { auth: '' }))).status).toBe(401);
    expect((await refresh(req('/api/desk/refresh', { method: 'POST', auth: 'Bearer nope' }))).status).toBe(401);
  });
  it('stores the key sealed, never in the clear', async () => {
    await doConnect();
    const sealed = (await getStore().getDeskSecret(DEMO_USER_ID)) as string;
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(sealed).not.toContain('abcdefghij');
    const row = await getStore().getDesk(DEMO_USER_ID);
    expect(JSON.stringify(row)).not.toContain(sealed);
    expect(JSON.stringify(row)).not.toContain('abcdefghij');
  });
});

describe('GET and DELETE /api/desk', () => {
  it('reports the connection without the key', async () => {
    expect((await read(await deskInfo(req('/api/desk')))).body).toEqual({
      connected: false, status: null, desk_name: null, host: null, key_prefix: null, connected_at: null, last_ok_at: null,
    });
    await doConnect();
    const r = await read(await deskInfo(req('/api/desk')));
    expect(r.body).toEqual({
      connected: true, status: 'ok', desk_name: 'Sthyra Studios', host: 'sthyra-desk.vercel.app', key_prefix: 'desk_01234',
      connected_at: T0, last_ok_at: T0,
    });
  });
  it('disconnect forgets the key and the digest and leaves no card', async () => {
    await doConnect();
    const r = await read(await disconnect(req('/api/desk', { method: 'DELETE' })));
    expect(r.status).toBe(200);
    expect('desk' in r.body.state.brief).toBe(false);
    expect(await getStore().getDesk(DEMO_USER_ID)).toBeNull();
    expect(await getStore().getDeskSecret(DEMO_USER_ID)).toBeNull();
    expect((await getStore().getSettings(DEMO_USER_ID)).desk_prompt_dismissed).toBe(true);
  });
});

describe('POST /api/desk/refresh', () => {
  it('calls the desk at most once in 30 seconds', async () => {
    await doConnect();
    const n0 = await calls();
    expect((await doRefresh(at(1))).status).toBe(200);
    expect(await calls()).toBe(n0 + 2);
    expect((await doRefresh(at(1.25))).status).toBe(200);
    expect(await calls()).toBe(n0 + 2);
    expect((await doRefresh(at(1.6))).status).toBe(200);
    expect(await calls()).toBe(n0 + 4);
  });
  it('without a connection answers desk_not_connected', async () => {
    const r = await doRefresh();
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('desk_not_connected');
  });
});

describe('desk failures', () => {
  it('key_off stops every further desk call', async () => {
    await doConnect();
    await mode('key_off');
    const n0 = await calls();
    const r = await doRefresh(at(1));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('desk_key_off');
    expect(await calls()).toBe(n0 + 1); // /overview refused; /deliverables never asked
    const s = await state(at(30));
    expect(s.brief.desk).toMatchObject({ status: 'key_off', line_accent: 'The desk key is off.', connect_label: 'Scan again' });
    await doRefresh(at(60));
    await state(at(120));
    await mode('ok');
    await state(at(240));
    await doRefresh(at(300));
    expect(await calls()).toBe(n0 + 1);
    const reader = deskReader(getStore());
    expect(await reader.overview(DEMO_USER_ID, new Date(at(400)))).toEqual({ error: 'desk_key_off' });
    expect(await calls()).toBe(n0 + 1);
    // a new code starts again
    expect((await doConnect(C, at(500))).status).toBe(200);
    expect((await state(at(500))).brief.desk.status).toBe('ok');
  });
  it('busy waits for as long as the desk says', async () => {
    await doConnect();
    await mode('busy');
    const n0 = await calls();
    await state(at(11)); // stale: one call, answered 429 with Retry-After 120
    expect(await calls()).toBe(n0 + 1);
    await state(at(12));
    await state(at(12.9));
    expect(await calls()).toBe(n0 + 1);
    const r = await doRefresh(at(12.5));
    expect(r.status).toBe(429);
    expect(r.body.error.details.retry_in_s).toBe(30);
    expect(await calls()).toBe(n0 + 1);
    await mode('ok');
    const s = await state(at(13.1));
    expect(await calls()).toBe(n0 + 3);
    expect(s.brief.desk.source).toBe('Sthyra Desk · just now');
  });
  it('down keeps the cached card and the state read still answers', async () => {
    await doConnect();
    await mode('down');
    const s = await state(at(11));
    expect(s.brief.desk.line_accent).toBe('One project late.');
    expect(s.brief.desk.stats).toHaveLength(4);
    expect(s.brief.desk.source).toBe('Sthyra Desk · 11 min ago');
    const n = await calls();
    await state(at(11.5)); // one minute wait after a desk that did not answer
    expect(await calls()).toBe(n);
    const r = await doRefresh(at(11.5));
    expect(r.status).toBe(429);
  });
  it('a state read never fails, even when the store cannot read the desk', async () => {
    const store = createMemoryStore();
    await seedEmpty(store);
    const broken = new Proxy(store, {
      get: (t, k) => (k === 'getDesk' || k === 'listHandled' ? async () => { throw new Error('boom'); } : (t as never)[k]),
    });
    const s = await getState(broken, DEMO_USER_ID, new Date(T0));
    expect(State.safeParse(s).success).toBe(true);
    expect('desk' in s.brief).toBe(false);
  });
});

describe('suggestions: accept and skip', () => {
  const DAY9 = '2026-12-09T02:30:00.000Z';
  const REF = 'reply:d1:2026-12-09';

  it('accept makes exactly one chase, saves the phone, and a repeat returns the same item', async () => {
    await doConnect();
    const s = await state(DAY9);
    expect(s.brief.desk.suggestions).toHaveLength(1);
    expect(s.brief.desk.suggestions[0]).toMatchObject({ ref: REF, label: 'Chase', label_detail: 'Today', title: 'Banyan Developers · reply on still renders', sub: 'The Banyan Residences' });
    const before = (await items()).length;
    const r = await op('desk_accept', { ref: REF }, DAY9);
    expect(r.status).toBe(200);
    expect(r.body.result.item).toMatchObject({ kind: 'chase', title: 'Still renders reply', person: 'Priya Menon', due_date: '2026-12-09', status: 'open' });
    expect((await items()).length).toBe(before + 1);
    const priya = await getStore().findPersonByName(DEMO_USER_ID, 'Priya Menon');
    expect(priya?.phone_e164).toBe('919845000000');
    expect(r.body.state.brief.desk.suggestions).toEqual([]);
    const again = await op('desk_accept', { ref: REF }, DAY9);
    expect(again.status).toBe(200);
    expect(again.body.result.item.id).toBe(r.body.result.item.id);
    expect((await items()).length).toBe(before + 1);
  });
  it('an existing phone is never overwritten', async () => {
    await getStore().createPerson(DEMO_USER_ID, { name: 'Priya Menon', phone_e164: '919811111111', created_at: T0 });
    await doConnect();
    expect((await op('desk_accept', { ref: REF }, DAY9)).status).toBe(200);
    expect((await getStore().findPersonByName(DEMO_USER_ID, 'priya menon'))?.phone_e164).toBe('919811111111');
  });
  it('if /clients fails the chase is still made with the client name', async () => {
    await doConnect();
    await state(DAY9);
    await mode('down');
    const r = await op('desk_accept', { ref: REF }, DAY9);
    expect(r.status).toBe(200);
    expect(r.body.result.item).toMatchObject({ kind: 'chase', person: 'Banyan Developers', title: 'Still renders reply' });
  });
  it('the late project becomes a decide; skip stays skipped', async () => {
    await mode('late');
    await doConnect();
    const s = await state();
    const LATE = 'late:STH-26-015:30 Dec 2026';
    expect(s.brief.desk.suggestions.map((x: { ref: string }) => x.ref)).toEqual([LATE]);
    expect(s.brief.desk.rows[0]).toEqual({ label: 'The Banyan Residences', value: 'Concept sign-off · 3 days late', accent: true });
    const before = (await items()).length;
    const sk = await op('desk_skip', { ref: LATE });
    expect(sk.status).toBe(200);
    expect(sk.body.state.brief.desk.suggestions).toEqual([]);
    expect((await op('desk_skip', { ref: LATE })).status).toBe(200);
    const acc = await op('desk_accept', { ref: LATE });
    expect(acc.status).toBe(404);
    expect(acc.body.error.code).toBe('not_found');
    expect((await items()).length).toBe(before);
    expect((await state(at(20))).brief.desk.suggestions).toEqual([]);
  });
  it('accepting the late project makes one decide', async () => {
    await mode('late');
    await doConnect();
    const r = await op('desk_accept', { ref: 'late:STH-26-015:30 Dec 2026' });
    expect(r.body.result.item).toMatchObject({ kind: 'decide', title: 'Move the delivery date for The Banyan Residences?' });
  });
  it('a ref that is not a current suggestion is not_found; no desk is desk_not_connected', async () => {
    expect((await op('desk_accept', { ref: REF }, DAY9)).body.error.code).toBe('desk_not_connected');
    await doConnect();
    const r = await op('desk_accept', { ref: REF }); // 7 Dec: not due yet
    expect(r.status).toBe(404);
    expect(r.body.error).toMatchObject({ code: 'not_found', message: 'Not on the desk.' });
    expect((await op('desk_skip', { ref: 'reply:nope:2026-12-09' }, DAY9)).body.error.code).toBe('not_found');
  });
  it('connect and refresh create no item', async () => {
    const before = (await items()).length;
    await doConnect(C, DAY9);
    await doRefresh(at(5, DAY9));
    await state(at(30, DAY9));
    expect((await items()).length).toBe(before);
  });
});

describe('POST /api/dev/desk', () => {
  it('sets the mode, counts calls, and reset puts it back to ok with no calls', async () => {
    expect((await mode('busy')).body).toEqual({ ok: true, mode: 'busy', calls: 0 });
    expect((await mode('nope')).status).toBe(400);
    await mode('ok');
    await doConnect();
    expect((await mode()).body).toEqual({ ok: true, mode: 'ok', calls: 3 });
    await mode('down');
    await doReset('empty');
    expect((await mode()).body).toEqual({ ok: true, mode: 'ok', calls: 0 });
  });
});

describe('the reader (for the assistant)', () => {
  it('answers desk_not_connected without a connection', async () => {
    const r = deskReader(getStore());
    expect(await r.overview(DEMO_USER_ID, new Date(T0))).toEqual({ error: 'desk_not_connected' });
    expect(await r.project(DEMO_USER_ID, 'banyan', new Date(T0))).toEqual({ error: 'desk_not_connected' });
  });
  it('overview live, then the digest with as_of when the desk is down', async () => {
    await doConnect();
    const r = deskReader(getStore());
    const live = (await r.overview(DEMO_USER_ID, new Date(T0))) as Record<string, any>;
    expect(live.counts.projects).toBe(4);
    expect(live.as_of).toBeUndefined();
    await mode('down');
    const cached = (await r.overview(DEMO_USER_ID, new Date(at(5)))) as Record<string, any>;
    expect(cached.as_of).toBe('5 min ago');
    expect(cached.counts.late).toBe(1);
    expect(cached.this_week).toHaveLength(1);
  });
  it('project by name, by code ignoring case, none and not found', async () => {
    await doConnect();
    const r = deskReader(getStore());
    const p = (await r.project(DEMO_USER_ID, 'banyan', new Date(T0))) as Record<string, any>;
    expect(p.code).toBe('STH-26-015');
    const text = JSON.stringify(p);
    for (const s of ['29ABCDE1234F1Z5', 'priya@banyan.example', '98450', 'Whitefield']) expect(text).not.toContain(s);
    expect(text).toContain('Priya Menon');
    expect(((await r.project(DEMO_USER_ID, 'sth-26-015', new Date(T0))) as Record<string, any>).name).toBe('The Banyan Residences');
    expect(await r.project(DEMO_USER_ID, 'zzz', new Date(T0))).toEqual({ error: 'not_found', projects: [{ code: 'STH-26-015', name: 'The Banyan Residences' }] });
  });
  it('several matches are ambiguous; a busy desk is desk_busy', async () => {
    const store = createMemoryStore();
    await seedDesign(store);
    const list = { items: [
      { code: 'A-1', name: 'Lake House', client_name: 'Rao' },
      { code: 'A-2', name: 'Lake View', client_name: 'Iyer' },
    ] };
    let busy = false;
    const env: DeskEnv = {
      allowedHosts: ['sthyra-desk.vercel.app'],
      secret: () => Buffer.alloc(32, 7),
      client: () => ({
        get: async (path: string) => {
          if (busy) throw new DeskError('desk_busy', 60);
          return path === '' ? { version: 1, desk: 'Test desk' } : path === '/projects' ? list : path === '/overview' ? { nope: 1 } : { items: [] };
        },
      }),
    };
    await connectDesk(store, DEMO_USER_ID, C, new Date(T0), env);
    const r = deskReader(store, env);
    // the overview above did not fit, so the desk counts as not answering for one minute
    expect(await r.project(DEMO_USER_ID, 'lake', new Date(at(0.5)))).toEqual({ error: 'desk_busy' });
    expect(await r.project(DEMO_USER_ID, 'lake', new Date(at(1)))).toEqual({
      error: 'ambiguous',
      matches: [{ code: 'A-1', name: 'Lake House', client_name: 'Rao' }, { code: 'A-2', name: 'Lake View', client_name: 'Iyer' }],
    });
    busy = true;
    expect(await r.project(DEMO_USER_ID, 'lake', new Date(at(2)))).toEqual({ error: 'desk_busy' });
    expect(await r.overview(DEMO_USER_ID, new Date(at(2.5)))).toEqual({ error: 'desk_busy' });
  });
});

describe('the live client through the service (spy fetch, never the network)', () => {
  it('connect with a refused key makes one call, stores nothing, and the request carried only the bearer', async () => {
    const store = createMemoryStore();
    await seedEmpty(store);
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (u: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(u), init: init ?? {} });
      return new Response('{"error":"This key is not valid."}', { status: 401 });
    }) as typeof fetch;
    const env: DeskEnv = {
      allowedHosts: ['sthyra-desk.vercel.app'],
      secret: () => Buffer.alloc(32, 9),
      client: ({ address, key }) => liveDesk({ address, key, allowedHosts: ['sthyra-desk.vercel.app'], fetchImpl }),
    };
    await expect(connectDesk(store, DEMO_USER_ID, C, new Date(T0), env)).rejects.toMatchObject({ code: 'desk_key_off' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe('https://sthyra-desk.vercel.app/api/v1');
    expect(seen[0]?.init.headers).toEqual({ Authorization: `Bearer ${K}` });
    expect(await store.getDesk(DEMO_USER_ID)).toBeNull();
    await expect(connectDesk(store, DEMO_USER_ID, C.replace('sthyra-desk.vercel.app', 'evil.example'), new Date(T0), env)).rejects.toMatchObject({ code: 'bad_address' });
    expect(seen).toHaveLength(1);
  });
  it('a stored key that cannot be opened is treated as key_off, with no call', async () => {
    const store = createMemoryStore();
    await seedEmpty(store);
    let n = 0;
    const env: DeskEnv = {
      allowedHosts: ['sthyra-desk.vercel.app'],
      secret: () => Buffer.alloc(32, 1),
      client: () => ({ get: async () => (n++, {}) }),
    };
    await store.putDesk(DEMO_USER_ID, {
      address: 'https://sthyra-desk.vercel.app/api/v1', key_cipher: sealKey(K, DEMO_USER_ID, Buffer.alloc(32, 2)), key_prefix: 'desk_01234',
      desk_name: null, status: 'ok', connected_at: T0, last_ok_at: null, retry_at: null, refresh_tried_at: null, digest: null, digest_at: null,
    });
    expect(await deskReader(store, env).overview(DEMO_USER_ID, new Date(T0))).toEqual({ error: 'desk_key_off' });
    expect(n).toBe(0);
    expect((await store.getDesk(DEMO_USER_ID))?.status).toBe('key_off');
  });
});

describe('no response holds the key', () => {
  it('none of the bodies above', () => {
    expect(bodies.length).toBeGreaterThan(40);
    for (const b of bodies) {
      expect(b).not.toContain('abcdefghij');
      expect(b).not.toContain('ABCDEFGHIJ-_');
    }
  });
});
