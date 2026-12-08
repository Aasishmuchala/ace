// One mask for all outside text (4.23, Decision 32): links, addresses, tax ids, phone-like runs and one-time
// codes never reach a model. Pure; no import from desk/ or assistant/ (the three patterns are copied).

/** The most characters looked at; the rest is dropped before any pattern runs. */
export const MASK_INPUT_MAX = 8000;

// Copied from server/lib/desk/model.ts (4.23): do not import it.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const GSTIN = /(?<![A-Za-z0-9])\d{2}[A-Za-z]{5}\d{4}[A-Za-z][A-Za-z0-9][Zz][A-Za-z0-9](?![A-Za-z0-9])/g;
const PAN = /(?<![A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/g;

/** A link runs up to the next space, quote, bracket or angle bracket. */
const LINK = /(?:https?:\/\/|(?<![A-Za-z0-9.@-])www\.)[^\s"'<>[\](){}]+/gi;
/** A whole token of more than 100 non-space characters. */
const LONG = /(?<!\S)\S{101,}/g;
/** The widest run that may be a number: optional +, optional (, a digit, then digits with 0 to 2 separators between. */
const RUN = /\+?\(?\d(?:[ .()-]{0,2}\d)*/g;
const DATE_RUN = /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{4})$/;
const DECIMAL_RUN = /^\d+\.\d{1,2}$/;
const CODE_WORD = /\b(?:otp|one-time|one time|passcode|password|code|pin)\b/i;
/** 4 to 8 digits standing alone: not joined to a letter, another digit, a dash, slash, colon, dot or comma-digit. */
const CODE_RUN = /(?<![\w\-/:.,@#+])(?<!\d,)\d{4,8}(?![\w\-/:@])(?![.,]\d)/g;

const isLetter = (c: string | undefined): boolean => c !== undefined && /\p{L}/u.test(c);

function maskNumbers(s: string): string {
  return s.replace(RUN, (run, offset: number) => {
    const before = s[offset - 1];
    const after = s[offset + run.length];
    if (isLetter(before) || isLetter(after)) return run;
    if (before === '/' || after === '/') return run;
    if ((before === ',' && /\d/.test(s[offset - 2] ?? '')) || (after === ',' && /\d/.test(s[offset + run.length + 1] ?? ''))) return run;
    if ((before === ':' && /\d/.test(s[offset - 2] ?? '')) || (after === ':' && /\d/.test(s[offset + run.length + 1] ?? ''))) return run;
    if (DATE_RUN.test(run) || DECIMAL_RUN.test(run)) return run;
    const digits = run.replace(/\D/g, '').length;
    const joined = run.startsWith('+') || /[ .()-]/.test(run);
    return digits >= 10 || (digits >= 8 && joined) ? '[number]' : run;
  });
}

/** Masks outside text for a model. Order as 4.23: cut, link, long, email, tax id, number, code. */
export function maskText(s: string): string {
  let t = s.slice(0, MASK_INPUT_MAX);
  t = t.replace(LINK, '[link]').replace(LONG, '[long]').replace(EMAIL, '[email]').replace(GSTIN, '[tax id]').replace(PAN, '[tax id]');
  t = maskNumbers(t);
  return t
    .split('\n')
    .map((line) => (CODE_WORD.test(line) ? line.replace(CODE_RUN, '[code]') : line))
    .join('\n');
}
