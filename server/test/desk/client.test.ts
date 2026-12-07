import { describe, expect, it } from 'vitest';
import { DeskError, liveDesk, retryAfterSeconds } from '../../lib/desk';

const K = 'desk_0123456789abcdefghijABCDEFGHIJ-_01234567';
const ADDRESS = 'https://sthyra-desk.vercel.app/api/v1';
const HOSTS = ['sthyra-desk.vercel.app'];

interface Seen {
  url: string;
  init: RequestInit;
}

/** A spy in place of fetch: records every call and answers with `answer`. Never touches the network. */
function spy(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Seen[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return answer(String(input), init ?? {});
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const jsonAnswer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

async function codeOf(p: Promise<unknown>): Promise<{ code: string; retryInS?: number; message: string }> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DeskError);
    const d = e as DeskError;
    expect(d.message).not.toContain('abcdefghij');
    expect(d.message).not.toContain('vercel.app');
    return { code: d.code, retryInS: d.retryInS, message: d.message };
  }
  return { code: 'none', message: '' };
}

describe('liveDesk with a spy fetch', () => {
  it('sends exactly one GET to the address plus the path, with only the bearer header, and no redirect', async () => {
    const s = spy(() => jsonAnswer({ ok: 1 }));
    const out = await liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl }).get('/overview');
    expect(out).toEqual({ ok: 1 });
    expect(s.calls).toHaveLength(1);
    const c = s.calls[0] as Seen;
    expect(c.url).toBe('https://sthyra-desk.vercel.app/api/v1/overview');
    expect(c.init.method).toBe('GET');
    expect(c.init.headers).toEqual({ Authorization: `Bearer ${K}` });
    expect(c.init.redirect).toBe('manual');
    expect(c.init.body).toBeUndefined();
    expect(c.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('the root is the address itself; a project goes by its code', async () => {
    const s = spy(() => jsonAnswer({ version: 1 }));
    const d = liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl });
    await d.get('');
    await d.get('/projects/STH-26-015');
    expect(s.calls.map((c) => c.url)).toEqual([ADDRESS, `${ADDRESS}/projects/STH-26-015`]);
  });

  it('a bad stored address makes no call', async () => {
    for (const address of [
      'https://evil.example/api/v1',
      'http://sthyra-desk.vercel.app/api/v1',
      `${ADDRESS}/`,
      'https://sthyra-desk.vercel.app.evil.example/api/v1',
      'https://sthyra-desk.vercel.app:8443/api/v1',
      '',
    ]) {
      const s = spy(() => jsonAnswer({}));
      expect((await codeOf(liveDesk({ address, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl }).get('/overview'))).code).toBe('bad_address');
      expect(s.calls).toHaveLength(0);
    }
  });

  it('an address that is fine but no longer on the allowed list makes no call', async () => {
    const s = spy(() => jsonAnswer({}));
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: ['other.example'], fetchImpl: s.fetchImpl }).get('')))
      .code).toBe('bad_address');
    expect(s.calls).toHaveLength(0);
  });

  it('a path outside the list makes no call', async () => {
    const s = spy(() => jsonAnswer({}));
    const d = liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl });
    for (const path of ['/people', '/tasks', '/files/f1/link', '/activity', 'overview', '/overview/', '/projects?x=1', '/projects/',
      '/projects/../clients', '/projects/STH 26', '/projects/-STH', `/projects/${'A'.repeat(25)}`, '//evil.example', '@evil.example']) {
      expect((await codeOf(d.get(path))).code).toBe('bad_request');
    }
    expect(s.calls).toHaveLength(0);
  });

  it('a malformed stored key makes no call', async () => {
    const s = spy(() => jsonAnswer({}));
    expect((await codeOf(liveDesk({ address: ADDRESS, key: 'desk_short', allowedHosts: HOSTS, fetchImpl: s.fetchImpl }).get(''))).code)
      .toBe('desk_key_off');
    expect(s.calls).toHaveLength(0);
  });

  it('401 is desk_key_off', async () => {
    const s = spy(() => jsonAnswer({ error: 'This key is not valid.' }, 401, { 'www-authenticate': 'Bearer' }));
    const r = await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl }).get(''));
    expect(r.code).toBe('desk_key_off');
    expect(r.message).toBe('That key is switched off. Make a new one in the desk.');
  });

  it('429 is desk_busy with Retry-After, 300 without it, clamped to 30..900', async () => {
    const busy = async (h: Record<string, string>) =>
      codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: spy(() => jsonAnswer({}, 429, h)).fetchImpl }).get('/overview'));
    expect(await busy({ 'retry-after': '120' })).toMatchObject({ code: 'desk_busy', retryInS: 120 });
    expect(await busy({})).toMatchObject({ code: 'desk_busy', retryInS: 300 });
    expect(await busy({ 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' })).toMatchObject({ code: 'desk_busy', retryInS: 300 });
    expect(await busy({ 'retry-after': '5' })).toMatchObject({ code: 'desk_busy', retryInS: 30 });
    expect(await busy({ 'retry-after': '86400' })).toMatchObject({ code: 'desk_busy', retryInS: 900 });
    expect(retryAfterSeconds(null)).toBe(300);
    expect(retryAfterSeconds(' 45 ')).toBe(45);
  });

  it('a redirect is not followed', async () => {
    const s = spy(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }));
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: s.fetchImpl }).get('/overview'))).code)
      .toBe('desk_unreachable');
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]?.init.redirect).toBe('manual');
    expect(s.calls.some((c) => c.url.includes('evil'))).toBe(false);
  });

  it('404 is not_found; 500, 204 and other answers are desk_unreachable', async () => {
    const one = async (r: () => Response) =>
      (await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: spy(r).fetchImpl }).get('/projects/X-1'))).code;
    expect(await one(() => jsonAnswer({ error: 'Not found.' }, 404))).toBe('not_found');
    expect(await one(() => jsonAnswer({ error: 'x' }, 500))).toBe('desk_unreachable');
    expect(await one(() => new Response(null, { status: 204 }))).toBe('desk_unreachable');
    expect(await one(() => jsonAnswer({}, 405))).toBe('desk_unreachable');
    expect(await one(() => new Response('<html>not json</html>', { status: 200 }))).toBe('desk_unreachable');
  });

  it('a network failure or a timeout is desk_unreachable', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: down }).get(''))).code).toBe('desk_unreachable');
    const slow = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
    const t0 = Date.now();
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: slow, timeoutMs: 30 }).get(''))).code)
      .toBe('desk_unreachable');
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('a body over 4 MB is refused, by its declared length or as it streams', async () => {
    const declared = () => new Response('{}', { status: 200, headers: { 'content-length': String(5 * 1024 * 1024) } });
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: spy(declared).fetchImpl }).get(''))).code)
      .toBe('desk_unreachable');
    const big = () => {
      const chunk = new Uint8Array(1024 * 1024).fill(32);
      let sent = 0;
      return new Response(new ReadableStream({ pull(c) { if (sent++ < 6) c.enqueue(chunk); else c.close(); } }), { status: 200 });
    };
    expect((await codeOf(liveDesk({ address: ADDRESS, key: K, allowedHosts: HOSTS, fetchImpl: spy(big).fetchImpl }).get(''))).code)
      .toBe('desk_unreachable');
  });
});
