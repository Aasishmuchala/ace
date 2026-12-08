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
  day_full: 409,
  needs_choice: 409,
  not_today: 409,
  desk_key_off: 409,
  desk_not_connected: 409,
  desk_busy: 429,
  server_error: 500,
  desk_unreachable: 502,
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
