import { z } from 'zod';

/** The plain sentences of the length and date limits; a refusal with one of them carries it as its message. */
export const LIMIT_SENTENCES = {
  name: 'A name is at most 80 characters.',
  id: 'An id is at most 64 characters.',
  day: 'That date does not exist.',
  calendarDays: 'At most 14 days at a time.',
  calendarBlocks: 'At most 100 blocks in a day.',
} as const;
const PLAIN = new Set<string>(Object.values(LIMIT_SENTENCES));

/** The first limit sentence among validation issues, else `fallback`. */
export function plainIssueMessage(issues: readonly { message: string }[], fallback: string): string {
  return issues.find((i) => PLAIN.has(i.message))?.message ?? fallback;
}

/** True when `YYYY-MM-DD` names a day that exists (no 2026-02-31, no 2026-13-01, 29 Feb only in a leap year). */
export function isRealDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** Calendar day, `YYYY-MM-DD` (IST), and a day that exists. */
export const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !/^\d{4}-\d{2}-\d{2}$/.test(s) || isRealDay(s), { message: LIMIT_SENTENCES.day });
/** ISO 8601 UTC timestamp. */
export const IsoTime = z.iso.datetime();
/** Opaque row id. Supabase uses uuids; the in-memory seed uses readable ids. */
export const Id = z.string().min(1).max(64, { message: LIMIT_SENTENCES.id });

export const Kind = z.enum(['do', 'decide', 'chase']);
export type Kind = z.infer<typeof Kind>;
export const Status = z.enum(['open', 'done', 'dropped']);
export type Status = z.infer<typeof Status>;
export const Source = z.enum(['app', 'assistant', 'connector']);
export type Source = z.infer<typeof Source>;
export const Decision = z.enum(['yes', 'no']);
export type Decision = z.infer<typeof Decision>;
/** Where an item can be scheduled: today, tomorrow, or no day. */
export const DayName = z.enum(['today', 'tomorrow', 'later']);
export type DayName = z.infer<typeof DayName>;
export const MessageOrigin = z.enum(['chat', 'brief', 'close', 'connector', 'system']);
export type MessageOrigin = z.infer<typeof MessageOrigin>;

export const Title = z.string().min(1).max(140);
export const ShortTitle = z.string().max(24);
export const WindowLabel = z.string().max(24);
export const EstMinutes = z.number().int().min(5).max(480);
/** A person's name: at most 80 characters after trimming. */
export const PersonName = z
  .string()
  .min(1)
  .refine((s) => s.trim().length <= 80, { message: LIMIT_SENTENCES.name });

/** The item shape of 4.9 plus `short_title` and `window_label` (4.3). */
export const ItemShape = z.object({
  id: Id,
  kind: Kind,
  title: z.string(),
  short_title: z.string().nullable(),
  person: z.string().nullable(),
  due_date: Day.nullable(),
  day: Day.nullable(),
  slot: z.number().int().min(1).max(3).nullable(),
  status: Status,
  slip_count: z.number().int().min(0),
  needs_choice: z.boolean(),
  est_minutes: z.number().int().nullable(),
  window_label: z.string().nullable(),
  source: Source,
});
export type ItemShape = z.infer<typeof ItemShape>;
