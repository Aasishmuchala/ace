// One mask for all outside text (4.23, Decision 32): links, addresses, tax ids, phone-like runs and one-time
// codes never reach a model. Pure; no import from desk/ or assistant/ (the three patterns are copied).

/** The most characters looked at; the rest is dropped before any pattern runs. */
export const MASK_INPUT_MAX = 8000;

// Copied from server/lib/desk/model.ts (4.23): do not import it.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const GSTIN = /(?<![A-Za-z0-9])\d{2}[A-Za-z]{5}\d{4}[A-Za-z][A-Za-z0-9][Zz][A-Za-z0-9](?![A-Za-z0-9])/g;
const PAN = /(?<![A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/g;

/**
 * Before any rule, so that every rule below reads one kind of space and one kind of hyphen: a number written as
 * `+91 98123 45678` with no-break spaces (WhatsApp's own way for a contact he has not saved) is the same number.
 * - a white space that is not U+0020 or a line break (tab, the no-break spaces, the other space separators) is a space;
 * - a hyphen or dash that is not `-` (U+2010 to U+2015, the minus sign, the small and full-width hyphens) is `-`
 *   where it could be part of a number run: between two digits, with at most one space, dot or bracket beside it.
 *   A dash between words stays as it is written;
 * - a run of marks that draw nothing (soft hyphen, zero-width marks, direction marks, word joiner, byte-order mark)
 *   is dropped where it stands after a digit or a closing bracket, or before a digit, a `+` or an opening bracket.
 *   Elsewhere it stays: between letters and in an emoji it changes what is drawn.
 */
const WIDE_SPACE = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const DASH = String.raw`[\u2010-\u2015\u2212\ufe58\ufe63\uff0d]`;
const WIDE_DASH = new RegExp(String.raw`(?<=[\d)])${DASH}(?=[ .()]?\d)|(?<=\d[ .()])${DASH}(?=[\d(])`, 'g');
const UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]+/g;

/** A link runs up to the next space, quote, bracket or angle bracket. */
const LINK = /(?:https?:\/\/|(?<![A-Za-z0-9.@-])www\.)[^\s"'<>[\](){}]+/gi;
/** A whole token of more than 100 non-space characters. */
const LONG = /(?<!\S)\S{101,}/g;
/** The widest run that may be a number: optional +, optional (, a digit, then digits with 0 to 2 separators between. */
const RUN = /\+?\(?\d(?:[ .()-]{0,2}\d)*/g;
const CODE_WORD = /\b(?:otp|one-time|one time|passcode|password|code|pin)\b/i;
/** 4 to 8 digits, or 3 digits, one hyphen or space, 3 digits, with no letter, digit or underscore either side. */
const CODE_RUN = /(?<![\p{L}\p{N}_])(?:\d{4,8}|\d{3}[- ]\d{3})(?![\p{L}\p{N}_])/gu;

/**
 * The shapes of rule 6a, found first and left as they are: dates (with a time, ISO, D-M-YYYY, D/M/YY), times,
 * amounts with commas, decimals of one or two places. The first alternative that fits at a place wins. Each stands
 * clear of other digits (an amount also of commas, a decimal also of a dot before and a dot-digit after).
 */
const SHAPES = new RegExp(
  [
    String.raw`(?<!\d)\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(?::\d{2})?(?!\d)`,
    String.raw`(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)`,
    String.raw`(?<!\d)\d{1,2}([-./])\d{1,2}\1\d{4}(?!\d)`,
    String.raw`(?<!\d)\d{1,2}\/\d{1,2}\/\d{2}(?!\d)`,
    String.raw`(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)`,
    String.raw`(?<![\d,])\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?(?![\d,])`,
    String.raw`(?<![\d.])\d+\.\d{1,2}(?!\d|\.\d)`,
  ].join('|'),
  'g',
);

function shapeRanges(s: string): [number, number][] {
  return Array.from(s.matchAll(SHAPES), (m) => [m.index, m.index + m[0].length] as [number, number]);
}

const isLetter = (c: string | undefined): boolean => c !== undefined && /\p{L}/u.test(c);
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';

/** The first step of `maskText` after the cut: one space, one hyphen, no unseen mark beside a digit. */
function fold(s: string): string {
  const t = s.replace(WIDE_SPACE, ' ');
  return t
    .replace(UNSEEN, (run, off: number) => {
      const before = t[off - 1];
      const after = t[off + run.length];
      return isDigit(before) || before === ')' || isDigit(after) || after === '+' || after === '(' ? '' : run;
    })
    .replace(WIDE_DASH, '-');
}

/** Rule 6b on the stretch s[from, to); "touches" is judged against the whole text. */
function maskStretch(s: string, from: number, to: number): string {
  return s.slice(from, to).replace(RUN, (run, off: number) => {
    const i = from + off;
    const j = i + run.length;
    const digits = run.replace(/\D/g, '').length;
    if (digits >= 10) return '[number]';
    if (digits < 8 || !(run.startsWith('+') || /[ .()-]/.test(run))) return run;
    const before = s[i - 1];
    const after = s[j];
    if (isLetter(before) || isLetter(after) || before === '/' || after === '/') return run;
    if ((before === ',' && isDigit(s[i - 2])) || (after === ',' && isDigit(s[j + 1]))) return run;
    if ((before === ':' && isDigit(s[i - 2])) || (after === ':' && isDigit(s[j + 1]))) return run;
    return '[number]';
  });
}

function maskNumbers(s: string): string {
  let out = '';
  let pos = 0;
  for (const [a, b] of shapeRanges(s)) {
    out += maskStretch(s, pos, a) + s.slice(a, b);
    pos = b;
  }
  return out + maskStretch(s, pos, s.length);
}

function maskCodes(line: string): string {
  if (!CODE_WORD.test(line)) return line;
  const shapes = shapeRanges(line);
  return line.replace(CODE_RUN, (m, off: number) => (shapes.some(([a, b]) => off < b && off + m.length > a) ? m : '[code]'));
}

/** Masks outside text for a model. Order as 4.23: cut, one space and one hyphen, link, long, email, tax id, number, code. */
export function maskText(s: string): string {
  let t = fold(s.slice(0, MASK_INPUT_MAX));
  t = t.replace(LINK, '[link]').replace(LONG, '[long]').replace(EMAIL, '[email]').replace(GSTIN, '[tax id]').replace(PAN, '[tax id]');
  return maskNumbers(t).split('\n').map(maskCodes).join('\n');
}
