import { execFile, spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as health } from '../../app/api/health/route';
import { POST as draftRoute } from '../../app/api/mail/draft/route';
import { POST as sendRoute } from '../../app/api/mail/send/route';
import { POST as threadRoute } from '../../app/api/mail/thread/route';
import { inbox, read } from '../../lib/mail/reader';
import { draft, resolve } from '../../lib/mail/reply';
import { signTicket } from '../../lib/mail/ticket';
import { DEMO_USER_ID } from '../../lib/store/seed';

// T63: the lent token never shows up in a log line, a response body or a thrown error, whatever Gmail answers
// (4.18, Decision 28). The stand-in and a hostile server on 127.0.0.1 only; nothing reaches Google.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);

let standin: ChildProcess;
let SB = '';
async function startStandin(): Promise<void> {
  standin = spawn(process.execPath, [`${ROOT}scripts/google-standin.mjs`], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
  SB = await new Promise<string>((ok, bad) => {
    let buf = '';
    standin.stdout!.on('data', (d) => {
      buf += String(d);
      const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(buf);
      if (m) ok(m[1] as string);
    });
    standin.on('exit', () => bad(new Error('the stand-in stopped')));
  });
}
const freshToken = async (): Promise<string> => (await run(process.execPath, [`${ROOT}scripts/google-standin-check.mjs`, '--token', SB])).stdout.trim();
const control = async (path: string, body?: unknown) =>
  (await fetch(`${SB}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

/* ---- everything that could carry the token out ---- */
const said: string[] = [];
const out = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return [v.name, v.message, v.stack ?? '', JSON.stringify(v), String((v as { cause?: unknown }).cause ?? ''), JSON.stringify(Object.entries(v))].join('\n');
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
function spyConsole(): void {
  for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
      said.push(a.map(out).join(' '));
    });
  }
  vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    said.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
  vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
    said.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
}

type Handler = (req: Request) => Promise<Response>;
const route = async (fn: Handler, body: unknown, token: string): Promise<string> => {
  const res = await fn(
    new Request('http://localhost/api/mail/x', { method: 'POST', headers: { authorization: 'Bearer dev', 'content-type': 'application/json', 'x-ace-mail': token }, body: JSON.stringify(body) }),
  );
  return `${res.status} ${JSON.stringify([...res.headers])} ${await res.text()}`;
};
const attempt = async (p: Promise<unknown>): Promise<string> => {
  try {
    return out(await p);
  } catch (e) {
    return out(e);
  }
};

const T1 = '19b0c1d2e3f40001';
const NOW = new Date('2026-12-08T04:30:00Z');

/** Every reader, resolver and route, once, with this token. Returns all that came back. */
async function everything(token: string): Promise<string[]> {
  const got: string[] = [];
  got.push(await attempt(inbox(token, '', NOW)));
  got.push(await attempt(inbox(token, 'site photos', NOW)));
  got.push(await attempt(read(token, T1, NOW)));
  got.push(await attempt(resolve(token, '19b0c1d2e3f40002')));
  got.push(await attempt(draft(token, T1, T1, 'x', true)));
  got.push(await route(threadRoute, { thread_id: T1 }, token));
  const d = await route(draftRoute, { thread_id: T1, basis: T1, body: 'Thanks.', all: false }, token);
  got.push(d);
  const draftId = /"draft_id":"([^"]+)"/.exec(d)?.[1] ?? 'r-1';
  const ticket = signTicket(DEMO_USER_ID, draftId);
  got.push(await route(sendRoute, { draft_id: draftId, ticket }, token));
  got.push(await route(sendRoute, { draft_id: draftId, ticket }, token));
  got.push(await route(sendRoute, { draft_id: draftId, ticket: `v1.1.${'A'.repeat(43)}` }, token));
  got.push(await (await health()).text());
  return got;
}

const env = { ...process.env };
beforeAll(startStandin);
afterAll(() => standin?.kill());
beforeEach(async () => {
  process.env.ACE_STORE = 'memory';
  process.env.ACE_DEV_TOKEN = 'dev';
  process.env.ACE_GMAIL_BASE = SB;
  said.length = 0;
  await control('/__reset', {});
});
afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...env };
});

describe('the token never leaves through a log, a body or an error', () => {
  for (const mode of ['ok', 'revoked', 'expired', 'apioff', 'busy', 'down', 'empty', 'partial']) {
    it(`stand-in mode ${mode}`, async () => {
      if (mode === 'partial') await control('/__mode', { mode });
      const token = await freshToken();
      expect(token.length).toBeGreaterThan(20);
      if (mode !== 'partial') await control('/__mode', { mode });
      spyConsole();
      const got = await everything(token);
      vi.restoreAllMocks();
      for (const g of [...got, ...said]) expect(g.includes(token), g.slice(0, 200)).toBe(false);
      expect(said.join('\n')).not.toContain('ya29.');
      const l = await control('/__log');
      expect(l).toMatchObject({ token_in_url: 0, direct_sends: 0, forbidden_calls: 0 });
    });
  }

  it(
    'stand-in mode slow (every call cut at 4 seconds)',
    async () => {
      const token = await freshToken();
      await control('/__mode', { mode: 'slow' });
      spyConsole();
      const got = [await attempt(inbox(token, '', NOW)), await route(threadRoute, { thread_id: T1 }, token)];
      vi.restoreAllMocks();
      expect(got[1]).toMatch(/^502 /);
      for (const g of [...got, ...said]) expect(g.includes(token)).toBe(false);
    },
    20_000,
  );

  it('a hostile Gmail that echoes the token in every answer, redirects to it, and sends huge bodies', async () => {
    const token = `ya29.hostile.${'k'.repeat(40)}`;
    let n = 0;
    const answers = [
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 403, message: `bad ${auth}`, errors: [{ reason: 'domainPolicy', message: auth }] } }));
      },
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(302, { location: `http://127.0.0.1:1/?t=${encodeURIComponent(auth)}` });
        res.end();
      },
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end(`internal error for ${auth}`);
      },
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ emailAddress: auth, id: auth, threads: [{ id: auth }], messages: [{ id: auth }] }));
      },
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ pad: `${auth} `.repeat(60_000) }));
      },
      (res: http.ServerResponse, auth: string) => {
        res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': auth });
        res.end(`{"error":"${auth}"`);
      },
    ];
    const server = http.createServer((req, res) => {
      req.resume();
      answers[n % answers.length]!(res, req.headers.authorization ?? '');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    process.env.ACE_GMAIL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      spyConsole();
      const got: string[] = [];
      for (n = 0; n < answers.length; n++) got.push(...(await everything(token)));
      vi.restoreAllMocks();
      expect(got.length).toBeGreaterThan(40);
      for (const g of [...got, ...said]) expect(g.includes(token), g.slice(0, 200)).toBe(false);
      expect(got.join('\n')).not.toContain('hostile');
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
  });

  it('an unexpected failure inside a route logs one line with no token', async () => {
    const token = `ya29.boom.${'b'.repeat(40)}`;
    vi.stubGlobal('fetch', () => {
      throw new TypeError(`fetch failed for ${token}`);
    });
    try {
      spyConsole();
      const got = [await route(threadRoute, { thread_id: T1 }, token), await route(draftRoute, { thread_id: T1, basis: T1, body: 'x', all: false }, token)];
      vi.restoreAllMocks();
      expect(got.every((g) => g.startsWith('502 '))).toBe(true);
      for (const g of [...got, ...said]) expect(g.includes(token)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the token goes out only in Authorization, to the Gmail base, never in an address or a body', async () => {
    const token = await freshToken();
    const seen: { url: string; init: RequestInit }[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      seen.push({ url: String(url), init });
      return real(url, init);
    });
    try {
      await everything(token);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(seen.length).toBeGreaterThan(10);
    for (const s of seen) {
      expect(s.url.startsWith(`${SB}/gmail/v1/users/me/`)).toBe(true);
      expect(s.url).not.toContain(token);
      expect(String(s.init.body ?? '')).not.toContain(token);
      const h = s.init.headers as Record<string, string>;
      expect(Object.entries(h).filter(([, v]) => v.includes(token))).toEqual([['authorization', `Bearer ${token}`]]);
      expect(s.init.redirect).toBe('manual');
    }
  });
});
