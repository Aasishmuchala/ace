import { z } from 'zod';

/** Calendar day, `YYYY-MM-DD` (IST). */
export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** ISO 8601 UTC timestamp. */
export const IsoTime = z.iso.datetime();
/** Opaque row id. Supabase uses uuids; the in-memory seed uses readable ids. */
export const Id = z.string().min(1);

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
export const PersonName = z.string().min(1);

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
