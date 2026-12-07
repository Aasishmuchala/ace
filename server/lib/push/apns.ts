import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import http2, { type OutgoingHttpHeaders } from 'node:http2';
import type { Device } from '../store/types';

/*
 * Token-based APNs (T27). One ES256 provider token, reused for up to 50 minutes; one HTTP/2 session
 * per Apple host per send, always closed before the send returns. The function that opens the session
 * is an argument, so tests never open a socket.
 *
 * Secrets: the key text, the provider token and device tokens never go into a log line, an error
 * message or a result. The one log line is per failed send and carries the status and Apple's reason.
 */

export interface ApnsConfig {
  keyP8: string;
  keyId: string;
  teamId: string;
  bundleId: string;
}

/** The Apple settings of 4.10, or null when any of them is missing (then nothing is sent). */
export function apnsConfigFromEnv(env: Record<string, string | undefined> = process.env): ApnsConfig | null {
  const keyP8 = env.APNS_KEY_P8 ?? '';
  const keyId = env.APNS_KEY_ID ?? '';
  const teamId = env.APNS_TEAM_ID ?? '';
  const bundleId = env.APNS_BUNDLE_ID ?? '';
  if (!keyP8.trim() || !keyId.trim() || !teamId.trim() || !bundleId.trim()) return null;
  return { keyP8, keyId: keyId.trim(), teamId: teamId.trim(), bundleId: bundleId.trim() };
}

export const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  development: 'https://api.sandbox.push.apple.com',
} as const;

const TOKEN_TTL_MS = 50 * 60_000;
const SEND_TIMEOUT_MS = 10_000;

/* ---- provider token ---- */

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export interface TokenCache {
  entry: { keyId: string; teamId: string; iatMs: number; token: string } | null;
}
export const createTokenCache = (): TokenCache => ({ entry: null });
const defaultCache: TokenCache = createTokenCache();

function readKey(keyP8: string): KeyObject {
  // a key pasted into a setting may carry literal "\n" instead of line breaks
  const pem = keyP8.includes('-----BEGIN') ? keyP8.replace(/\\n/g, '\n') : keyP8;
  try {
    return createPrivateKey({ key: pem, format: 'pem' });
  } catch {
    throw new Error('apns: the key could not be read');
  }
}

/** The ES256 provider token: header `alg`, `kid`; claims `iss`, `iat`. Reused while younger than 50 minutes. */
export function providerToken(cfg: ApnsConfig, now: Date, cache: TokenCache = defaultCache): string {
  const nowMs = now.getTime();
  const e = cache.entry;
  if (e && e.keyId === cfg.keyId && e.teamId === cfg.teamId && nowMs >= e.iatMs && nowMs - e.iatMs < TOKEN_TTL_MS) return e.token;
  const iat = Math.floor(nowMs / 1000);
  const input = `${b64url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }))}.${b64url(JSON.stringify({ iss: cfg.teamId, iat }))}`;
  const sig = sign('sha256', Buffer.from(input), { key: readKey(cfg.keyP8), dsaEncoding: 'ieee-p1363' });
  const token = `${input}.${b64url(sig)}`;
  cache.entry = { keyId: cfg.keyId, teamId: cfg.teamId, iatMs: iat * 1000, token };
  return token;
}

/* ---- transport ---- */

/** The part of a `ClientHttp2Stream` the sender uses. */
export interface H2Stream {
  on(event: string, listener: (...args: any[]) => void): unknown;
  setEncoding(encoding: 'utf8'): unknown;
  end(data: string): unknown;
  close?(code?: number): unknown;
}
/** The part of a `ClientHttp2Session` the sender uses. */
export interface H2Session {
  request(headers: OutgoingHttpHeaders): H2Stream;
  close(): unknown;
}
export type Connect = (authority: string) => H2Session;

/** The real transport: `node:http2`. A session error also ends every open stream, so it is answered there. */
export const connectHttp2: Connect = (authority) => {
  const session = http2.connect(authority);
  session.on('error', () => undefined);
  return session as unknown as H2Session;
};

/* ---- request ---- */

export interface ApnsRequest {
  headers: OutgoingHttpHeaders;
  body: string;
}

/** The request of the plan: path `/3/device/{token}`, four headers, the alert body with `screen: "brief"`. */
export function buildRequest(cfg: ApnsConfig, jwt: string, deviceToken: string, text: string): ApnsRequest {
  return {
    headers: {
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': cfg.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
    },
    body: JSON.stringify({ aps: { alert: { title: 'ACE', body: text }, sound: 'default' }, screen: 'brief' }),
  };
}

function send(session: H2Session, req: ApnsRequest): Promise<{ status: number; reason: string | null }> {
  return new Promise((resolve, reject) => {
    let status = 0;
    let raw = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const stream = session.request(req.headers);
    const timer = setTimeout(() => {
      finish(() => reject(new Error('apns: timeout')));
      try {
        stream.close?.();
      } catch {
        /* already closed */
      }
    }, SEND_TIMEOUT_MS);
    stream.on('response', (h: Record<string, unknown>) => {
      status = Number(h[':status'] ?? 0);
    });
    stream.setEncoding('utf8');
    stream.on('data', (c: string) => {
      if (raw.length < 4096) raw += c;
    });
    stream.on('end', () => finish(() => resolve({ status, reason: parseReason(raw) })));
    stream.on('error', () => finish(() => reject(new Error('apns: stream error'))));
    stream.on('close', () => finish(() => (status > 0 ? resolve({ status, reason: parseReason(raw) }) : reject(new Error('apns: stream closed')))));
    stream.end(req.body);
  });
}

/** Apple's `reason`, only when it is a plain word (so nothing else can reach a log line). */
function parseReason(raw: string): string | null {
  if (!raw) return null;
  try {
    const r = (JSON.parse(raw) as { reason?: unknown }).reason;
    return typeof r === 'string' && /^[A-Za-z]{1,64}$/.test(r) ? r : null;
  } catch {
    return null;
  }
}

const GONE_REASONS = new Set(['BadDeviceToken', 'Unregistered']);
const TOKEN_SHAPE = /^[0-9a-f]{16,400}$/i;

export interface SendOptions {
  connect?: Connect;
  cache?: TokenCache;
}
export interface SendResult {
  sent: number;
  failed: number;
  /** Device tokens Apple called gone (410, `BadDeviceToken`, `Unregistered`): the caller deletes their rows. */
  gone: string[];
}

/**
 * Sends one alert to each device: one session per Apple host, closed before this returns,
 * also when a send throws. A failure of one device never stops the others.
 */
export async function sendAlert(cfg: ApnsConfig, devices: readonly Device[], text: string, now: Date, opts: SendOptions = {}): Promise<SendResult> {
  const out: SendResult = { sent: 0, failed: 0, gone: [] };
  if (devices.length === 0) return out;
  const jwt = providerToken(cfg, now, opts.cache);
  const connect = opts.connect ?? connectHttp2;
  for (const env of ['production', 'development'] as const) {
    const group = devices.filter((d) => d.env === env);
    if (group.length === 0) continue;
    const session = connect(APNS_HOSTS[env]);
    try {
      for (const d of group) {
        if (!TOKEN_SHAPE.test(d.apns_token)) {
          out.gone.push(d.apns_token);
          continue;
        }
        let status = 0;
        let reason: string | null = null;
        try {
          ({ status, reason } = await send(session, buildRequest(cfg, jwt, d.apns_token, text)));
        } catch {
          reason = 'NoResponse';
        }
        if (status === 200) {
          out.sent += 1;
          continue;
        }
        out.failed += 1;
        console.warn(`apns: send failed, status ${status}, reason ${reason ?? 'none'}`);
        if (status === 410 || (reason !== null && GONE_REASONS.has(reason))) out.gone.push(d.apns_token);
      }
    } finally {
      try {
        session.close();
      } catch {
        /* closing a broken session */
      }
    }
  }
  return out;
}
