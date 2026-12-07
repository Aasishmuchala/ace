import { beforeEach, describe, expect, it } from 'vitest';
import { POST as reset } from '../../app/api/dev/reset/route';
import { POST as devDesk } from '../../app/api/dev/desk/route';
import { POST as connect } from '../../app/api/desk/connect/route';
import { CONNECT_REFUSALS, CONNECT_WINDOW_MS, connectDesk, DeskError, fakeDesk, type DeskEnv } from '../../lib/desk';
import { getStore } from '../../lib/store';
import { createMemoryStore, type MemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID } from '../../lib/store/seed';

process.env.ACE_STORE = 'memory';
process.env.ACE_ASSISTANT = 'stub';
process.env.ACE_DEV_TOKEN = 'dev';

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const C = JSON.stringify({ app: 'sthyra-desk', v: 1, address: 'https://sthyra-desk.vercel.app/api/v1', key: K });
const T0 = Date.parse('2026-12-07T02:30:00.000Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const U1 = '00000000-0000-4000-8000-0000000000b1';
const U2 = '00000000-0000-4000-8000-0000000000b2';

type Answer = 'ok' | 'key_off' | { busy: number | undefined } | 'down';

/** A desk env whose client is a spy: it counts calls and answers as `answer` says (ok: the fake desk's fixtures). */
function spyEnv() {
  const s = { calls: 0, answer: 'key_off' as Answer };
  const env: DeskEnv = {
    allowedHosts: ['sthyra-desk.vercel.app'],
    secret: () => Buffer.alloc(32, 7),
    client: ({ key }) => ({
      async get(path) {
        s.calls += 1;
        const a = s.answer;
        if (a === 'key_off') throw new DeskError('desk_key_off');
        if (a === 'down') throw new DeskError('desk_unreachable');
        if (typeof a === 'object') throw new DeskError('desk_busy', a.busy);
        return fakeDesk({ key }).get(path);
      },
    }),
  };
  return { env, s };
}

async function code(p: Promise<unknown>): Promise<{ code: string; retryInS?: number } | null> {
  try {
    await p;
    return null;
  } catch (e) {
    if (e instanceof DeskError) return { code: e.code, ...(e.retryInS !== undefined ? { retryInS: e.retryInS } : {}) };
    throw e;
  }
}

describe('the gate on refused desk connects', () => {
  let store: MemoryStore;
  let spy: ReturnType<typeof spyEnv>;
  const tryConnect = (sec: number, user = U1, text = C) => code(connectDesk(store, user, text, at(sec), spy.env));
  beforeEach(() => {
    store = createMemoryStore();
    spy = spyEnv();
  });

  it('after 5 refusals inside 10 minutes the sixth connect answers desk_busy without calling the desk', async () => {
    expect(CONNECT_REFUSALS).toBe(5);
    expect(CONNECT_WINDOW_MS).toBe(600_000);
    for (let i = 0; i < 5; i++) expect(await tryConnect(i * 60)).toEqual({ code: 'desk_key_off' });
    expect(spy.s.calls).toBe(5);
    // the first refusal (at 0 s) leaves the window at 600 s: from 300 s that is 300 s away
    expect(await tryConnect(300)).toEqual({ code: 'desk_busy', retryInS: 300 });
    expect(await tryConnect(599)).toEqual({ code: 'desk_busy', retryInS: 1 });
    expect(spy.s.calls).toBe(5);
    expect(await store.getDesk(U1)).toBeNull();
  });

  it('opens again once fewer than 5 refusals are inside the window', async () => {
    for (let i = 0; i < 5; i++) await tryConnect(i * 60);
    spy.s.answer = 'ok';
    expect(await tryConnect(600)).toBeNull();
    expect(spy.s.calls).toBe(6 + 2); // the root, then the digest's two calls
    expect((await store.getDesk(U1))?.status).toBe('ok');
  });

  it('bad_code and bad_address never reach the desk and do not count', async () => {
    for (let i = 0; i < 10; i++) {
      expect(await tryConnect(i, U1, 'not a code')).toEqual({ code: 'bad_code' });
      expect(await tryConnect(i, U1, C.replace('sthyra-desk.vercel.app', 'evil.example'))).toEqual({ code: 'bad_address' });
    }
    expect(spy.s.calls).toBe(0);
    for (let i = 0; i < 4; i++) await tryConnect(20 + i);
    expect(spy.s.calls).toBe(4);
    expect(await tryConnect(30)).toEqual({ code: 'desk_key_off' });
    expect(spy.s.calls).toBe(5);
  });

  it('a 429 during connect is honoured for the wait it asked for', async () => {
    spy.s.answer = { busy: 120 };
    expect(await tryConnect(0)).toEqual({ code: 'desk_busy', retryInS: 120 });
    expect(spy.s.calls).toBe(1);
    spy.s.answer = 'ok';
    expect(await tryConnect(60)).toEqual({ code: 'desk_busy', retryInS: 60 });
    expect(await tryConnect(119)).toEqual({ code: 'desk_busy', retryInS: 1 });
    expect(spy.s.calls).toBe(1);
    expect(await tryConnect(120)).toBeNull();
    expect(spy.s.calls).toBe(1 + 3);
  });

  it('a 429 that carries no wait is kept for 10 minutes', async () => {
    spy.s.answer = { busy: undefined };
    expect(await tryConnect(0)).toEqual({ code: 'desk_busy', retryInS: 600 });
    spy.s.answer = 'ok';
    expect(await tryConnect(599)).toEqual({ code: 'desk_busy', retryInS: 1 });
    expect(spy.s.calls).toBe(1);
    expect(await tryConnect(600)).toBeNull();
  });

  it('a successful connect clears the refusals', async () => {
    for (let i = 0; i < 4; i++) await tryConnect(i);
    spy.s.answer = 'ok';
    expect(await tryConnect(10)).toBeNull();
    expect(await store.getDeskGate(U1)).toEqual({ refused_at: [], busy_until: null });
    spy.s.answer = 'key_off';
    for (let i = 0; i < 5; i++) expect(await tryConnect(20 + i)).toEqual({ code: 'desk_key_off' });
    const before = spy.s.calls;
    expect((await tryConnect(30))?.code).toBe('desk_busy');
    expect(spy.s.calls).toBe(before);
  });

  it('a desk that does not answer does not count', async () => {
    spy.s.answer = 'down';
    for (let i = 0; i < 8; i++) expect(await tryConnect(i)).toEqual({ code: 'desk_unreachable' });
    expect(spy.s.calls).toBe(8);
  });

  it('another user is not affected', async () => {
    for (let i = 0; i < 5; i++) await tryConnect(i);
    spy.s.answer = { busy: 300 };
    expect((await tryConnect(10))?.code).toBe('desk_busy');
    const before = spy.s.calls;
    spy.s.answer = 'ok';
    expect(await tryConnect(11, U2)).toBeNull();
    expect(spy.s.calls).toBeGreaterThan(before);
    expect(await store.getDeskGate(U2)).toEqual({ refused_at: [], busy_until: null });
  });
});

describe('POST /api/desk/connect with the gate shut', () => {
  const req = (path: string, body: unknown, now: Date) =>
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { authorization: 'Bearer dev', 'content-type': 'application/json', 'x-ace-now': now.toISOString() },
      body: JSON.stringify(body),
    });
  const calls = async () => (await (await devDesk(req('/api/dev/desk', {}, at(0)))).json()).calls as number;

  beforeEach(async () => {
    expect((await reset(req('/api/dev/reset', { seed: 'empty' }, at(0)))).status).toBe(200);
  });

  it('answers 429 desk_busy with details.retry_in_s, and the fake desk serves no call', async () => {
    await devDesk(req('/api/dev/desk', { mode: 'key_off' }, at(0)));
    for (let i = 0; i < 5; i++) {
      const r = await connect(req('/api/desk/connect', { code: C }, at(i)));
      expect(r.status).toBe(409);
      expect((await r.json()).error.code).toBe('desk_key_off');
    }
    const served = await calls();
    expect(served).toBe(5);
    const r = await connect(req('/api/desk/connect', { code: C }, at(100)));
    expect(r.status).toBe(429);
    expect((await r.json()).error).toEqual({ code: 'desk_busy', message: 'The desk is busy. Try again in a few minutes.', details: { retry_in_s: 500 } });
    expect(await calls()).toBe(served);
    expect(await getStore().getDesk(DEMO_USER_ID)).toBeNull();
  });
});
