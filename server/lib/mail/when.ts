// The "when" of a mail in Indian time (4.20). Pure.

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ms = (t: number | Date): number => (typeof t === 'number' ? t : t.getTime());

/** "Today · HH:MM", "Yesterday", else "Fri 4 Dec". Empty for a time that is not a number. */
export function mailWhen(internalMs: number | Date, now: number | Date): string {
  const t = ms(internalMs);
  const n = ms(now);
  if (!Number.isFinite(t) || !Number.isFinite(n)) return '';
  const local = t + IST_MS;
  const age = Math.floor((n + IST_MS) / DAY_MS) - Math.floor(local / DAY_MS);
  const d = new Date(local);
  if (age === 0) {
    const p = (v: number) => String(v).padStart(2, '0');
    return `Today · ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  }
  if (age === 1) return 'Yesterday';
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
