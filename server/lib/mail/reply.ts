// Who a reply goes to (4.21), worked out by the server from the thread at the moment it is needed, and the draft
// made from it. Recipients come from the thread only, never from the phone or a model. No id is masked.
import { isSafeAddress, parseMailboxes, displayName, decodeHeader, type Mailbox } from './address';
import { buildReply, replySubject } from './mime';
import { allSettled, createDraft, getProfile, getThread, headerOf, MailError, TOOL_MS, type CallOptions, type GmailMessage, type GmailThread } from './gmail';

/** At most 50 others on a reply-to-all; each shown party at most 320 characters (4.21). */
export const MAX_OTHERS = 50;
const MAX_SHOWN = 320;
const MAX_ID = 900;

export const isDraft = (m: GmailMessage): boolean => m.labelIds.includes('DRAFT');
/** His own mail: Gmail's `SENT` label. */
export const isHis = (m: GmailMessage): boolean => m.labelIds.includes('SENT');

/** The thread's messages that are not drafts, in Gmail's order (oldest first). */
export const realMessages = (t: GmailThread): GmailMessage[] => t.messages.filter((m) => !isDraft(m));

// A message id `<left@right>` of printable ASCII with no space, angle bracket or second `@`.
const ID_CHAR = '[\\x21-\\x3b\\x3d\\x3f\\x41-\\x7e]';
const MSG_ID = new RegExp(`<${ID_CHAR}+@${ID_CHAR}+>`, 'g');

function idsIn(v: string | null): string[] {
  if (v === null) return [];
  return (v.match(MSG_ID) ?? []).filter((id) => id.length <= MAX_ID);
}

/** Usable mailboxes of a header: the strict address pattern only, each address once (case ignored). */
function usable(header: string | null, drop: Set<string> = new Set()): Mailbox[] {
  if (header === null) return [];
  const out: Mailbox[] = [];
  for (const mb of parseMailboxes(header)) {
    const key = mb.address.toLowerCase();
    if (!isSafeAddress(mb.address) || drop.has(key)) continue;
    drop.add(key);
    out.push(mb);
  }
  return out;
}

/** M's To and the reply-to-all Cc (4.21). `own` is his address from the profile, case ignored. */
export function partiesOf(m: GmailMessage, own: string): { to: Mailbox[]; cc: Mailbox[] } {
  let to: Mailbox[];
  if (isHis(m)) to = usable(headerOf(m, 'To'));
  else {
    to = usable(headerOf(m, 'Reply-To'));
    if (to.length === 0) to = usable(headerOf(m, 'From'));
  }
  const drop = new Set([own.toLowerCase(), ...to.map((t) => t.address.toLowerCase())]);
  const cc = usable(headerOf(m, 'To'), drop);
  cc.push(...usable(headerOf(m, 'Cc'), drop));
  return { to, cc: cc.slice(0, MAX_OTHERS) };
}

/** "Name <address>" for his eyes, or the bare address when the name is empty, odd or too long. */
export function shownParty(mb: Mailbox): string {
  const name = mb.name.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (name === '' || /[<>@]/.test(name)) return mb.address;
  const full = `${name} <${mb.address}>`;
  return full.length <= MAX_SHOWN ? full : mb.address;
}

/** The To line of the sheet: the parties joined by ", ", at most 320 characters. */
function shownTo(to: Mailbox[]): string {
  const named = to.map(shownParty).join(', ');
  if (named.length <= MAX_SHOWN) return named;
  const bare = to.map((t) => t.address);
  if (bare.join(', ').length <= MAX_SHOWN) return bare.join(', ');
  // as many whole addresses as fit, then how many more (an address is at most 254, so the first always fits)
  let line = '';
  for (let i = 0; i < bare.length; i++) {
    const next = line === '' ? (bare[i] as string) : `${line}, ${bare[i]}`;
    const rest = bare.length - i - 1;
    if (`${next}${rest > 0 ? ` and ${rest} more` : ''}`.length > MAX_SHOWN) return `${line} and ${bare.length - i} more`;
    line = next;
  }
  return line;
}

const quoted = (s: string): string => `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

export interface Resolved {
  /** M's Gmail message id. */
  basis: string;
  /** Bare addresses of To. */
  to: string[];
  /** Bare addresses of a reply-to-all Cc (at most 50). */
  cc: string[];
  /** The masked display name of the first To (1 to 40 characters; "No name" when there is none). */
  toName: string;
  /** The reply subject, decoded, with "Re: " (not masked: it goes into the mail and to his eyes). */
  subject: string;
  inReplyTo: string;
  references: string[];
  /** For his eyes in the sheet only. */
  toShown: string;
  othersShown: string[];
}

/**
 * The reply plan of 4.21 for a thread, from its metadata and his address. Throws `not_found` (no message),
 * `mail_cannot_reply` (M has no Message-ID) and `mail_no_recipient` (no usable To).
 */
export function replyPlan(thread: GmailThread, own: string): Resolved {
  const msgs = realMessages(thread);
  const m = msgs[msgs.length - 1];
  if (!m) throw new MailError('not_found');
  const messageId = idsIn(headerOf(m, 'Message-ID'))[0];
  if (messageId === undefined) throw new MailError('mail_cannot_reply');
  const { to, cc } = partiesOf(m, own);
  if (to.length === 0) throw new MailError('mail_no_recipient');
  let refs = idsIn(headerOf(m, 'References'));
  if (refs.length === 0) {
    const irt = idsIn(headerOf(m, 'In-Reply-To'));
    if (irt.length === 1) refs = irt;
  }
  const first = to[0] as Mailbox;
  return {
    basis: m.id,
    to: to.map((t) => t.address),
    cc: cc.map((c) => c.address),
    toName: displayName(`${quoted(first.name)} <${first.address}>`),
    subject: replySubject(decodeHeader(headerOf(m, 'Subject') ?? '').replace(/\s+/g, ' ')),
    inReplyTo: messageId,
    references: [...refs, messageId].slice(-10),
    toShown: shownTo(to),
    othersShown: cc.map(shownParty),
  };
}

/** Calls 1 and 3: the reply plan of the thread as it is now. */
export async function resolve(token: string, threadId: string, opts?: CallOptions): Promise<Resolved> {
  const deadline = opts?.deadline ?? Date.now() + TOOL_MS;
  const [profile, thread] = await allSettled<unknown>([getProfile(token, { deadline }), getThread(token, threadId, { deadline })]);
  return replyPlan(thread as GmailThread, (profile as { emailAddress: string }).emailAddress);
}

/**
 * Calls 1, 3 and 5: works the recipients out again from the thread (none come from the caller), refuses with
 * `mail_moved` when the thread's last message is no longer `basis`, then makes the draft. Returns its id.
 */
export async function draft(token: string, threadId: string, basis: string, body: string, all: boolean, opts?: CallOptions): Promise<string> {
  const deadline = opts?.deadline ?? Date.now() + TOOL_MS;
  const r = await resolve(token, threadId, { deadline });
  if (r.basis !== basis) throw new MailError('mail_moved');
  let raw: string;
  try {
    raw = buildReply({ to: r.to, cc: all ? r.cc : [], subject: r.subject, inReplyTo: r.inReplyTo, references: r.references, body }).raw;
  } catch {
    throw new MailError('mail_no_recipient');
  }
  return createDraft(token, threadId, raw, { deadline });
}
