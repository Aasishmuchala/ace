// Shared text (4.24): a WhatsApp chat or long text he shared from another app. It reaches a model only inside one
// `<shared>` block, masked (4.23) and with no angle bracket of its own, so it cannot close the block or the state.
// Pure. The shared text itself is never stored: the stored user message carries only the note.
import type { SharedText } from '../contract';
import { MASK_INPUT_MAX, maskText } from './mask';

/** The most characters of the shared text that reach a model: its end, from a line start (4.24). */
export const SHARED_TAIL = 6000;

/** Line breaks (CRLF, CR) as `\n`. */
const lf = (s: string): string => s.replace(/\r\n?/g, '\n');

/** Every `<` and `>` as `‹` and `›`: nothing in the block can open or close a tag. */
export const unbracket = (s: string): string => s.replace(/</g, '‹').replace(/>/g, '›');

/**
 * The title as the note and the stub show it: line breaks and control characters as one space, trimmed, then masked.
 * Folded before the mask, so a number broken over a line is still one run; a title is one line in the note.
 */
export function sharedTitle(title: string): string {
  return maskText(title.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim());
}

/** Lines of the shared text that hold something other than white space (the `{n}` of the note). */
export function sharedLines(text: string): number {
  return lf(text)
    .split('\n')
    .filter((l) => l.trim() !== '').length;
}

/**
 * One line, masked. `maskText` keeps the first 8000 characters, but here the end matters: a longer line first loses
 * its start, up to a white space with no digit, `+` or bracket on either side, so no number is cut in two.
 */
function maskLine(line: string): string {
  if (line.length <= MASK_INPUT_MAX) return maskText(line);
  const from = line.length - MASK_INPUT_MAX;
  const gap = /(?<![\d+()])\s+(?![\d+()])/g;
  gap.lastIndex = from;
  const m = gap.exec(line);
  return maskText(m ? line.slice(m.index + m[0].length) : line.slice(from));
}

/**
 * The text as it reaches a model: masked line by line (every rule of 4.23 stays inside one line, so this is the
 * same as masking it whole, without `maskText`'s cut to the first 8000 characters), then its last `SHARED_TAIL`
 * characters from the first line start inside them. Masked before the cut, so the cut never splits a number into
 * a run the mask would miss. One last line longer than the tail is cut where the tail starts.
 */
export function sharedTail(text: string): string {
  const masked = lf(text)
    .replace(/\n+$/, '')
    .split('\n')
    .map(maskLine)
    .join('\n');
  if (masked.length <= SHARED_TAIL) return masked;
  const from = masked.length - SHARED_TAIL;
  const nl = masked.indexOf('\n', from - 1);
  return nl === -1 ? masked.slice(from) : masked.slice(nl + 1);
}

/**
 * The model's block and the stored note of one shared text (4.24):
 * - `block`: `<shared from="{from}" title="{title}">`, the text, `</shared>`, one per line; title and text masked
 *   and with every `<` and `>` as `‹` and `›`;
 * - `note`: `[Shared: {masked title}, {n} lines]`, the second line of the stored user message.
 */
export function sharedBlock(shared: SharedText): { block: string; note: string } {
  const title = sharedTitle(shared.title);
  const n = sharedLines(shared.text);
  return {
    block: `<shared from="${shared.from}" title="${unbracket(title)}">\n${unbracket(sharedTail(shared.text))}\n</shared>`,
    note: `[Shared: ${title}, ${n} lines]`,
  };
}

/** His text as a model reads it: his words, a blank line, the block. */
export const sharedInput = (text: string, block: string): string => `${text}\n\n${block}`;

/** His message as it is stored: his words, then the note on a line of its own. The shared text is not stored. */
export const sharedStored = (text: string, note: string): string => `${text}\n${note}`;

/** The 400 for shared text with a blank title or a blank text. */
export const SHARED_BLANK_TEXT = 'That shared text is empty.';

/** True when a shared text holds nothing to read: a blank title or a blank text. */
export const sharedBlank = (shared: SharedText): boolean => shared.title.trim() === '' || shared.text.trim() === '';
