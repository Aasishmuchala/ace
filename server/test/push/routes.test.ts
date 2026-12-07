import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as brief } from '../../app/api/cron/brief/route';
import { GET as close } from '../../app/api/cron/close/route';
import { DELETE as delDevice, POST as postDevice } from '../../app/api/devices/route';
import { CronResponse, OkResponse } from '../../lib/contract';
import { setPushConnect, type Connect, type H2Session } from '../../lib/push';
import { getMemoryStore } from '../../lib/store';
import { DEMO_DAY, DEMO_USER_ID, loadSeed } from '../../lib/store/seed';
import type { ItemRow } from '../../lib/store/types';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const SECRET = 'c'.repeat(40);
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const APPLE = { APNS_KEY_P8: privateKey, APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', APNS_BUNDLE_ID: 'com.sthyra.ace' };
const BRIEF_AT = '2026-12-07T01:00:00Z'; // 06:30 IST
const CLOSE_AT = '2026-12-07T13:00:00Z'; // 18:30 IST
const T1 = 'a1'.repeat(32);
const T2 = 'b2'.repeat(32);
const T3 = 'c3'.repeat(32);
const OTHER = '00000000-0000-4000-8000-0000000000b2';
const store = getMemoryStore()!;

/* The fake transport: every request is recorded; no socket is ever opened. */
let sent: { authority: string; token: string; text: string; authorization: string }[] = [];
let answers: Record<string, { status: number; reason?: string }> = {};
let opened = 0;
const jwtsSeen = new Set<string>();
const fake: Connect = (authority) => {
  opened += 1;
  const session: H2Session = {
    request(headers) {
      const token = String(headers[':path']).split('/').pop() as string;
      const stream = new EventEmitter() as EventEmitter & { setEncoding: () => void; end: (b: string) => void };
      stream.setEncoding = () => undefined;
      stream.end = (body: string) => {
        sent.push({ authority, token, text: JSON.parse(body).aps.alert.body, authorization: String(headers.authorization) });
        jwtsSeen.add(String(headers.authorization).slice(7));
        const a = answers[token] ?? { status: 200 };
        setImmediate(() => {
          stream.emit('response', { ':status': a.status });
          if (a.reason) stream.emit('data', JSON.stringify({ reason: a.reason }));
          stream.emit('end');
        });
      };
      return stream;
    },
    close: () => undefined,
  };
  return session;
};

/* Everything a test saw, checked at the end for secrets. */
const bodies: string[] = [];
const logs: string[] = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  });
}

const req = (path: string, init: { method?: string; auth?: string | null; now?: string; body?: unknown } = {}) => {
  const headers: Record<string, string> = {};
  if (init.auth !== null) headers.authorization = init.auth ?? `Bearer ${SECRET}`;
  if (init.now) headers['x-ace-now'] = init.now;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`http://localhost${path}`, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
};
const read = async (r: Response) => {
  const text = await r.text();
  bodies.push(text);
  return { status: r.status, body: JSON.parse(text) };
};
const runBrief = (q = '', now = BRIEF_AT) => brief(req(`/api/cron/brief${q}`, { now })).then(read);
const runClose = (q = '', now = CLOSE_AT) => close(req(`/api/cron/close${q}`, { now })).then(read);
const daily = async (userId: string, origin: 'brief' | 'close') =>
  (await store.listMessages(userId, { limit: 100 })).messages.filter((m) => m.origin === origin);
const device = (apns_token: string, env: 'development' | 'production' = 'production') => ({ apns_token, env, updated_at: BRIEF_AT });

function doToday(id: string, title: string, slot: number): ItemRow {
  const at = '2026-12-06T04:00:00.000Z';
  return {
    id, kind: 'do', title, short_title: null, status: 'open', person_id: null, due_date: null, est_minutes: 30, window_label: null,
    day: DEMO_DAY, slot, slip_count: 0, needs_choice: false, decision: null, source: 'app', chase_count: 0, last_chased_at: null,
    created_at: at, updated_at: at, done_at: null,
  };
}

beforeEach(async () => {
  process.env.CRON_SECRET = SECRET;
  Object.assign(process.env, APPLE);
  setPushConnect(fake);
  sent = [];
  answers = {};
  opened = 0;
  await loadSeed(store, 'design');
});
afterAll(() => {
  setPushConnect(null);
  vi.restoreAllMocks();
});

describe('cron secret', () => {
  for (const [name, fn] of [['brief', brief], ['close', close]] as const) {
    it(`${name}: missing or wrong secret gives 401 and does nothing`, async () => {
      await store.upsertDevice(DEMO_USER_ID, device(T1));
      const a = await read(await fn(req(`/api/cron/${name}`, { auth: null, now: BRIEF_AT })));
      const b = await read(await fn(req(`/api/cron/${name}`, { auth: `Bearer ${'d'.repeat(40)}`, now: BRIEF_AT })));
      const c = await read(await fn(req(`/api/cron/${name}?force=1`, { auth: 'Bearer dev', now: BRIEF_AT })));
      for (const r of [a, b, c]) {
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('unauthorized');
      }
      expect(await daily(DEMO_USER_ID, name)).toHaveLength(0);
      expect(sent).toHaveLength(0);
    });
  }
});

describe('brief', () => {
  it('first call stores one brief and sends to each device; a second sends nothing; force=1 sends again and stores nothing', async () => {
    await store.upsertDevice(DEMO_USER_ID, device(T1, 'production'));
    await store.upsertDevice(DEMO_USER_ID, device(T2, 'development'));
    const text = '3 need you today. Two wait on your yes. One to chase. Three need 3 h. Move the bank call?';

    const first = await runBrief();
    expect(first).toEqual({ status: 200, body: { ok: true, sent: 2 } });
    expect(CronResponse.safeParse(first.body).success).toBe(true);
    const msgs = await daily(DEMO_USER_ID, 'brief');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ role: 'assistant', origin: 'brief', day: DEMO_DAY, blocks: [{ type: 'text', text }] });
    expect(sent.map((s) => [s.token, s.authority, s.text]).sort()).toEqual([
      [T1, 'https://api.push.apple.com', text],
      [T2, 'https://api.sandbox.push.apple.com', text],
    ]);

    sent = [];
    expect(await runBrief('', '2026-12-07T01:40:00Z')).toEqual({ status: 200, body: { ok: true, sent: 0 } });
    expect(sent).toHaveLength(0);
    expect(await daily(DEMO_USER_ID, 'brief')).toHaveLength(1);

    expect(await runBrief('?force=1')).toEqual({ status: 200, body: { ok: true, sent: 2 } });
    expect(sent).toHaveLength(2);
    expect(await daily(DEMO_USER_ID, 'brief')).toHaveLength(1);
  });

  it('the next day stores a new brief and sends again', async () => {
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    await runBrief();
    expect((await runBrief('', '2026-12-08T01:00:00Z')).body).toEqual({ ok: true, sent: 1 });
    expect((await daily(DEMO_USER_ID, 'brief')).map((m) => m.day)).toEqual([DEMO_DAY, '2026-12-08']);
  });

  it('runs rollover first', async () => {
    await runBrief('', '2026-12-08T01:00:00Z');
    expect((await store.getSettings(DEMO_USER_ID)).last_rollover_on).toBe('2026-12-08');
    expect((await store.listItems(DEMO_USER_ID, { day: DEMO_DAY, status: 'open' }))).toHaveLength(0);
  });
});

describe('close', () => {
  it('first call stores one close and sends; a second sends nothing; force=1 sends again and stores nothing', async () => {
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    await store.upsertDevice(DEMO_USER_ID, device(T2, 'development'));
    const text = '3 of 3 left: Final cut, Client contract, Bank call. Move or drop?';

    expect(await runClose()).toEqual({ status: 200, body: { ok: true, sent: 2 } });
    const msgs = await daily(DEMO_USER_ID, 'close');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ role: 'assistant', origin: 'close', day: DEMO_DAY, blocks: [{ type: 'text', text }] });
    expect(sent.map((s) => s.text)).toEqual([text, text]);

    sent = [];
    expect((await runClose()).body).toEqual({ ok: true, sent: 0 });
    expect(sent).toHaveLength(0);
    expect(await daily(DEMO_USER_ID, 'close')).toHaveLength(1);

    expect((await runClose('?force=1')).body).toEqual({ ok: true, sent: 2 });
    expect(sent).toHaveLength(2);
    expect(await daily(DEMO_USER_ID, 'close')).toHaveLength(1);
  });

  it('counts done items and ignores dropped ones', async () => {
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    await store.patchItem(DEMO_USER_ID, 'item-final-cut', { status: 'done', done_at: '2026-12-07T06:00:00.000Z' });
    await runClose();
    expect(sent[0]?.text).toBe('2 of 3 left: Client contract, Bank call. Move or drop?');
  });

  it('nothing on today: no message and no push', async () => {
    await loadSeed(store, 'empty');
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    expect((await runClose()).body).toEqual({ ok: true, sent: 0 });
    expect(await daily(DEMO_USER_ID, 'close')).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});

describe('no Apple key, no device', () => {
  for (const missing of ['APNS_KEY_P8', 'APNS_KEY_ID', 'APNS_TEAM_ID'] as const) {
    it(`missing ${missing}: {ok:true, sent:0}, the message is still stored, nothing is opened`, async () => {
      delete process.env[missing];
      await store.upsertDevice(DEMO_USER_ID, device(T1));
      expect(await runBrief()).toEqual({ status: 200, body: { ok: true, sent: 0 } });
      expect(await runClose()).toEqual({ status: 200, body: { ok: true, sent: 0 } });
      expect(await daily(DEMO_USER_ID, 'brief')).toHaveLength(1);
      expect(await daily(DEMO_USER_ID, 'close')).toHaveLength(1);
      expect(opened).toBe(0);
    });
  }

  it('a user with no device: {ok:true, sent:0} and the message is stored', async () => {
    expect(await runBrief()).toEqual({ status: 200, body: { ok: true, sent: 0 } });
    expect(await daily(DEMO_USER_ID, 'brief')).toHaveLength(1);
    expect(opened).toBe(0);
  });
});

describe('users and devices', () => {
  it('two users each get their own text and neither gets the other', async () => {
    await store.patchSettings(OTHER, { display_name: 'Meera' });
    await store.insertItem(OTHER, doToday('other-1', 'Call the framer', 1));
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    await store.upsertDevice(OTHER, device(T3));
    expect((await runBrief()).body).toEqual({ ok: true, sent: 2 });
    const mine = sent.filter((s) => s.token === T1).map((s) => s.text);
    const theirs = sent.filter((s) => s.token === T3).map((s) => s.text);
    expect(mine).toEqual(['3 need you today. Two wait on your yes. One to chase. Three need 3 h. Move the bank call?']);
    expect(theirs).toEqual(['0 need you today. Nothing waits on you.']);
    expect((await daily(OTHER, 'brief'))[0]?.blocks).toEqual([{ type: 'text', text: theirs[0] }]);
    expect((await daily(DEMO_USER_ID, 'brief'))[0]?.blocks).toEqual([{ type: 'text', text: mine[0] }]);

    sent = [];
    expect((await runClose()).body).toEqual({ ok: true, sent: 2 });
    expect(sent.find((s) => s.token === T3)?.text).toBe('1 of 1 left: Call the framer. Move or drop?');
    expect(sent.find((s) => s.token === T1)?.text).toBe('3 of 3 left: Final cut, Client contract, Bank call. Move or drop?');
  });

  it('a gone device (410) loses its row; another failure keeps it', async () => {
    await store.upsertDevice(DEMO_USER_ID, device(T1));
    await store.upsertDevice(DEMO_USER_ID, device(T2));
    await store.upsertDevice(DEMO_USER_ID, device(T3));
    answers = { [T1]: { status: 410, reason: 'Unregistered' }, [T2]: { status: 400, reason: 'BadDeviceToken' }, [T3]: { status: 500, reason: 'InternalServerError' } };
    expect((await runBrief()).body).toEqual({ ok: true, sent: 0 });
    expect((await store.listDevices(DEMO_USER_ID)).map((d) => d.apns_token)).toEqual([T3]);
    expect(logs.filter((l) => l.startsWith('apns: send failed'))).toHaveLength(3);
  });
});

describe('device routes', () => {
  const dev = (method: 'POST' | 'DELETE', body: unknown, auth: string | null = 'Bearer dev') =>
    (method === 'POST' ? postDevice : delDevice)(req('/api/devices', { method, body, auth, now: BRIEF_AT })).then(read);

  it('need the app session: a connector key and no header both get 401', async () => {
    for (const method of ['POST', 'DELETE'] as const) {
      for (const auth of [null, `Bearer ace_${'x'.repeat(43)}`, `Bearer ${SECRET}`]) {
        const r = await dev(method, { apns_token: T1, env: 'production' }, auth);
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('unauthorized');
      }
    }
    expect(await store.listDevices(DEMO_USER_ID)).toEqual([]);
  });

  it('register, replace and remove a device', async () => {
    const a = await dev('POST', { apns_token: T1, env: 'development' });
    expect(a).toEqual({ status: 200, body: { ok: true } });
    expect(OkResponse.safeParse(a.body).success).toBe(true);
    expect(await store.listDevices(DEMO_USER_ID)).toEqual([{ apns_token: T1, env: 'development', updated_at: '2026-12-07T01:00:00.000Z' }]);

    expect((await dev('POST', { apns_token: T1.toUpperCase(), env: 'production' })).body).toEqual({ ok: true });
    expect((await store.listDevices(DEMO_USER_ID)).map((d) => [d.apns_token, d.env])).toEqual([[T1, 'production']]);

    await dev('POST', { apns_token: T2, env: 'production' });
    expect(await store.listDevices(DEMO_USER_ID)).toHaveLength(2);

    expect(await dev('DELETE', { apns_token: T1, env: 'production' })).toEqual({ status: 200, body: { ok: true } });
    expect((await store.listDevices(DEMO_USER_ID)).map((d) => d.apns_token)).toEqual([T2]);
    expect((await dev('DELETE', { apns_token: T1, env: 'production' })).body).toEqual({ ok: true });
  });

  it('a token that is not hex, or a bad env, is bad_request', async () => {
    for (const body of [{ apns_token: '../../x', env: 'production' }, { apns_token: 'abc', env: 'production' }, { apns_token: T1, env: 'prod' }, { apns_token: T1 }]) {
      const r = await dev('POST', body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('bad_request');
    }
    expect(await store.listDevices(DEMO_USER_ID)).toEqual([]);
  });
});

describe('secrets', () => {
  it('no response body or log line holds a full device token, the key text or the provider token', () => {
    expect(bodies.length).toBeGreaterThan(20);
    const jwts = [...jwtsSeen];
    expect(jwts.length).toBeGreaterThan(0);
    for (const text of [...bodies, ...logs]) {
      for (const t of [T1, T2, T3, T1.toUpperCase()]) expect(text.includes(t)).toBe(false);
      expect(text.includes('PRIVATE KEY')).toBe(false);
      expect(text.includes(privateKey.split('\n')[1] as string)).toBe(false);
      for (const j of jwts) expect(text.includes(j)).toBe(false);
    }
  });
});
