import { z } from 'zod';
import {
  Day,
  DayName,
  Decision,
  EstMinutes,
  Id,
  Kind,
  PersonName,
  ShortTitle,
  Title,
  WindowLabel,
} from './primitives';

const noArgs = z.object({}).default({});

/** One operation: name plus the schema of its `args`. */
function call<N extends string, A extends z.ZodType>(op: N, args: A) {
  return z.object({ op: z.literal(op), args });
}

export const AddItemArgs = z.object({
  kind: Kind,
  title: Title,
  short_title: ShortTitle.optional(),
  person_name: PersonName.optional(),
  due_date: Day.optional(),
  est_minutes: EstMinutes.optional(),
  window_label: WindowLabel.optional(),
  day: DayName.optional(), // default "later"
});
export const UpdateItemArgs = z.object({
  item_id: Id,
  title: Title.optional(),
  short_title: ShortTitle.optional(),
  person_name: PersonName.optional(),
  due_date: Day.optional(),
  est_minutes: EstMinutes.optional(),
  window_label: WindowLabel.optional(),
});
export const ScheduleArgs = z.object({ item_id: Id, day: DayName });
export const ItemIdArgs = z.object({ item_id: Id });
export const DecideArgs = z.object({ item_id: Id, decision: Decision });
export const HandOffArgs = z.object({ item_id: Id, person_name: PersonName, due_date: Day });
export const ResolveChoiceArgs = z.object({
  item_id: Id,
  choice: z.enum(['do', 'hand_off', 'drop']),
  person_name: PersonName.optional(),
  due_date: Day.optional(),
});
export const DayChangedArgs = z.object({ keep_item_id: Id });
export const SetPersonPhoneArgs = z.object({ person_name: PersonName, phone: z.string().min(1) });
export const SetDisplayNameArgs = z.object({ name: z.string().max(40) });
export const DeskRefArgs = z.object({ ref: z.string().min(1).max(120) });

/** `{ op, args }` for every operation of 4.3 (the body of `POST /api/action`). */
export const OpCall = z.discriminatedUnion('op', [
  call('add_item', AddItemArgs),
  call('update_item', UpdateItemArgs),
  call('schedule', ScheduleArgs),
  call('complete', ItemIdArgs),
  call('reopen', ItemIdArgs),
  call('decide', DecideArgs),
  call('drop', ItemIdArgs),
  call('hand_off', HandOffArgs),
  call('resolve_choice', ResolveChoiceArgs),
  call('day_changed', DayChangedArgs),
  call('log_chase', ItemIdArgs),
  call('set_person_phone', SetPersonPhoneArgs),
  call('dismiss_suggestion', noArgs),
  call('set_display_name', SetDisplayNameArgs),
  call('desk_accept', DeskRefArgs),
  call('desk_skip', DeskRefArgs),
  call('dismiss_desk_prompt', noArgs),
]);
export type OpCall = z.infer<typeof OpCall>;

export const OP_NAMES = [
  'add_item',
  'update_item',
  'schedule',
  'complete',
  'reopen',
  'decide',
  'drop',
  'hand_off',
  'resolve_choice',
  'day_changed',
  'log_chase',
  'set_person_phone',
  'dismiss_suggestion',
  'set_display_name',
  'desk_accept',
  'desk_skip',
  'dismiss_desk_prompt',
] as const;
export const OpName = z.enum(OP_NAMES);
export type OpName = z.infer<typeof OpName>;
