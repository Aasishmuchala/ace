import { z } from 'zod';
import { Day, Id, IsoTime, LIMIT_SENTENCES } from './primitives';
import { OpCall } from './ops';
import { DayItemSchema } from './errors';
import { ItemShape } from './primitives';
import { MailId, Message, State } from './shapes';

/* GET /api/health */
export const HealthResponse = z.object({
  ok: z.literal(true),
  store: z.enum(['memory', 'supabase']),
  /** `none`: `ACE_ASSISTANT=live` with no `ANTHROPIC_API_KEY` (4.13). */
  assistant: z.enum(['stub', 'live', 'none']),
  /** How the server reaches the data (4.13): `service` with the secret key, `session` as him without it.
   *  Optional until the health route sends it (T42). */
  access: z.enum(['memory', 'service', 'session']).optional(),
  /** Mail (4.18): `drafts` when `ACE_MAIL_SEND=off`, `off` when draft and send answer `not_ready`. */
  mail: z.enum(['ready', 'drafts', 'off']).optional(),
  version: z.string(),
  db_ms: z.number().optional(), // only with ?deep=1
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/* GET /api/state */
export const StateResponse = State;

/* POST /api/action */
export const ActionRequest = OpCall;
export type ActionRequest = z.infer<typeof ActionRequest>;

/** Per-operation result bodies. Keys are present only for the operations that produce them. */
export const ActionResult = z
  .object({
    item: ItemShape.optional(),
    placed: z.boolean().optional(),
    day_full: z.boolean().optional(),
    day_items: z.array(DayItemSchema).optional(),
    overflow: z.array(Id).optional(), // day_changed: ids sent to Later
    person: z.object({ id: Id, name: z.string() }).optional(),
  })
  .loose();
export type ActionResult = z.infer<typeof ActionResult>;

export const ActionResponse = z.object({ ok: z.literal(true), result: ActionResult, state: State });
export type ActionResponse = z.infer<typeof ActionResponse>;

/* POST /api/assistant */
/** The names of his Shortcuts ACE may run (4.14, 4.15): at most 12, each 1 to 40 characters. */
export const ShortcutNames = z.array(z.string().min(1).max(40)).max(12);
/** Shared text: a WhatsApp chat or long text (4.24). */
export const SharedText = z.object({
  from: z.enum(['whatsapp', 'text']),
  title: z.string().min(1).max(80),
  text: z.string().min(1).max(12000),
});
export type SharedText = z.infer<typeof SharedText>;
/** `"auth"` when a Gmail call in the turn was refused with `mail_auth` (4.20). */
export const MailError = z.enum(['auth']);
export const AssistantRequest = z.object({
  text: z.string().min(1).max(4000),
  shortcuts: ShortcutNames.optional(),
  shared: SharedText.optional(),
});
export const AssistantResponse = z.object({
  user_message: Message,
  assistant_message: Message,
  state: State,
  mail_error: MailError.nullable().optional(),
});
export type AssistantResponse = z.infer<typeof AssistantResponse>;

/* Relay: the ChatGPT plan path (4.14). The phone forwards `request_body` to OpenAI byte for byte. */
export const RelayModel = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
export const RelayStartRequest = z.object({
  text: z.string().min(1).max(4000),
  shortcuts: ShortcutNames.optional(),
  shared: SharedText.optional(),
  model: RelayModel.optional(),
});
export type RelayStartRequest = z.infer<typeof RelayStartRequest>;

/** What the phone saw: the data text of the stream's last event, or no last event. */
export const RelayResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('event'), event: z.string().max(400000) }),
  z.object({
    status: z.literal('transport'),
    http_status: z.number().int().nullable(),
    code: z.string().nullable(), // "stream_cut" when the stream stopped with no last event
  }),
]);
export type RelayResult = z.infer<typeof RelayResult>;

export const RelayContinueRequest = z.object({
  turn: z.string().min(1).max(20000),
  request_body: z.string().min(1).max(400000),
  result: RelayResult,
});
export type RelayContinueRequest = z.infer<typeof RelayContinueRequest>;

export const RelayError = z.enum(['usage_limit', 'not_eligible', 'auth', 'failed']);
export type RelayError = z.infer<typeof RelayError>;

export const RelayStep = z.discriminatedUnion('done', [
  z.object({ done: z.literal(false), turn: z.string().min(1), request_body: z.string().min(1) }),
  z.object({
    done: z.literal(true),
    user_message: Message,
    assistant_message: Message,
    state: State,
    relay_error: RelayError.nullable(),
    mail_error: MailError.nullable().optional(),
  }),
]);
export type RelayStep = z.infer<typeof RelayStep>;

/* GET /api/messages?before=<ISO>&limit=30 */
export const MessagesQuery = z.object({
  before: IsoTime.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export const MessagesResponse = z.object({ messages: z.array(Message), has_more: z.boolean() });
export type MessagesResponse = z.infer<typeof MessagesResponse>;

/* PUT /api/calendar */
export const CalendarRequest = z.object({
  days: z
    .array(
      z.object({
        day: Day,
        blocks: z
          .array(
            z
              .object({
                start_min: z.number().int().min(0).max(1440),
                end_min: z.number().int().min(0).max(1440),
              })
              .refine((b) => b.end_min > b.start_min, { message: 'end after start' }),
          )
          .max(100, { message: LIMIT_SENTENCES.calendarBlocks }),
      }),
    )
    .max(14, { message: LIMIT_SENTENCES.calendarDays }),
});
export type CalendarRequest = z.infer<typeof CalendarRequest>;
export const CalendarResponse = z.object({ ok: z.literal(true), state: State });

/* POST and DELETE /api/devices */
export const DeviceRequest = z.object({
  apns_token: z.string().min(1),
  env: z.enum(['development', 'production']),
});
export const OkResponse = z.object({ ok: z.literal(true) });

/* Connector keys */
export const ConnectorTokenRequest = z.object({ label: z.string().min(1).max(60) });
export const ConnectorTokenResponse = z.object({
  id: Id,
  token: z.string().regex(/^ace_[A-Za-z0-9_-]{43}$/),
});
export const ConnectorTokenList = z.array(
  z.object({
    id: Id,
    label: z.string().nullable(),
    created_at: IsoTime,
    last_used_at: IsoTime.nullable(),
    revoked_at: IsoTime.nullable(),
  }),
);

/* GET /api/cron/brief and /api/cron/close */
export const CronResponse = z.object({ ok: z.literal(true), sent: z.number().int().min(0) });

/* POST /api/ops/selftest: a free-form JSON report (shape fixed by T19) */
export const SelftestResponse = z.record(z.string(), z.unknown());

/* POST /api/dev/reset (memory mode only) */
export const DevResetRequest = z.object({ seed: z.enum(['design', 'empty']) });

/* Desk endpoints (4.4, 4.12) */
export const DeskConnectRequest = z.object({ code: z.string().min(1).max(600) });
export const DeskConnectResponse = z.object({ ok: z.literal(true), state: State });
export const DeskInfoResponse = z.object({
  connected: z.boolean(),
  status: z.enum(['ok', 'key_off']).nullable(),
  desk_name: z.string().nullable(),
  host: z.string().nullable(),
  key_prefix: z.string().nullable(),
  connected_at: IsoTime.nullable(),
  last_ok_at: IsoTime.nullable(),
});
export type DeskInfoResponse = z.infer<typeof DeskInfoResponse>;
export const DeskRefreshResponse = z.object({ ok: z.literal(true), state: State });
export const DeskDeleteResponse = z.object({ ok: z.literal(true), state: State });
export const DevDeskRequest = z.object({
  mode: z.enum(['ok', 'late', 'key_off', 'busy', 'down']).optional(),
});
export const DevDeskResponse = z.object({
  ok: z.literal(true),
  mode: z.enum(['ok', 'late', 'key_off', 'busy', 'down']),
  calls: z.number().int().min(0),
});

/* Mail routes (4.21). The phone shows `to` and `others` and stores none of it. */
const MailParty = z.string().min(1).max(320);
export const MailDraftId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** `v1.{issued_ms}.{mac}`, `mac` the unpadded base64url of an HMAC-SHA256. */
export const MailTicket = z.string().regex(/^v1\.\d{1,16}\.[A-Za-z0-9_-]{43}$/);

/* POST /api/mail/thread */
export const MailThreadRequest = z.object({ thread_id: MailId });
export type MailThreadRequest = z.infer<typeof MailThreadRequest>;
export const MailThreadResponse = z.object({
  ok: z.literal(true),
  basis: MailId,
  to: MailParty,
  others: z.array(MailParty).max(50),
  subject: z.string(),
});
export type MailThreadResponse = z.infer<typeof MailThreadResponse>;

/* POST /api/mail/draft */
export const MailDraftRequest = z.object({
  thread_id: MailId,
  basis: MailId,
  body: z.string().min(1).max(5000),
  all: z.boolean(),
});
export type MailDraftRequest = z.infer<typeof MailDraftRequest>;
export const MailDraftResponse = z.object({
  ok: z.literal(true),
  draft_id: MailDraftId,
  ticket: MailTicket,
});
export type MailDraftResponse = z.infer<typeof MailDraftResponse>;

/* POST /api/mail/send */
export const MailSendRequest = z.object({ draft_id: MailDraftId, ticket: MailTicket });
export type MailSendRequest = z.infer<typeof MailSendRequest>;
export const MailSendResponse = z.object({ ok: z.literal(true) });
export type MailSendResponse = z.infer<typeof MailSendResponse>;
