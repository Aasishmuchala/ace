// Reading his mail for the model (4.20): tools 12 and 13. Everything that leaves here is masked text or a count;
// no address reaches a result. Ids are passed on as Gmail gave them, never masked.
import { decodeHeader, displayName } from './address';
import { cleanBody } from './body';
import { allSettled, getMessage, getProfile, getThread, headerOf, listThreads, MAIL_ID, MailError, TOOL_MS, type CallOptions, type GmailMessage, type GmailPart, type GmailThread } from './gmail';
import { maskText } from './mask';
import { inboxQuery } from './query';
import { isHis, partiesOf, realMessages } from './reply';
import { mailWhen } from './when';

export interface InboxThread {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  when: string;
  unread: boolean;
  messages: number;
}
export interface InboxResult {
  threads: InboxThread[];
  more: boolean;
}
export interface ReadMessage {
  from: string;
  when: string;
  text: string;
  attachments: number;
}
export interface ReadResult {
  id: string;
  subject: string;
  others: number;
  messages: ReadMessage[];
}

const MAX_SUBJECT = 120;
const MAX_SNIPPET = 160;
const MAX_TEXT = 1500;
const MAX_TEXT_ALL = 4000;
/** Thread metadata is fetched five at a time. */
const AT_ONCE = 5;

const clip = (s: string, n: number): string => Array.from(s).slice(0, n).join('');
const len = (s: string): number => Array.from(s).length;

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Gmail's snippet is HTML-escaped text: its entities are decoded (no tag is touched). */
function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,6}));/g, (m, dec?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED[name.toLowerCase()] ?? m;
    const cp = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return m;
    return cp === 0xa0 ? ' ' : String.fromCodePoint(cp);
  });
}

/** `internalDate` when Gmail sent it, else the `Date` header, else null (4.19, 4.20). */
export function timeOf(m: GmailMessage): number | null {
  if (m.internalDate !== null) return m.internalDate;
  const d = headerOf(m, 'Date');
  const t = d === null ? NaN : Date.parse(d);
  return Number.isFinite(t) ? t : null;
}

const whenOf = (m: GmailMessage, now: Date | number): string => {
  const t = timeOf(m);
  return t === null ? '' : mailWhen(t, now);
};

/** The subject of a message: decoded, masked, at most 120, "(no subject)" when empty. */
export function subjectOf(m: GmailMessage): string {
  const s = clip(maskText(decodeHeader(headerOf(m, 'Subject') ?? '')).replace(/\s+/g, ' ').trim(), MAX_SUBJECT).trim();
  return s === '' ? '(no subject)' : s;
}

const fromOf = (m: GmailMessage): string => (isHis(m) ? 'You' : displayName(headerOf(m, 'From') ?? ''));

function summary(t: GmailThread, now: Date | number): InboxThread | null {
  const msgs = realMessages(t);
  const last = msgs[msgs.length - 1];
  if (!last) return null;
  const theirs = msgs.filter((m) => !isHis(m));
  const lastTheirs = theirs[theirs.length - 1];
  return {
    id: t.id,
    from: lastTheirs ? displayName(headerOf(lastTheirs, 'From') ?? '') : 'You',
    subject: subjectOf(last),
    snippet: clip(maskText(decodeEntities(last.snippet)).replace(/\s+/g, ' ').trim(), MAX_SNIPPET).trim(),
    when: whenOf(last, now),
    unread: msgs.some((m) => m.labelIds.includes('UNREAD')),
    messages: msgs.length,
  };
}

/**
 * Runs `fn` over `items`, at most `n` at a time. After the first failure no new call starts; the calls already
 * running are waited for, then that failure is thrown.
 */
async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i] as T);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await allSettled(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * `mail_inbox` (4.20): call 2, then call 3 for each thread (five at a time). At most 10 threads, newest first.
 * A thread that is gone between the two calls is left out.
 */
export async function inbox(token: string, query: string, now: Date | number, opts?: CallOptions): Promise<InboxResult> {
  const deadline = opts?.deadline ?? Date.now() + TOOL_MS;
  const list = await listThreads(token, inboxQuery(typeof query === 'string' ? query : ''), { deadline });
  const got = await pool(list.ids, AT_ONCE, async (id) => {
    try {
      return await getThread(token, id, { deadline });
    } catch (e) {
      if (e instanceof MailError && e.mailCode === 'not_found') return null;
      throw e;
    }
  });
  const rows = got.flatMap((t) => {
    if (!t) return [];
    const s = summary(t, now);
    const last = realMessages(t).at(-1);
    return s && last ? [{ s, at: timeOf(last) }] : [];
  });
  // newest first; a thread with no time keeps Gmail's order after the dated ones
  const order = rows.map((r, i) => ({ ...r, i }));
  order.sort((a, b) => {
    if (a.at !== null && b.at !== null && a.at !== b.at) return b.at - a.at;
    if ((a.at === null) !== (b.at === null)) return a.at === null ? 1 : -1;
    return a.i - b.i;
  });
  return { threads: order.slice(0, 10).map((r) => r.s), more: list.more };
}

function charsetOf(p: GmailPart): string {
  const ct = p.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
  return /charset\s*=\s*"?([A-Za-z0-9._:-]{1,40})"?/i.exec(ct)?.[1] ?? 'utf-8';
}

function partText(p: GmailPart): string {
  if (!p.data) return '';
  try {
    return new TextDecoder(charsetOf(p).toLowerCase()).decode(p.data);
  } catch {
    return new TextDecoder('utf-8').decode(p.data);
  }
}

/** The first `text/plain` and `text/html` parts that are not attachments, and the number of parts with a file name. */
function walk(root: GmailPart | null): { plain: string | null; html: string | null; attachments: number } {
  let plain: string | null = null;
  let html: string | null = null;
  let attachments = 0;
  const visit = (p: GmailPart) => {
    if (p.filename !== '') attachments++;
    else if (p.mimeType === 'text/plain' && plain === null && p.data) plain = partText(p);
    else if (p.mimeType === 'text/html' && html === null && p.data) html = partText(p);
    for (const c of p.parts) visit(c);
  };
  if (root) visit(root);
  return { plain, html, attachments };
}

/**
 * `mail_read` (4.20): calls 1 and 3 together, then call 4 for the last three messages that are not drafts,
 * together. Texts are cleaned, masked, at most 1500 each and 4000 in all (the oldest is cut first).
 */
export async function read(token: string, threadId: string, now: Date | number, opts?: CallOptions): Promise<ReadResult> {
  if (typeof threadId !== 'string' || !MAIL_ID.test(threadId)) throw new MailError('not_found');
  const deadline = opts?.deadline ?? Date.now() + TOOL_MS;
  const [profile, thread] = (await allSettled<unknown>([getProfile(token, { deadline }), getThread(token, threadId, { deadline })])) as [{ emailAddress: string }, GmailThread];
  const msgs = realMessages(thread);
  const last = msgs[msgs.length - 1];
  if (!last) throw new MailError('not_found');
  const lastThree = msgs.slice(-3);
  const full = await allSettled(lastThree.map((m) => getMessage(token, m.id, { deadline })));
  const messages = full.map((f, i) => {
    const meta = lastThree[i] as GmailMessage;
    const m: GmailMessage = {
      ...f,
      labelIds: f.labelIds.length ? f.labelIds : meta.labelIds,
      headers: f.headers.length ? f.headers : meta.headers,
      internalDate: f.internalDate ?? meta.internalDate,
    };
    const body = walk(f.payload);
    return { from: fromOf(m), when: whenOf(m, now), text: clip(maskText(cleanBody({ plain: body.plain, html: body.html })), MAX_TEXT), attachments: body.attachments };
  });
  let over = messages.reduce((n, m) => n + len(m.text), 0) - MAX_TEXT_ALL;
  for (const m of messages) {
    if (over <= 0) break;
    const keep = Math.max(0, len(m.text) - over);
    over -= len(m.text) - keep;
    m.text = clip(m.text, keep);
  }
  return {
    id: threadId,
    subject: subjectOf(last),
    others: partiesOf(last, profile.emailAddress).cc.length,
    messages,
  };
}
