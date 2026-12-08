// Mail addresses and header words (4.20, RFC 2047). Pure. No address ever reaches a model: displayName gives
// the masked name part only.
import { maskText } from './mask';

export interface Mailbox {
  name: string;
  address: string;
}

const CONTROL = /[\x00-\x1f\x7f]/;
const ENCODED_WORD = /=\?([^?\s]{1,60})\?([BbQq])\?([^?\s]*)\?=/g;
const STRICT_ADDRESS = /^[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+$/;

/** The strict pattern a reply address must match: no control character, no space, no angle bracket or comma. */
export function isSafeAddress(a: string): boolean {
  return a.length <= 254 && STRICT_ADDRESS.test(a);
}

function decodeBytes(charset: string, bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(charset.split('*')[0]!.toLowerCase()).decode(bytes);
  } catch {
    return null;
  }
}

function wordBytes(enc: string, text: string): Uint8Array {
  if (enc.toUpperCase() === 'B') return Buffer.from(text, 'base64');
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '_') out.push(0x20);
    else if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
      out.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(...Buffer.from(c, 'utf8'));
  }
  return Uint8Array.from(out);
}

/** Decodes RFC 2047 encoded words (B and Q). Adjacent words join with no space; control characters become spaces. */
export function decodeHeader(s: string): string {
  let out = '';
  let last = 0;
  let pend: { charset: string; bytes: number[]; raw: string } | null = null;
  const flush = () => {
    if (pend) out += decodeBytes(pend.charset, Uint8Array.from(pend.bytes)) ?? pend.raw;
    pend = null;
  };
  ENCODED_WORD.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ENCODED_WORD.exec(s))) {
    const gap = s.slice(last, m.index);
    const charset = m[1]!;
    const bytes = Array.from(wordBytes(m[2]!, m[3]!));
    const adjacent = pend !== null && gap.trim() === '';
    if (pend && adjacent && pend.charset.toLowerCase() === charset.toLowerCase()) {
      pend.bytes.push(...bytes);
      pend.raw += gap + m[0];
    } else {
      flush();
      if (!adjacent) out += gap;
      pend = { charset, bytes, raw: m[0] };
    }
    last = m.index + m[0].length;
  }
  flush();
  out += s.slice(last);
  return out.replace(/[\x00-\x1f\x7f]/g, ' ');
}

/** The mailboxes of an address header: quoted names with commas, encoded words, bare addresses. */
export function parseMailboxes(header: string): Mailbox[] {
  const text = header.replace(/\r?\n[ \t]+/g, ' ');
  const out: Mailbox[] = [];
  let nameBuf = '';
  let addrBuf = '';
  let hasAngle = false;
  let inQuote = false;
  let inAngle = false;
  const finish = () => {
    let name = '';
    let address: string;
    if (hasAngle) {
      address = addrBuf.trim();
      name = decodeHeader(nameBuf).replace(/\s+/g, ' ').trim();
    } else {
      address = nameBuf.replace(/\([^()]*\)/g, '').trim();
      if (/\s/.test(address)) address = '';
    }
    if (address.includes('@') && !CONTROL.test(address)) out.push({ name, address });
    nameBuf = '';
    addrBuf = '';
    hasAngle = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuote) {
      if (c === '\\' && i + 1 < text.length) {
        (inAngle ? (addrBuf += text[++i]) : (nameBuf += text[++i]));
      } else if (c === '"') inQuote = false;
      else if (inAngle) addrBuf += c;
      else nameBuf += c;
    } else if (c === '"') inQuote = true;
    else if (inAngle) {
      if (c === '>') inAngle = false;
      else addrBuf += c;
    } else if (c === '<') {
      inAngle = true;
      hasAngle = true;
      addrBuf = '';
    } else if (c === ',') finish();
    else nameBuf += c;
  }
  finish();
  return out;
}

const MAX_NAME = 40;

/** The name of the first mailbox, masked, at most 40 characters; "No name" when empty or only an address. */
export function displayName(header: string): string {
  const first = parseMailboxes(header)[0];
  if (!first) return 'No name';
  const masked = maskText(first.name).replace(/\s+/g, ' ').trim();
  if (masked.replace(/\[email\]/g, '').replace(/[\s"'<>(),;:.-]/g, '') === '') return 'No name';
  return Array.from(masked).slice(0, MAX_NAME).join('').trim();
}
