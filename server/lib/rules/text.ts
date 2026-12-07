// String rules of 4.6. Pure.
import { daysBetween, dayMonth, istDay, weekdayDayMonth, weekdayShort } from './time';

const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/** 1..10 as "One".."Ten", otherwise digits. */
export function numberWord(n: number): string {
  return Number.isInteger(n) && n >= 1 && n <= 10 ? (WORDS[n - 1] as string) : String(n);
}

/** "30 min", "3 h", "1 h 30 min". */
export function durationLabel(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** "40 m", "2 h", "1 h 40 m". */
export function freeLabel(m: number): string {
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} m`;
}

/** Lower-case the first letter unless the second letter is upper-case. */
export function lowerFirst(s: string): string {
  if (s.length === 0) return s;
  const second = s.charAt(1);
  if (second !== '' && second !== second.toLowerCase() && second === second.toUpperCase()) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** `short_title`, else the title when 24 chars or fewer, else its first 23 chars plus an ellipsis. */
export function short(item: { title: string; short_title?: string | null }): string {
  if (item.short_title) return item.short_title;
  return item.title.length <= 24 ? item.title : item.title.slice(0, 23) + '…';
}

export interface Labelled {
  text: string;
  accent: boolean;
}

/** People-screen and chase-row due label. */
export function dueLabel(due: string, today: string): Labelled {
  const n = daysBetween(today, due);
  if (n < 0) return { text: `${-n} d late`, accent: true };
  if (n === 0) return { text: 'Today', accent: true };
  if (n <= 6) return { text: weekdayShort(due), accent: false };
  return { text: dayMonth(due), accent: false };
}

/** Decide-row age by whole IST days since `createdAt`. */
export function ageLabel(createdAt: Date, today: string): Labelled {
  const n = Math.max(0, daysBetween(istDay(createdAt), today));
  return { text: n === 0 ? 'Today' : n === 1 ? '1 day' : `${n} days`, accent: n >= 2 };
}

export function briefSummary(a: { decides: number; chases: number; choices: number }): {
  count: number;
  caption: string;
  summary: string;
} {
  const { decides: d, chases: c, choices: k } = a;
  const count = d + c + k;
  const parts: string[] = [];
  if (d === 1) parts.push('One waits on your yes.');
  else if (d > 1) parts.push(`${numberWord(d)} wait on your yes.`);
  if (c > 0) parts.push(`${numberWord(c)} to chase.`);
  if (k === 1) parts.push('One slipped three times.');
  else if (k > 1) parts.push(`${numberWord(k)} slipped three times.`);
  if (count === 0) parts.push('Nothing waits on you.');
  return { count, caption: count === 1 ? 'needs you\ntoday' : 'need you\ntoday', summary: parts.join(' ') };
}

export class BadPhoneError extends Error {
  code = 'bad_phone' as const;
  constructor(message = 'That phone number is not valid.') {
    super(message);
    this.name = 'BadPhoneError';
  }
}

/** Digits with country code, or throws an error with `code = 'bad_phone'`. */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const plus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!plus) {
    if (digits.length === 10) digits = '91' + digits;
    else if (digits.length === 11 && digits.startsWith('0')) digits = '91' + digits.slice(1);
  }
  if (digits.length < 8 || digits.length > 15) throw new BadPhoneError();
  return digits;
}

export function chaseText(a: { personName: string; title: string; due: string; today: string }): string {
  const first = a.personName.trim().split(/\s+/)[0] ?? '';
  const thing = 'the ' + lowerFirst(a.title);
  const n = daysBetween(a.today, a.due);
  if (n === 0) return `Hi ${first}, a quick reminder on ${thing}. It is due today. Can you send it across?`;
  if (n < 0) return `Hi ${first}, ${thing} was due on ${weekdayDayMonth(a.due)}. Can you send it today?`;
  return `Hi ${first}, checking in on ${thing}, due ${weekdayDayMonth(a.due)}. Is it on track?`;
}

/** Label of the chase row's button on the Brief. Kept here so every WhatsApp string lives in this one file. */
export const CHASE_BUTTON_LABEL = 'WhatsApp';

export function waLink(phone: string | null, text: string): string {
  return `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`;
}

/** "Your messages · 3, 5 and 6 Dec" or "Connector · 28 Nov and 3 Dec". */
export function sourceLabel(createdAts: Date[], allConnector: boolean): string {
  const days = [...new Set(createdAts.map(istDay))].sort();
  const prefix = allConnector ? 'Connector' : 'Your messages';
  if (days.length === 0) return prefix;
  const months = new Set(days.map((d) => d.slice(0, 7)));
  const parts = months.size === 1 ? days.map((d) => String(Number(d.slice(8)))) : days.map(dayMonth);
  let list: string;
  if (parts.length === 1) list = parts[0] as string;
  else list = `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  if (months.size === 1) list += ' ' + dayMonth(days[0] as string).split(' ')[1];
  return `${prefix} · ${list}`;
}

/** Morning push body. `todayOpen` = open items on today (defaults to "day card has a line"). */
export function pushBrief(a: {
  count: number;
  summary: string;
  day: { line_accent: string; line_rest: string; buttons: readonly unknown[] };
  todayOpen?: number;
}): string {
  const open = a.todayOpen ?? (a.day.line_accent === '' ? 0 : 1);
  if (a.count === 0 && open === 0) return 'Nothing waits on you. Pick your three.';
  let s = `${a.count} ${a.count === 1 ? 'needs' : 'need'} you today. ${a.summary}`;
  if (a.day.buttons.length > 0) s += ` ${a.day.line_accent} ${a.day.line_rest}`;
  return s;
}

/** Evening push body, or null when nothing is on today. Items are everything on today (open, done, dropped ignored by status). */
export function pushClose(items: { title: string; short_title?: string | null; status?: string }[]): string | null {
  const total = items.length;
  if (total === 0) return null;
  const open = items.filter((i) => (i.status ?? 'open') === 'open');
  if (open.length === 0) return 'All three done. The day is closed.';
  return `${open.length} of ${total} left: ${open.map(short).join(', ')}. Move or drop?`;
}

