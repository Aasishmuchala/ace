import { z } from 'zod';
import { MailId } from './shapes';

/** Final reply schema of the assistant (4.8), converted by the server into `Block[]`. */
export const ReplyButton = z.object({
  label: z.string(),
  style: z.enum(['primary', 'outline']),
  kind: z.enum(['reply', 'op', 'chase', 'navigate']),
  reply_text: z.string().nullable(),
  op: z
    .enum(['decide_yes', 'decide_no', 'schedule_today', 'schedule_tomorrow', 'complete', 'drop'])
    .nullable(),
  item_id: z.string().nullable(),
  screen: z.enum(['brief', 'today', 'people', 'thread']).nullable(),
});
export type ReplyButton = z.infer<typeof ReplyButton>;

export const AssistantReply = z.object({
  headline: z.string().nullable(),
  lines: z.array(z.string()),
  rows: z.array(
    z.object({ label: z.string(), value: z.string().nullable(), accent: z.boolean() }),
  ),
  buttons: z.array(ReplyButton),
  cite_item_ids: z.array(z.string()),
});
export type AssistantReply = z.infer<typeof AssistantReply>;

/** Fixed message when the model's reply fails the schema. */
export const REPLY_FAILURE_TEXT = 'That did not go through. Say it once more.';

/** Assistant tool names (4.8). Desk tools are read only and always listed (T32); the mail tools since T64 (4.20, 4.21). */
export const ASSISTANT_TOOLS = [
  'add_item',
  'update_item',
  'schedule_item',
  'close_item',
  'hand_off',
  'day_changed',
  'set_person_phone',
  'find_items',
  'desk_overview',
  'desk_project',
  'device_action',
  'mail_inbox',
  'mail_read',
  'mail_reply',
] as const;

export const ScheduleItemToolArgs = z.object({
  item_id: z.string(),
  day: z.enum(['today', 'tomorrow', 'later']),
});
export const CloseItemToolArgs = z.object({
  item_id: z.string(),
  outcome: z.enum(['done', 'dropped', 'yes', 'no']),
});
export const FindItemsToolArgs = z.object({ query: z.string(), include_closed: z.boolean() });
export const DeskProjectToolArgs = z.object({ query: z.string().min(2).max(60) });

/** Mail tool arguments (4.20, 4.21). Strict on both providers, no optional argument. */
export const MailInboxToolArgs = z.object({ query: z.string().max(80) });
export const MailReadToolArgs = z.object({ thread_id: MailId });
export const MailReplyToolArgs = z.object({ thread_id: MailId, text: z.string().min(1).max(2000) });
