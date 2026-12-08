// The mail that a reply sends (4.21): exact bytes, built here, nothing added. Pure.
import { isSafeAddress } from './address';

const NO_BREAK = /[\r\n\0]/;

function noBreak(label: string, v: string): void {
  if (NO_BREAK.test(v)) throw new Error(`header injection refused in ${label}`);
}

/** "Re: " in front unless the subject already starts with "Re:" (any case). */
export function replySubject(s: string): string {
  const t = s.trim();
  if (/^re:/i.test(t)) return t;
  return t === '' ? 'Re:' : `Re: ${t}`;
}

/** Plain ASCII stays; otherwise B-encoded words of at most 75 characters, split between characters, joined by a space. */
export function encodeSubject(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const words: string[] = [];
  let cur: number[] = [];
  const MAX_BYTES = 45; // 60 base64 characters + 12 of "=?UTF-8?B?" and "?=" = 72
  const push = () => {
    if (cur.length) words.push(`=?UTF-8?B?${Buffer.from(cur).toString('base64')}?=`);
    cur = [];
  };
  for (const ch of s) {
    const b = Array.from(Buffer.from(ch, 'utf8'));
    if (cur.length + b.length > MAX_BYTES) push();
    cur.push(...b);
  }
  push();
  return words.join(' ');
}

export interface ReplyInput {
  to: string[];
  cc: string[];
  subject: string;
  inReplyTo: string;
  references: string[];
  body: string;
}

/** CRLF line ends, the header order of 4.21, the body in base64 lines of 76; `raw` is the mail in base64url. */
export function buildReply(input: ReplyInput): { mime: string; raw: string } {
  const { to, cc, subject, inReplyTo, body } = input;
  const references = input.references.slice(-10);
  for (const a of [...to, ...cc]) {
    noBreak('address', a);
    if (!isSafeAddress(a)) throw new Error('unsafe address refused');
  }
  noBreak('subject', subject);
  noBreak('in-reply-to', inReplyTo);
  for (const r of references) noBreak('references', r);
  if (to.length === 0) throw new Error('no recipient');

  const headers = [`To: ${to.join(', ')}`];
  if (cc.length) headers.push(`Cc: ${cc.join(', ')}`);
  headers.push(`Subject: ${encodeSubject(subject)}`);
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references.length) headers.push(`References: ${references.join(' ')}`);
  headers.push(
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  );
  const b64 = Buffer.from(body.replace(/\r\n|\r|\n/g, '\r\n'), 'utf8').toString('base64');
  const lines = b64.match(/.{1,76}/g) ?? [];
  const mime = `${headers.join('\r\n')}\r\n\r\n${lines.map((l) => `${l}\r\n`).join('')}`;
  return { mime, raw: Buffer.from(mime, 'utf8').toString('base64url') };
}
