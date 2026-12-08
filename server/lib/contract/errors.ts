import { z } from 'zod';

/** Error codes of 4.3, with their HTTP status. Desk codes are from 4.12; `not_ready` from 4.13. */
export const ERROR_STATUS = {
  bad_request: 400,
  missing_field: 400,
  wrong_kind: 400,
  bad_phone: 400,
  bad_code: 400,
  bad_address: 400,
  unauthorized: 401,
  not_found: 404,
  mail_not_connected: 409,
  mail_auth: 409,
  mail_scope: 409,
  mail_api_off: 409,
  mail_gone: 409,
  mail_moved: 409,
  mail_no_recipient: 409,
  mail_send_off: 409,
  mail_blocked: 409,
  mail_cannot_reply: 409,
  day_full: 409,
  needs_choice: 409,
  not_today: 409,
  desk_key_off: 409,
  desk_not_connected: 409,
  desk_busy: 429,
  mail_busy: 429,
  server_error: 500,
  desk_unreachable: 502,
  mail_unreachable: 502,
  desk_not_ready: 503,
  not_ready: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;
export const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];
export const ErrorCodeSchema = z.enum(ERROR_CODES);

/** Fixed desk sentences (4.12), shown by the app as they are. */
export const DESK_MESSAGES = {
  bad_code: 'That is not a desk code.',
  bad_address: 'That code points somewhere else. Not connected.',
  desk_key_off: 'That key is switched off. Make a new one in the desk.',
  desk_busy: 'The desk is busy. Try again in a few minutes.',
  desk_unreachable: 'The desk did not answer. Try again.',
  desk_not_ready: 'The desk connection is not set up yet.',
  desk_not_connected: 'The desk is not connected.',
  not_found: 'Not on the desk.',
} as const;

/** Fixed mail sentences (4.18), shown by the app as they are. */
export const MAIL_MESSAGES = {
  mail_not_connected: 'Gmail is not connected. Connect it in Settings.',
  mail_auth: 'Gmail is disconnected. Connect it again in Settings.',
  mail_scope: 'Gmail did not allow this. Connect it again and allow both boxes.',
  mail_api_off: 'The Gmail API is off in your Google project. Turn it on, then try again.',
  mail_busy: 'Gmail is busy. Try again in a minute.',
  mail_unreachable: 'Gmail did not answer. Try again.',
  mail_gone: 'That draft is gone. If it was sent, it is in Sent in Gmail.',
  mail_moved: 'That thread has a new message. Open the reply again.',
  mail_no_recipient: 'That mail has no one to reply to.',
  mail_send_off: 'Sending from ACE is off. The draft is in Gmail.',
  mail_blocked: 'Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE.',
  mail_cannot_reply: 'That mail cannot be answered from ACE. Open it in Gmail.',
  not_found: 'That mail is no longer there.',
  ticket_bad: 'That send is not valid.',
  ticket_old: 'That send ran out of time. Open the reply again.',
} as const;

/** Fixed `not_ready` sentences (4.13). */
export const NOT_READY_MESSAGES = {
  part: 'This part is not set up yet.',
  assistant: 'The assistant is not set up yet.',
} as const;

export const DayItemSchema = z.object({
  item_id: z.string(),
  title: z.string(),
  short_title: z.string(),
  done: z.boolean(),
});
export type DayItem = z.infer<typeof DayItemSchema>;

/** `{ "error": { code, message, details } }` */
export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** `details` of a `day_full` error. */
export const DayFullDetails = z.object({ day_items: z.array(DayItemSchema) });
