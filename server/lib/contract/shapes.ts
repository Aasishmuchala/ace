import { z } from 'zod';
import { Day, Id, IsoTime, MessageOrigin } from './primitives';
import { OpCall } from './ops';

/* ---- Buttons and actions (4.5) ---- */

const OpAction = z.object({ type: z.literal('op') }).and(OpCall);
const ReplyAction = z.object({ type: z.literal('reply'), text: z.string() });
const OpenUrlAction = z.object({
  type: z.literal('open_url'),
  url: z.string(),
  then: OpCall.nullable(),
});
const NavigateAction = z.object({
  type: z.literal('navigate'),
  screen: z.enum(['brief', 'today', 'people', 'thread']),
});
/* ---- Device actions (4.15) ---- */

/** 24-hour `HH:MM`. */
export const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Phone digits as stored (4.2): country code first, no plus, 8 to 15 digits. */
export const PhoneDigits = z.string().regex(/^\d{8,15}$/);
/** A title, subject, place or Shortcut name drawn on a device card. */
const DeviceTitle = z.string().min(1).max(120);
/** A mail or message body, reminder notes, or a Shortcut's input. */
const DeviceText = z.string().max(1000);

export const DeviceAction = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('reminder'),
      title: DeviceTitle,
      notes: DeviceText.nullable(),
      date: Day.nullable(),
      time: ClockTime.nullable(),
    })
    .refine((a) => a.time === null || a.date !== null, { message: 'A time needs a date.' }),
  z.object({
    kind: z.literal('calendar_block'),
    title: DeviceTitle,
    date: Day,
    time: ClockTime,
    minutes: z.number().int().min(5).max(480),
  }),
  z.object({ kind: z.literal('mail'), subject: DeviceTitle, body: DeviceText }),
  z.object({ kind: z.literal('message'), phone: PhoneDigits.nullable(), body: DeviceText.min(1) }),
  z.object({ kind: z.literal('call'), phone: PhoneDigits }),
  z.object({ kind: z.literal('map'), query: DeviceTitle }),
  z.object({ kind: z.literal('shortcut'), name: z.string().min(1).max(40), input: DeviceText.nullable() }),
]);
export type DeviceAction = z.infer<typeof DeviceAction>;
export const DEVICE_KINDS = ['reminder', 'calendar_block', 'mail', 'message', 'call', 'map', 'shortcut'] as const;

const DeviceActionMember = z.object({
  type: z.literal('device'),
  device: DeviceAction,
  then: OpCall.nullable(),
});

/* ---- Mail reply (4.21) ---- */

/** A Gmail thread or message id (4.20). */
export const MailId = z.string().regex(/^[0-9a-f]{8,32}$/);
/** The card's action; it holds no address. */
export const MailReplyAction = z.object({
  type: z.literal('mail_reply'),
  thread_id: MailId,
  to_name: z.string().min(1).max(40),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(2000),
  others: z.number().int().min(0).max(50),
  send: z.boolean(),
});
export type MailReplyAction = z.infer<typeof MailReplyAction>;

export const Action = z.union([
  OpAction,
  ReplyAction,
  OpenUrlAction,
  NavigateAction,
  DeviceActionMember,
  MailReplyAction,
]);
export type Action = z.infer<typeof Action>;

export const Button = z.object({
  id: z.string().min(1),
  label: z.string().max(18),
  style: z.enum(['primary', 'outline']),
  icon: z.literal('send').nullable(),
  action: Action,
});
export type Button = z.infer<typeof Button>;

/* ---- Message blocks (4.5) ---- */

export const TextBlock = z.object({ type: z.literal('text'), text: z.string() });
export const HeadlineBlock = z.object({ type: z.literal('headline'), text: z.string() });
export const RowsBlock = z.object({
  type: z.literal('rows'),
  rows: z
    .array(z.object({ label: z.string(), value: z.string().nullable(), accent: z.boolean() }))
    .max(6),
});
export const ButtonsBlock = z.object({
  type: z.literal('buttons'),
  buttons: z
    .array(Button)
    .min(1)
    .max(3)
    .refine((b) => b.filter((x) => x.style === 'primary').length <= 1, {
      message: 'at most one primary button',
    }),
});
export const SourceBlock = z.object({ type: z.literal('source'), text: z.string() });
export const Block = z.discriminatedUnion('type', [
  TextBlock,
  HeadlineBlock,
  RowsBlock,
  ButtonsBlock,
  SourceBlock,
]);
export type Block = z.infer<typeof Block>;

export const Message = z.object({
  id: Id,
  role: z.enum(['user', 'assistant']),
  origin: MessageOrigin,
  created_at: IsoTime,
  blocks: z.array(Block),
});
export type Message = z.infer<typeof Message>;

/* ---- State (4.5) ---- */

export const DayCard = z.object({
  calendar_known: z.boolean(),
  free_minutes: z.number().int().min(0),
  free_label: z.string(),
  segments: z.array(z.object({ minutes: z.number().int().min(1), free: z.boolean() })),
  tick_labels: z.array(z.string()).length(4),
  needed_minutes: z.number().int().min(0),
  line_accent: z.string(),
  line_rest: z.string(),
  buttons: z.array(Button),
});
export type DayCard = z.infer<typeof DayCard>;

export const BriefRow = z.object({
  item_id: Id,
  kind: z.enum(['decide', 'chase']),
  label: z.string(),
  label_detail: z.string(),
  detail_accent: z.boolean(),
  title: z.string(),
  buttons: z.array(Button),
});
export type BriefRow = z.infer<typeof BriefRow>;

export const ChoiceRow = z.object({
  item_id: Id,
  label: z.string(),
  title: z.string(),
  buttons: z.array(Button),
});
export type ChoiceRow = z.infer<typeof ChoiceRow>;

export const CloseCard = z.object({
  label: z.string(),
  line: z.string(),
  rows: z.array(z.object({ item_id: Id, title: z.string(), buttons: z.array(Button) })),
});
export type CloseCard = z.infer<typeof CloseCard>;

export const TodayItem = z.object({
  item_id: Id,
  slot: z.number().int().min(1).max(3),
  number_label: z.string(),
  title: z.string(),
  detail: z.string(),
  done: z.boolean(),
});
export type TodayItem = z.infer<typeof TodayItem>;

const DueLine = z.object({
  item_id: Id,
  title: z.string(),
  due_label: z.string(),
  due_accent: z.boolean(),
});

export const PersonCard = z.object({
  person_id: Id,
  name: z.string(),
  initial: z.string(),
  summary: z.string(),
  owes_you_count: z.number().int().min(0),
  you_owe_count: z.number().int().min(0),
  owes_you: z.array(DueLine),
  you_owe: z.array(DueLine),
  chase_button: Button.nullable(),
});
export type PersonCard = z.infer<typeof PersonCard>;

/* ---- Desk (Stage 6, 4.5 and 4.12) ---- */

export const DeskSuggestion = z.object({
  ref: z.string().min(1),
  label: z.string(),
  label_detail: z.string(),
  detail_accent: z.boolean(),
  title: z.string(),
  sub: z.string(),
  buttons: z.array(Button),
});
export type DeskSuggestion = z.infer<typeof DeskSuggestion>;

export const DeskCard = z.object({
  connected: z.boolean(),
  status: z.enum(['none', 'ok', 'key_off']),
  label: z.string(),
  line_accent: z.string(),
  line_rest: z.string(),
  stats: z
    .array(z.object({ value: z.string(), label: z.string(), accent: z.boolean() }))
    .refine((s) => s.length === 0 || s.length === 4, { message: 'none or four stats' }),
  rows: z
    .array(z.object({ label: z.string(), value: z.string(), accent: z.boolean() }))
    .max(4),
  more_label: z.string().nullable(),
  suggestions: z.array(DeskSuggestion).max(3),
  source: z.string().nullable(),
  connect_label: z.string().nullable(),
  buttons: z.array(Button),
});
export type DeskCard = z.infer<typeof DeskCard>;

/* ---- State ---- */

export const State = z.object({
  now: IsoTime,
  today: Day,
  header: z.object({ date_label: z.string(), time_label: z.string() }),
  brief: z.object({
    greeting: z.string(),
    count: z.number().int().min(0),
    count_caption: z.string(),
    summary: z.string(),
    day: DayCard,
    choices: z.array(ChoiceRow),
    close: CloseCard.nullable(),
    rows: z.array(BriefRow),
    desk: DeskCard.optional(),
  }),
  today_screen: z.object({
    title: z.string(),
    subtitle: z.string(),
    progress_label: z.string(),
    items: z.array(TodayItem).max(3),
    all_done: z.boolean(),
    closed_label: z.string(),
    tiles: z.object({
      decisions: z.object({ count: z.number().int(), note: z.string(), note_accent: z.boolean() }),
      chase: z.object({ count: z.number().int(), note: z.string(), note_accent: z.boolean() }),
    }),
    can_day_change: z.boolean(),
  }),
  people_screen: z.object({
    title: z.string(),
    owed_to_you: z.number().int().min(0),
    you_owe: z.number().int().min(0),
    people: z.array(PersonCard),
  }),
  later_count: z.number().int().min(0),
  profile: z.object({ display_name: z.string() }),
});
export type State = z.infer<typeof State>;
