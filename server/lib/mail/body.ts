// The readable text of a mail body (4.23): the plain part, else the html part turned into text; then the
// quoted history, the signature and the long runs of blank lines are cut. Pure.

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,6}));/g, (m, dec?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED[name.toLowerCase()] ?? m;
    const cp = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return m;
    return cp === 0xa0 ? ' ' : String.fromCodePoint(cp);
  });
}

/** Removes `<tag ...> ... </tag>` with the content; an unclosed one runs to the end. One pass, no backtracking. */
function stripBlocks(html: string, tag: string): string {
  const open = new RegExp(`<${tag}(?=[\\s>/])`, 'gi');
  const lower = html.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    open.lastIndex = from;
    const m = open.exec(html);
    if (!m) break;
    out += html.slice(from, m.index);
    const close = lower.indexOf(`</${tag}`, m.index);
    if (close === -1) return out;
    const gt = html.indexOf('>', close);
    if (gt === -1) return out;
    from = gt + 1;
  }
  return out + html.slice(from);
}

export function htmlToText(html: string): string {
  let h = html;
  for (const tag of ['style', 'script', 'head']) h = stripBlocks(h, tag);
  h = h
    .replace(/<br\b[^<>]*>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6])\s*>/gi, '\n\n')
    .replace(/<[^<>]*>/g, '');
  return decodeEntities(h);
}

const ON_WROTE = /^On\s.+wrote:\s*$/;
const ORIGINAL = /^-{2,}\s*Original Message\s*-{2,}\s*$/i;

export function cleanBody(parts: { plain?: string | null; html?: string | null }): string {
  const plain = parts.plain ?? '';
  const raw = plain.trim() !== '' ? plain : parts.html ? htmlToText(parts.html) : '';
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1];
    if (ON_WROTE.test(line)) break;
    if (/^On\s/.test(line) && next !== undefined && /wrote:\s*$/.test(next) && line.length < 200) break; // a wrapped attribution
    if (ORIGINAL.test(line)) break;
    if (/^From:/.test(line) && next !== undefined && /^Sent:/.test(next)) break;
    if (line === '-- ') break;
    if (line.startsWith('>')) continue;
    kept.push(line.trimEnd());
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
