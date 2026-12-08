// The Gmail client (4.19): the six calls the server may make, one function each, and nothing else that reaches
// the network. The lent token goes out only as `Authorization: Bearer` to the Gmail base; it is never logged,
// kept, returned or put in a message or an address. No call is ever repeated here: a failure is final.
import { MAIL_MESSAGES, type ErrorCode } from '../contract';
import { ApiError, storeMode } from '../http';

export const GMAIL_BASE = 'https://gmail.googleapis.com';
const LOCAL_BASE = /^http:\/\/127\.0\.0\.1:\d{2,5}$/;

/** The stand-in base from `ACE_GMAIL_BASE`, honoured only with the memory store and only on 127.0.0.1 (4.18). */
export function gmailBase(): string {
  const env = process.env.ACE_GMAIL_BASE ?? '';
  return storeMode() === 'memory' && LOCAL_BASE.test(env) ? env : GMAIL_BASE;
}

/** 4 seconds per call; a tool (or a route) gives up after 8 seconds in all; at most 2 MB per answer. */
export const CALL_MS = 4_000;
export const TOOL_MS = 8_000;
export const MAX_ANSWER_BYTES = 2 * 1024 * 1024;

/** The token shape of 4.18. Anything else is never sent anywhere. */
export const MAIL_TOKEN = /^[\x21-\x7E]{20,2048}$/;
/** A Gmail thread or message id (4.20). Checked before it goes into a path. */
export const MAIL_ID = /^[0-9a-f]{8,32}$/;
const DRAFT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** What a mail call can end in: the codes of 4.18 that apply, plus the tool-only `mail_too_big`. */
export type MailCode =
  | 'mail_not_connected'
  | 'mail_auth'
  | 'mail_scope'
  | 'mail_api_off'
  | 'mail_blocked'
  | 'mail_busy'
  | 'mail_unreachable'
  | 'mail_gone'
  | 'mail_moved'
  | 'mail_no_recipient'
  | 'mail_cannot_reply'
  | 'mail_send_off'
  | 'not_found'
  | 'mail_too_big';

const httpCode = (c: MailCode): ErrorCode => (c === 'mail_too_big' ? 'mail_unreachable' : c);

/**
 * A mail failure with its fixed sentence (4.18). `mailCode` is what a tool reports; `code` is the HTTP error of
 * a route (`mail_too_big` has no HTTP code of its own and answers as `mail_unreachable`).
 */
export class MailError extends ApiError {
  readonly mailCode: MailCode;
  constructor(mailCode: MailCode) {
    super(httpCode(mailCode), MAIL_MESSAGES[httpCode(mailCode) as keyof typeof MAIL_MESSAGES]);
    this.name = 'MailError';
    this.mailCode = mailCode;
  }
}

/** Optional limits of one call: no call starts after `deadline` (epoch ms), and a running one is cut at it. */
export interface CallOptions {
  deadline?: number;
}

type Kind = 'read' | 'draft' | 'send';

const RATE = ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'];

function reasons(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => (e && typeof e === 'object' && typeof (e as { reason?: unknown }).reason === 'string' ? [(e as { reason: string }).reason] : []));
}

/**
 * The outcome table of 4.19 for one answer that is not a success. `body` is the parsed JSON, or undefined when
 * the answer was not JSON (then the status alone decides). The 403 rows are tried in the order written.
 */
export function gmailOutcome(status: number, body: unknown, kind: Kind): MailCode {
  if (status === 401) return 'mail_auth';
  if (status === 403) {
    const err = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
    const e = err && typeof err === 'object' ? (err as { errors?: unknown; details?: unknown; status?: unknown }) : {};
    const listed = reasons(e.errors);
    if (listed.includes('accessNotConfigured') || reasons(e.details).includes('SERVICE_DISABLED') || e.status === 'SERVICE_DISABLED') return 'mail_api_off';
    if (listed.includes('domainPolicy')) return 'mail_blocked';
    if (listed.some((r) => RATE.includes(r))) return 'mail_busy';
    return 'mail_scope';
  }
  if (status === 429) return 'mail_busy';
  if (status === 404) return kind === 'send' ? 'mail_gone' : 'not_found';
  return 'mail_unreachable';
}

/** Reads at most MAX_ANSWER_BYTES of an answer; null when it is longer (the rest is not read). */
async function readCapped(res: Response): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_ANSWER_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function parseJson(buf: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf));
  } catch {
    return undefined;
  }
}

/** One call: no retry, no redirect followed, cut at 4 seconds (or the deadline), at most 2 MB read. */
async function call(token: string, kind: Kind, method: 'GET' | 'POST', path: string, payload: unknown, opts?: CallOptions): Promise<unknown> {
  if (typeof token !== 'string' || !MAIL_TOKEN.test(token)) throw new MailError('mail_not_connected');
  const left = opts?.deadline === undefined ? CALL_MS : Math.min(CALL_MS, opts.deadline - Date.now());
  if (!(left > 0)) throw new MailError('mail_unreachable');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), left);
  try {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
    if (payload !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${gmailBase()}/gmail/v1/users/me/${path}`, {
        method,
        headers,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        redirect: 'manual',
        cache: 'no-store',
        signal: ctl.signal,
      });
    } catch {
      throw new MailError('mail_unreachable');
    }
    const ok = res.status >= 200 && res.status < 300;
    if (ok && kind === 'send') {
      // the draft went out; its answer is not needed
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    let buf: Buffer | null;
    try {
      buf = await readCapped(res);
    } catch {
      throw new MailError('mail_unreachable');
    }
    if (!ok) throw new MailError(gmailOutcome(res.status, buf === null ? undefined : parseJson(buf), kind));
    if (buf === null) throw new MailError(kind === 'read' ? 'mail_too_big' : 'mail_unreachable');
    const body = parseJson(buf);
    if (body === undefined || body === null || typeof body !== 'object') throw new MailError('mail_unreachable');
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/* ---- What the answers are read into ---- */

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPart {
  mimeType: string;
  filename: string;
  headers: GmailHeader[];
  /** The part's bytes (base64url decoded); null when Gmail sent none (an attachment kept apart). */
  data: Buffer | null;
  parts: GmailPart[];
}

export interface GmailMessage {
  id: string;
  labelIds: string[];
  /** Gmail's snippet; an empty string when none was sent (4.20). */
  snippet: string;
  /** `internalDate` in ms; null when it was not sent. */
  internalDate: number | null;
  headers: GmailHeader[];
  /** The body parts (`format=full` only). */
  payload: GmailPart | null;
}

export interface GmailThread {
  id: string;
  messages: GmailMessage[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function readHeaders(v: unknown): GmailHeader[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((h) => (h && typeof h === 'object' && typeof h.name === 'string' && typeof h.value === 'string' ? [{ name: h.name, value: h.value }] : []));
}

function readPart(v: unknown, depth: number): GmailPart | null {
  if (!v || typeof v !== 'object' || depth > 30) return null;
  const p = v as { mimeType?: unknown; filename?: unknown; headers?: unknown; body?: { data?: unknown }; parts?: unknown };
  const data = p.body && typeof p.body === 'object' && typeof p.body.data === 'string' ? Buffer.from(p.body.data, 'base64url') : null;
  const parts = Array.isArray(p.parts) ? p.parts.flatMap((c) => readPart(c, depth + 1) ?? []) : [];
  return { mimeType: str(p.mimeType).toLowerCase(), filename: str(p.filename), headers: readHeaders(p.headers), data, parts };
}

function readMessage(v: unknown): GmailMessage {
  if (!v || typeof v !== 'object') throw new MailError('mail_unreachable');
  const m = v as { id?: unknown; labelIds?: unknown; snippet?: unknown; internalDate?: unknown; payload?: { headers?: unknown } };
  if (typeof m.id !== 'string' || !MAIL_ID.test(m.id)) throw new MailError('mail_unreachable');
  const labels = Array.isArray(m.labelIds) ? m.labelIds.filter((l): l is string => typeof l === 'string') : [];
  const date = typeof m.internalDate === 'string' && /^\d{1,16}$/.test(m.internalDate) ? Number(m.internalDate) : typeof m.internalDate === 'number' && Number.isFinite(m.internalDate) ? m.internalDate : null;
  return {
    id: m.id,
    labelIds: labels,
    snippet: str(m.snippet),
    internalDate: date,
    headers: readHeaders(m.payload && typeof m.payload === 'object' ? m.payload.headers : undefined),
    payload: readPart(m.payload, 0),
  };
}

/** The first header of that name (case ignored), or null. */
export function headerOf(m: { headers: GmailHeader[] }, name: string): string | null {
  const n = name.toLowerCase();
  return m.headers.find((h) => h.name.toLowerCase() === n)?.value ?? null;
}

/**
 * Like `Promise.all`, but waits for every call to end before it answers, so no request outlives the tool or the
 * route that made it. The first failure in the order given is thrown.
 */
export async function allSettled<T>(calls: Promise<T>[]): Promise<T[]> {
  const done = await Promise.allSettled(calls);
  const failed = done.find((d) => d.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return done.map((d) => (d as PromiseFulfilledResult<T>).value);
}

function checkId(id: string): string {
  if (typeof id !== 'string' || !MAIL_ID.test(id)) throw new MailError('not_found');
  return id;
}

/* ---- The six calls of 4.19 ---- */

/** Call 1: his own address. */
export async function getProfile(token: string, opts?: CallOptions): Promise<{ emailAddress: string }> {
  const body = (await call(token, 'read', 'GET', 'profile', undefined, opts)) as { emailAddress?: unknown };
  if (typeof body.emailAddress !== 'string') throw new MailError('mail_unreachable');
  return { emailAddress: body.emailAddress };
}

/** Call 2: up to 10 thread ids for `q`; `more` when Gmail has a next page. No `threads` field is an empty list. */
export async function listThreads(token: string, q: string, opts?: CallOptions): Promise<{ ids: string[]; more: boolean }> {
  const query = new URLSearchParams({ q, maxResults: '10' });
  const body = (await call(token, 'read', 'GET', `threads?${query}`, undefined, opts)) as { threads?: unknown; nextPageToken?: unknown };
  const list = Array.isArray(body.threads) ? body.threads : [];
  const ids = list.flatMap((t) => (t && typeof t === 'object' && typeof t.id === 'string' && MAIL_ID.test(t.id) ? [t.id as string] : []));
  return { ids: ids.slice(0, 10), more: typeof body.nextPageToken === 'string' && body.nextPageToken !== '' };
}

export const METADATA_HEADERS = ['From', 'To', 'Cc', 'Reply-To', 'Subject', 'Date', 'Message-ID', 'In-Reply-To', 'References'];

/** Call 3: a thread with each message's labels and the nine headers (no body). */
export async function getThread(token: string, threadId: string, opts?: CallOptions): Promise<GmailThread> {
  const query = new URLSearchParams({ format: 'metadata' });
  for (const h of METADATA_HEADERS) query.append('metadataHeaders', h);
  const body = (await call(token, 'read', 'GET', `threads/${checkId(threadId)}?${query}`, undefined, opts)) as { id?: unknown; messages?: unknown };
  const messages = Array.isArray(body.messages) ? body.messages.map(readMessage) : [];
  return { id: threadId, messages };
}

/** Call 4: one message with its body. */
export async function getMessage(token: string, messageId: string, opts?: CallOptions): Promise<GmailMessage> {
  return readMessage(await call(token, 'read', 'GET', `messages/${checkId(messageId)}?format=full`, undefined, opts));
}

/** Call 5: a draft in the thread from a whole mail in base64url. Returns the draft id. */
export async function createDraft(token: string, threadId: string, raw: string, opts?: CallOptions): Promise<string> {
  const body = (await call(token, 'draft', 'POST', 'drafts', { message: { threadId: checkId(threadId), raw } }, opts)) as { id?: unknown };
  if (typeof body.id !== 'string' || !DRAFT_ID.test(body.id)) throw new MailError('mail_unreachable');
  return body.id;
}

/** Call 6: sends that draft as it is, once. A draft that is gone (sent already) is `mail_gone`. */
export async function sendDraft(token: string, draftId: string, opts?: CallOptions): Promise<void> {
  if (typeof draftId !== 'string' || !DRAFT_ID.test(draftId)) throw new MailError('mail_gone');
  await call(token, 'send', 'POST', 'drafts/send', { id: draftId }, opts);
}
