import { generateKeyPairSync, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APNS_HOSTS,
  apnsConfigFromEnv,
  buildRequest,
  connectHttp2,
  createTokenCache,
  providerToken,
  sendAlert,
  type ApnsConfig,
  type Connect,
  type H2Session,
} from '../../lib/push';
import type { Device } from '../../lib/store/types';

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const CFG: ApnsConfig = { keyP8: privateKey, keyId: 'KEY1234567', teamId: 'TEAM123456', bundleId: 'com.sthyra.ace' };
const NOW = new Date('2026-12-07T01:00:00Z');
const T1 = 'a1'.repeat(32);
const T2 = 'b2'.repeat(32);
const T3 = 'c3'.repeat(32);

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** A fake HTTP/2 transport: records each request, answers by device token. */
function fakeTransport(answers: Record<string, { status: number; reason?: string; throws?: 'request' | 'stream' }> = {}) {
  const sessions: { authority: string; closed: boolean }[] = [];
  const requests: { authority: string; headers: Record<string, unknown>; body: string }[] = [];
  const connect: Connect = (authority) => {
    const s = { authority, closed: false };
    sessions.push(s);
    const session: H2Session = {
      request(headers) {
        const token = String(headers[':path']).split('/').pop() as string;
        const a = answers[token] ?? { status: 200 };
        if (a.throws === 'request') throw new Error('socket gone');
        const stream = new EventEmitter() as EventEmitter & { setEncoding: () => void; end: (b: string) => void };
        stream.setEncoding = () => undefined;
        stream.end = (body: string) => {
          requests.push({ authority, headers: headers as Record<string, unknown>, body });
          setImmediate(() => {
            if (a.throws === 'stream') {
              stream.emit('error', new Error('reset'));
              return;
            }
            stream.emit('response', { ':status': a.status });
            if (a.reason) stream.emit('data', JSON.stringify({ reason: a.reason }));
            stream.emit('end');
          });
        };
        return stream;
      },
      close() {
        s.closed = true;
      },
    };
    return session;
  };
  return { connect, sessions, requests };
}

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(' '));
    });
  }
});
afterEach(() => {
  // no log line ever carries a full device token, the key text or a provider token
  const jwt = providerToken(CFG, NOW, createTokenCache());
  for (const l of logs) {
    for (const t of [T1, T2, T3]) expect(l.includes(t)).toBe(false);
    expect(l.includes('PRIVATE KEY')).toBe(false);
    expect(l.includes(jwt.split('.')[0] as string)).toBe(false);
  }
  vi.restoreAllMocks();
});

describe('provider token', () => {
  it('header and claims decode, and the signature verifies with the test key', () => {
    const jwt = providerToken(CFG, NOW, createTokenCache());
    const [h, c, s] = jwt.split('.') as [string, string, string];
    expect(decode(h)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decode(c)).toEqual({ iss: 'TEAM123456', iat: Math.floor(NOW.getTime() / 1000) });
    const sig = Buffer.from(s, 'base64url');
    expect(sig.length).toBe(64);
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
  });

  it('is reused inside 50 minutes and rebuilt after', () => {
    const cache = createTokenCache();
    const a = providerToken(CFG, NOW, cache);
    expect(providerToken(CFG, new Date(NOW.getTime() + 49 * 60_000 + 59_000), cache)).toBe(a);
    const b = providerToken(CFG, new Date(NOW.getTime() + 50 * 60_000), cache);
    expect(b).not.toBe(a);
    expect(decode(b.split('.')[1] as string).iat).toBe(Math.floor(NOW.getTime() / 1000) + 3000);
    expect(providerToken(CFG, new Date(NOW.getTime() + 51 * 60_000), cache)).toBe(b);
  });

  it('accepts a key whose line breaks were pasted as \\n', () => {
    const cfg = { ...CFG, keyP8: privateKey.replace(/\n/g, '\\n') };
    const [h, c, s] = providerToken(cfg, NOW, createTokenCache()).split('.') as [string, string, string];
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  });

  it('a bad key fails without the key text in the message', () => {
    const bad = { ...CFG, keyP8: '-----BEGIN PRIVATE KEY-----\nnot-a-key-secretish\n-----END PRIVATE KEY-----' };
    let msg = '';
    try {
      providerToken(bad, NOW, createTokenCache());
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toBe('apns: the key could not be read');
  });
});

describe('settings', () => {
  it('any missing Apple setting means no config', () => {
    const full = { APNS_KEY_P8: 'k', APNS_KEY_ID: 'i', APNS_TEAM_ID: 't', APNS_BUNDLE_ID: 'b' };
    expect(apnsConfigFromEnv(full)).toEqual({ keyP8: 'k', keyId: 'i', teamId: 't', bundleId: 'b' });
    for (const k of Object.keys(full)) expect(apnsConfigFromEnv({ ...full, [k]: '' })).toBeNull();
    expect(apnsConfigFromEnv({})).toBeNull();
  });
});

describe('request', () => {
  it('path, the four headers and the JSON body are exactly as the plan says', () => {
    const r = buildRequest(CFG, 'JWT.X.Y', T1, 'Three need you today.');
    expect(r.headers).toEqual({
      ':method': 'POST',
      ':path': `/3/device/${T1}`,
      authorization: 'bearer JWT.X.Y',
      'apns-topic': 'com.sthyra.ace',
      'apns-push-type': 'alert',
      'apns-priority': '10',
    });
    expect(JSON.parse(r.body)).toEqual({ aps: { alert: { title: 'ACE', body: 'Three need you today.' }, sound: 'default' }, screen: 'brief' });
  });

  it("the device row's env picks the production or the sandbox host", async () => {
    const t = fakeTransport();
    const devices: Device[] = [
      { apns_token: T1, env: 'production', updated_at: NOW.toISOString() },
      { apns_token: T2, env: 'development', updated_at: NOW.toISOString() },
    ];
    const r = await sendAlert(CFG, devices, 'hi', NOW, { connect: t.connect, cache: createTokenCache() });
    expect(r).toEqual({ sent: 2, failed: 0, gone: [] });
    expect(APNS_HOSTS).toEqual({ production: 'https://api.push.apple.com', development: 'https://api.sandbox.push.apple.com' });
    const byToken = Object.fromEntries(t.requests.map((q) => [String(q.headers[':path']).slice(10), q.authority]));
    expect(byToken[T1]).toBe('https://api.push.apple.com');
    expect(byToken[T2]).toBe('https://api.sandbox.push.apple.com');
    expect(t.requests[0]?.headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  });
});

const dev = (apns_token: string): Device => ({ apns_token, env: 'production', updated_at: NOW.toISOString() });

describe('answers', () => {
  it('410, BadDeviceToken and Unregistered mark the device gone', async () => {
    const t = fakeTransport({ [T1]: { status: 410, reason: 'Unregistered' }, [T2]: { status: 400, reason: 'BadDeviceToken' }, [T3]: { status: 410 } });
    const r = await sendAlert(CFG, [dev(T1), dev(T2), dev(T3)], 'hi', NOW, { connect: t.connect, cache: createTokenCache() });
    expect(r.sent).toBe(0);
    expect(r.gone.sort()).toEqual([T1, T2, T3].sort());
  });

  it('other failures keep the device, and each logs one line with status and reason only', async () => {
    const t = fakeTransport({ [T1]: { status: 403, reason: 'ExpiredProviderToken' }, [T2]: { status: 429, reason: 'TooManyRequests' }, [T3]: { status: 500 } });
    const r = await sendAlert(CFG, [dev(T1), dev(T2), dev(T3)], 'hi', NOW, { connect: t.connect, cache: createTokenCache() });
    expect(r).toEqual({ sent: 0, failed: 3, gone: [] });
    expect(logs).toEqual([
      'apns: send failed, status 403, reason ExpiredProviderToken',
      'apns: send failed, status 429, reason TooManyRequests',
      'apns: send failed, status 500, reason none',
    ]);
  });

  it('the session is closed after sending', async () => {
    const t = fakeTransport();
    await sendAlert(CFG, [dev(T1), dev(T2)], 'hi', NOW, { connect: t.connect, cache: createTokenCache() });
    expect(t.sessions).toHaveLength(1);
    expect(t.sessions.every((s) => s.closed)).toBe(true);
  });

  it('the session is closed when a send throws, and the next device is still tried', async () => {
    const t = fakeTransport({ [T1]: { status: 0, throws: 'request' }, [T2]: { status: 0, throws: 'stream' } });
    const r = await sendAlert(CFG, [dev(T1), dev(T2), dev(T3)], 'hi', NOW, { connect: t.connect, cache: createTokenCache() });
    expect(r).toEqual({ sent: 1, failed: 2, gone: [] });
    expect(t.sessions.every((s) => s.closed)).toBe(true);
    expect(logs).toEqual(['apns: send failed, status 0, reason NoResponse', 'apns: send failed, status 0, reason NoResponse']);
  });

  it('no devices opens no session', async () => {
    const t = fakeTransport();
    expect(await sendAlert(CFG, [], 'hi', NOW, { connect: t.connect })).toEqual({ sent: 0, failed: 0, gone: [] });
    expect(t.sessions).toHaveLength(0);
  });
});

describe('node:http2 transport', () => {
  it('sends the request over a real HTTP/2 session to a local server (never Apple)', async () => {
    const seen: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
    const server = http2.createServer();
    server.on('stream', (stream, headers) => {
      let body = '';
      stream.setEncoding('utf8');
      stream.on('data', (c: string) => (body += c));
      stream.on('end', () => {
        seen.push({ headers, body });
        const gone = String(headers[':path']).endsWith(T2);
        stream.respond({ ':status': gone ? 410 : 200 });
        stream.end(gone ? JSON.stringify({ reason: 'Unregistered' }) : '');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    let session: H2Session | null = null;
    const connect: Connect = () => (session = connectHttp2(`http://127.0.0.1:${port}`));
    try {
      const r = await sendAlert(CFG, [dev(T1), dev(T2)], 'Real wire', NOW, { connect, cache: createTokenCache() });
      expect(r).toEqual({ sent: 1, failed: 1, gone: [T2] });
      expect(seen).toHaveLength(2);
      expect(seen[0]?.headers[':method']).toBe('POST');
      expect(seen[0]?.headers[':path']).toBe(`/3/device/${T1}`);
      expect(seen[0]?.headers['apns-topic']).toBe('com.sthyra.ace');
      expect(seen[0]?.headers['apns-push-type']).toBe('alert');
      expect(seen[0]?.headers['apns-priority']).toBe('10');
      expect(JSON.parse(seen[0]?.body as string).aps.alert.body).toBe('Real wire');
      expect((session as unknown as http2.ClientHttp2Session).closed).toBe(true);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
