// Time rules of 4.1 and 4.6. Pure: fixed UTC+05:30, no locale data, no clock reads.

const IST_OFFSET_MS = 330 * 60_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `now` shifted so its UTC fields read as IST wall-clock fields. */
function ist(at: Date): Date {
  const ms = at.getTime() + IST_OFFSET_MS;
  return new Date(ms);
}

function parseDay(day: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`bad day: ${day}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function dayMs(day: string): number {
  const [y, mo, d] = parseDay(day);
  return Date.UTC(y, mo - 1, d);
}

/** IST calendar date of `now`, `YYYY-MM-DD`. */
export function istDay(now: Date): string {
  const t = ist(now);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Minutes since IST midnight. */
export function istMinutes(now: Date): number {
  const t = ist(now);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

export function addDays(day: string, n: number): string {
  const t = new Date(dayMs(day) + n * 86_400_000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayMs(b) - dayMs(a)) / 86_400_000);
}

export function weekdayShort(day: string): string {
  return WEEKDAYS[new Date(dayMs(day)).getUTCDay()] as string;
}

/** "7 Dec" */
export function dayMonth(day: string): string {
  const [, mo, d] = parseDay(day);
  return `${d} ${MONTHS[mo - 1]}`;
}

/** "Thu 3 Dec" */
export function weekdayDayMonth(day: string): string {
  return `${weekdayShort(day)} ${dayMonth(day)}`;
}

/** "Mon · 7 Dec" */
export function dateLabel(day: string): string {
  return `${weekdayShort(day)} · ${dayMonth(day)}`;
}

/** "Mon · 10:42" (24-hour IST). */
export function timeLabel(now: Date): string {
  const m = istMinutes(now);
  return `${weekdayShort(istDay(now))} · ${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** "Good morning, Aasish"; the name part is left out when the name is empty. */
export function greeting(now: Date, name: string): string {
  const m = istMinutes(now);
  const base = m >= 240 && m < 720 ? 'Good morning' : m >= 720 && m < 1020 ? 'Good afternoon' : 'Good evening';
  return name.trim() === '' ? base : `${base}, ${name}`;
}
