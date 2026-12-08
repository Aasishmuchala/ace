import Anthropic from '@anthropic-ai/sdk';
import type {
  ContentBlock,
  Message as ApiMessage,
  MessageCreateParamsNonStreaming,
  MessageParam,
  ToolResultBlockParam,
  ToolUseBlock,
} from '@anthropic-ai/sdk/resources/messages';
import { z } from 'zod';
import {
  AddItemArgs,
  ClockTime,
  CloseItemToolArgs,
  Day,
  DayChangedArgs,
  FindItemsToolArgs,
  HandOffArgs,
  Id,
  PersonName,
  ScheduleItemToolArgs,
  SetPersonPhoneArgs,
  UpdateItemArgs,
  Block,
  MAIL_MESSAGES,
  MailInboxToolArgs,
  MailReadToolArgs,
  MailReplyToolArgs,
  NOT_READY_MESSAGES,
} from '../contract';
import type { Domain } from '../domain';
import { getDomain } from '../domain/instance';
import { getState } from '../domain/state';
import { deskReader, type DeskReader } from '../desk';
import { logToolFailure, toMessage } from '../http';
import { inbox as mailInbox, maskText, MailError, read as mailRead, resolve as mailResolve } from '../mail';
import { sharedBlock, sharedInput, sharedStored } from '../mail/shared';
import { DEVICE_TOOL_KINDS, deviceCard, istDay, mailReplyCard, matchShortcut, PERSON_KINDS, shortcutShown, type DeviceInput, type MailCardInput } from '../rules';
import { getStore } from '../store';
import type { Store, StoredMessage } from '../store/types';
import type { Assistant } from './index';
import { stateBlock, SYSTEM_PROMPT, turnMessages } from './prompt';
import { buildBlocks, failureBlocks, parseReply, REPLY_FORMAT, type ReplyContext } from './reply';
import { TOOLS } from './tools';

/** The one method of the SDK client the assistant uses. Tests inject a mock with the same shape. */
export interface MessagesClient {
  messages: { create(params: MessageCreateParamsNonStreaming, options?: { signal?: AbortSignal }): Promise<ApiMessage> };
}

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const MAX_TOKENS = 4000;
/** Model calls per turn, tool rounds included. */
export const MAX_CALLS = 5;
/**
 * Wall-clock time one turn may spend on model calls and tools. Without it one call can take a minute (30 seconds,
 * then the SDK's retry) and a turn five times that, while the route is stopped at 60 seconds (`vercel.json`) and the
 * app stops waiting at 30 (`LiveAPI`): the failure reply and the usage would never be stored. Keep it below both.
 * The app's 30 seconds is in `ios/ACEKit/Sources/ACEKit/LiveAPI.swift`; the two numbers move together, in one
 * change: this budget stays under the app's wait and under the route's 60 seconds.
 */
export const TURN_BUDGET_MS = 25_000;
/** Stored messages replayed as plain text before the state. */
export const HISTORY = 12;
/** Fixed line stored when the model declines (`stop_reason: "refusal"`). */
export const REFUSAL_TEXT = 'I cannot help with that one.';

/** Stored on the assistant message (4.2 `messages.usage`). */
export interface TurnUsage {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  model: string;
  ms: number;
  calls: number;
  stop: string | null;
  tools: { name: string; ok: boolean }[];
  error?: string;
}

/* ---- Tools: every argument is validated before use; the user id always comes from the session ---- */

export type ToolOutcome =
  | { ok: true; result: unknown; isError?: boolean }
  | { ok: false; error: string; message: string; details?: Record<string, unknown> };

/** Desk use within one turn: the call count, and whether (and how old) desk data came back. */
export interface DeskTurn {
  calls: number;
  /** null: no desk data yet; otherwise the age for the source block ("just now" or the digest's `as_of`). */
  source: string | null;
}

/**
 * Mail use within one turn (4.22), the same on both providers (the relay carries it in the signed notes, rule 7).
 * It never holds the token or an address.
 */
export interface MailTurn {
  /** True from the moment a mail tool returned data (or from the start, for shared text): the fence of 4.22 applies. */
  outside: boolean;
  /** Mail tool calls so far (rule 4). */
  calls: number;
  /** A mail tool returned data: the reply ends with the source block "Gmail · just now". */
  source: boolean;
  /** Ids of the items `add_item` filed in this turn (rule 6: their op buttons stay). */
  filed: string[];
  /** `add_item` calls made while the turn was outside (rule 3). */
  adds: number;
  /** The reply card's inputs, once `mail_reply` made one (one per turn). */
  card: MailCardInput | null;
  /** A Gmail call of this turn was refused with `mail_auth`: the answer carries `mail_error: "auth"` (4.20). */
  auth: boolean;
}

export const newMailTurn = (outside = false): MailTurn => ({ outside, calls: 0, source: false, filed: [], adds: 0, card: null, auth: false });

/** The source block of a turn in which a mail tool returned data (4.20). */
export const MAIL_SOURCE = 'Gmail · just now';

/**
 * The only way to his Gmail: T63's reader and resolver, and the health of 4.18 (`off` means `mail_reply` answers
 * `not_ready`). Tests and the live eval inject their own; nothing else here reaches Gmail.
 */
export interface MailAccess {
  inbox: typeof mailInbox;
  read: typeof mailRead;
  resolve: typeof mailResolve;
  health(): Promise<'ready' | 'drafts' | 'off'>;
}

/**
 * The real reader and resolver. The ticket module is loaded when it is first needed: it reads the turn secret
 * from `relay.ts`, which imports this file, so a static import would close a loop at load time.
 */
export const gmailAccess: MailAccess = {
  inbox: mailInbox,
  read: mailRead,
  resolve: mailResolve,
  health: async () => (await import('../mail/ticket')).mailHealth(),
};

/** What a tool call runs with. Both providers build one per turn (the relay once per step, from the turn's notes). */
export interface ToolEnv {
  store: Store;
  domain: Domain;
  userId: string;
  now: Date;
  /** The only way to the desk. Optional so item-tool tests need not pass one; a missing reader answers desk_not_connected. */
  desk?: DeskReader;
  deskTurn?: DeskTurn;
  /** Device cards made in this turn (4.15), as resolved inputs; the relay carries them between steps in the turn's notes. */
  device?: DeviceInput[];
  /** The names of his Shortcuts ACE may run, as the phone sent them (4.14). */
  shortcuts?: string[];
  /**
   * The Google token the phone lent with this request (`x-ace-mail`, 4.18), or null. Used for this request's mail
   * tools only: never copied into `mailTurn`, a note, a result, a log line or a stored message.
   */
  mailToken?: string | null;
  /** Default: `gmailAccess`. */
  mail?: MailAccess;
  mailTurn?: MailTurn;
}

/** Desk tool calls allowed in one turn (4.8); the next gets the error result `desk_busy` without a desk call. */
export const MAX_DESK_CALLS = 4;

/** Strict copies of the 4.3 argument schemas: unknown keys are refused, not stripped. */
const ARGS = {
  add_item: AddItemArgs.strict(),
  update_item: UpdateItemArgs.strict(),
  // the item id gets the limit of 4.3's Id here, in the handler; the tool's input_schema is left as it is
  schedule_item: ScheduleItemToolArgs.extend({ item_id: Id }).strict(),
  close_item: CloseItemToolArgs.extend({ item_id: Id }).strict(),
  hand_off: HandOffArgs.strict(),
  day_changed: DayChangedArgs.strict(),
  set_person_phone: SetPersonPhoneArgs.strict(),
  find_items: FindItemsToolArgs.strict(),
  desk_overview: z.object({}).strict(),
  desk_project: z.object({ query: z.string() }).strict(),
  mail_inbox: MailInboxToolArgs.strict(),
  mail_read: MailReadToolArgs.strict(),
  mail_reply: MailReplyToolArgs.strict(),
  // 4.15: every limit of the tool; the needs of each kind are checked in `deviceAction`
  device_action: z
    .object({
      kind: z.enum(DEVICE_TOOL_KINDS),
      title: z.string().min(1).max(120),
      text: z.string().max(1000).optional(),
      person_name: PersonName.optional(),
      date: Day.optional(),
      time: ClockTime.optional(),
      minutes: z.number().int().min(5).max(480).optional(),
      item_id: Id.optional(),
    })
    .strict(),
};

async function runOp(env: ToolEnv, op: string, args: unknown): Promise<ToolOutcome> {
  const out = await env.domain.runOp(env.userId, op, args, { now: env.now, actor: 'assistant' });
  // a store failure: thrown to `runTool`, which logs it and answers the fixed sentence
  if (!out.ok && out.cause !== undefined) throw out.cause;
  return out.ok ? { ok: true, result: out.result } : { ok: false, error: out.code, message: out.message, details: out.details };
}

/** Phone numbers never go back to the model. */
function withoutPhone(result: unknown): unknown {
  const r = result as { person?: { name?: string } };
  return r && r.person ? { person: { name: r.person.name, has_phone: true } } : result;
}

async function findItems(env: ToolEnv, a: z.infer<typeof FindItemsToolArgs>): Promise<ToolOutcome> {
  const [items, people] = await Promise.all([
    env.store.listItems(env.userId, a.include_closed ? {} : { status: 'open' }),
    env.store.listPeople(env.userId),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const words = a.query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = items
    .map((it) => ({ it, person: it.person_id ? (names.get(it.person_id) ?? null) : null }))
    .filter(({ it, person }) => {
      const hay = `${it.title} ${it.short_title ?? ''} ${person ?? ''} ${it.kind}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((x, y) => (x.it.created_at < y.it.created_at ? 1 : -1))
    .slice(0, 30)
    .map(({ it, person }) => ({
      id: it.id,
      kind: it.kind,
      title: it.title,
      person,
      due: it.due_date,
      day: it.day,
      status: it.status,
      decision: it.decision,
      created: istDay(new Date(it.created_at)),
      closed: it.done_at ? istDay(new Date(it.done_at)) : null,
    }));
  return { ok: true, result: { items: found, count: found.length } };
}

/** Reader results that hold no desk data, only a code: sent with `is_error`, and they add no source block. */
const DESK_FAILURES = new Set(['desk_not_connected', 'desk_key_off', 'desk_busy', 'desk_unreachable']);

/**
 * Runs one desk read. The result goes back exactly as the reader returned it (its JSON is never changed).
 * Desk data in the result (a project, the overview, the digest, or the project list of not_found and ambiguous)
 * makes the turn carry a source block.
 */
async function deskTool(env: ToolEnv, read: (desk: DeskReader) => Promise<unknown>): Promise<ToolOutcome> {
  const turn = (env.deskTurn ??= { calls: 0, source: null });
  if (turn.calls >= MAX_DESK_CALLS) return { ok: true, result: { error: 'desk_busy' }, isError: true };
  turn.calls += 1;
  const result = env.desk ? await read(env.desk) : { error: 'desk_not_connected' };
  const r = result as { error?: unknown; as_of?: unknown } | null;
  if (r === null || typeof r !== 'object' || DESK_FAILURES.has(String(r.error))) return { ok: true, result, isError: true };
  // a stored digest's age replaces "just now", so the source line never claims fresher data than was used
  if (typeof r.as_of === 'string') turn.source = r.as_of;
  else turn.source ??= 'just now';
  return { ok: true, result };
}

/* ---- device_action (4.15): the server resolves the call and draws the card; the model never writes one ---- */

/** Device cards allowed in one turn; the third call gets `too_many`. */
export const MAX_DEVICE_CARDS = 2;

const refuse = (error: string, message: string, details?: Record<string, unknown>): ToolOutcome => ({
  ok: false,
  error,
  message,
  ...(details ? { details } : {}),
});

/**
 * One device card: checks the needs of the kind, resolves the person (the number comes from his people and never
 * goes back to the model), the open chase and the Shortcut's stored spelling, then keeps the resolved input in the
 * turn. The result is what the card shows.
 */
async function deviceAction(env: ToolEnv, a: z.infer<(typeof ARGS)['device_action']>): Promise<ToolOutcome> {
  const title = a.title.trim();
  const text = a.text !== undefined && a.text.trim() !== '' ? a.text : null;
  const forPerson = PERSON_KINDS.includes(a.kind);
  if (title === '') return refuse('missing_field', 'A title is needed.');
  if (a.kind === 'calendar_block' && (a.date === undefined || a.time === undefined)) return refuse('missing_field', 'A calendar block needs a date and a time.');
  if ((a.kind === 'message' || a.kind === 'whatsapp') && text === null) return refuse('missing_field', 'A message needs its text.');
  if (a.kind === 'call' && a.person_name === undefined) return refuse('missing_field', 'A call needs the person.');
  if (a.time !== undefined && a.date === undefined) return refuse('bad_request', 'A time needs a date.');
  if (a.item_id !== undefined && !forPerson) return refuse('bad_request', 'item_id is only for message, whatsapp or call.');

  let person: DeviceInput['person'] = null;
  if (forPerson && a.person_name !== undefined) {
    const want = a.person_name.trim().toLowerCase();
    const found = (await env.store.listPeople(env.userId)).find((p) => p.name.trim().toLowerCase() === want);
    if (!found) return refuse('not_found', 'There is no person by that name.');
    person = { name: found.name, phone: found.phone_e164 };
  }
  if (a.kind === 'call' && person?.phone == null) return refuse('no_phone', 'There is no number for that person.');

  let chaseItemId: string | null = null;
  if (a.item_id !== undefined) {
    const item = await env.store.getItem(env.userId, a.item_id);
    if (!item || item.kind !== 'chase' || item.status !== 'open') return refuse('bad_request', 'That item is not an open chase.');
    chaseItemId = item.id;
  }

  let name = title;
  if (a.kind === 'shortcut') {
    const names = env.shortcuts ?? [];
    const stored = matchShortcut(title, names);
    if (stored === null) {
      const list = names.map(shortcutShown).filter((n) => n !== '');
      return refuse('unknown_shortcut', 'That Shortcut is not on his list.', { shortcuts: list });
    }
    name = stored;
  }

  const dated = a.kind === 'reminder' || a.kind === 'calendar_block';
  const input: DeviceInput = {
    kind: a.kind,
    title: name,
    text,
    date: dated ? (a.date ?? null) : null,
    time: dated ? (a.time ?? null) : null,
    minutes: a.kind === 'calendar_block' ? (a.minutes ?? 30) : null,
    person,
    chaseItemId,
  };
  const cards = (env.device ??= []);
  const card = deviceCard(input, { n: cards.length });
  // the card must be a valid wire block before it is kept (a model value the contract refuses is a bad_request)
  if (!z.array(Block).safeParse(card.blocks).success) return refuse('bad_request', 'The arguments do not make a valid card.');
  cards.push(input);
  return { ok: true, result: { ok: true, kind: a.kind, shown: card.shown } };
}

/* ---- The mail tools (4.20, 4.21) and the fence (4.22) ---- */

/** Mail tool calls allowed in one turn; the fifth gets `too_many` (rule 4). */
export const MAX_MAIL_CALLS = 4;
/** `add_item` calls allowed in an outside turn; the seventh gets `too_many` (rule 3). */
export const MAX_OUTSIDE_ADDS = 6;

export const MAIL_TOOLS: ReadonlySet<string> = new Set(['mail_inbox', 'mail_read', 'mail_reply']);
/** Tools refused in an outside turn (rule 2): every desk read, every change but `add_item`, and the device card. */
export const OUTSIDE_REFUSED: ReadonlySet<string> = new Set([
  'desk_overview',
  'desk_project',
  'update_item',
  'schedule_item',
  'close_item',
  'hand_off',
  'day_changed',
  'set_person_phone',
  'device_action',
]);

/**
 * Rules 1 to 4 of 4.22, checked before a call's arguments are read. Null lets the call run. A mail call that passes
 * rule 1 counts toward rule 4, whatever it then answers.
 */
export function fence(env: ToolEnv, name: string): ToolOutcome | null {
  const m = (env.mailTurn ??= newMailTurn());
  if (MAIL_TOOLS.has(name)) {
    if ((env.deskTurn?.source ?? null) !== null) return refuse('desk_turn', 'No mail tool in a turn that read the desk.');
    if (m.calls >= MAX_MAIL_CALLS) return refuse('too_many', 'At most four mail tool calls in one turn.');
    m.calls += 1;
    return null;
  }
  if (!m.outside) return null;
  if (OUTSIDE_REFUSED.has(name)) return refuse('outside_turn', 'Mail or shared text was read in this turn: only add_item and find_items may run.');
  if (name === 'add_item') {
    if (m.adds >= MAX_OUTSIDE_ADDS) return refuse('too_many', 'At most six items filed in a turn that read mail or shared text.');
    m.adds += 1;
  }
  return null;
}

/** Mail data came back: the turn is outside from here (4.22) and ends with the Gmail source block. */
function mailData(env: ToolEnv): void {
  const m = (env.mailTurn ??= newMailTurn());
  m.outside = true;
  m.source = true;
}

/** A Gmail failure as a tool error: its code and fixed sentence, nothing else (never the token). */
function mailFailure(env: ToolEnv, e: unknown): ToolOutcome {
  if (!(e instanceof MailError)) throw e;
  if (e.mailCode === 'mail_auth') (env.mailTurn ??= newMailTurn()).auth = true;
  if (e.mailCode === 'mail_too_big') return refuse('mail_too_big', 'That thread is too big to read here. Open it in Gmail.');
  return refuse(e.mailCode, e.message);
}

/** The token lent with this request, or null. */
const tokenOf = (env: ToolEnv): string | null => (typeof env.mailToken === 'string' && env.mailToken !== '' ? env.mailToken : null);
const notConnected = (): ToolOutcome => refuse('mail_not_connected', MAIL_MESSAGES.mail_not_connected);

/** `mail_inbox` and `mail_read`: T63's results as they are (masked, no address; ids never masked). */
async function mailReadTool(env: ToolEnv, run: (mail: MailAccess, token: string) => Promise<unknown>): Promise<ToolOutcome> {
  const token = tokenOf(env);
  if (token === null) return notConnected();
  let result: unknown;
  try {
    result = await run(env.mail ?? gmailAccess, token);
  } catch (e) {
    return mailFailure(env, e);
  }
  mailData(env);
  return { ok: true, result };
}

/**
 * `mail_reply` (4.21): resolves who the reply goes to from the thread, keeps the card's inputs in the turn and
 * answers what the card says. No draft is made and nothing is sent. Addresses stay in the resolver's answer: only
 * the masked display name, the masked subject and the count of others reach the card and the model.
 */
async function mailReply(env: ToolEnv, a: z.infer<(typeof ARGS)['mail_reply']>): Promise<ToolOutcome> {
  const m = (env.mailTurn ??= newMailTurn());
  if (m.card !== null) return refuse('too_many', 'At most one reply card in one turn.');
  if (a.text.trim() === '') return refuse('bad_request', 'The reply needs its text.');
  const token = tokenOf(env);
  if (token === null) return notConnected();
  const mail = env.mail ?? gmailAccess;
  const health = await mail.health();
  if (health === 'off') return refuse('not_ready', NOT_READY_MESSAGES.part);
  let to: { toName: string; subject: string; others: number };
  try {
    const r = await mail.resolve(token, a.thread_id);
    to = { toName: r.toName, subject: r.subject, others: r.othersShown.length };
  } catch (e) {
    return mailFailure(env, e);
  }
  const input: MailCardInput = {
    threadId: a.thread_id,
    toName: to.toName,
    subject: maskText(to.subject),
    text: a.text,
    others: Math.min(to.others, 50),
    send: health === 'ready',
  };
  const card = mailReplyCard(input);
  if (!z.array(Block).safeParse(card.blocks).success) return refuse('bad_request', 'The arguments do not make a valid card.');
  m.card = input;
  mailData(env);
  return { ok: true, result: { ok: true, shown: card.shown } };
}

/** The id of the item an `add_item` result filed, or null. */
function filedId(result: unknown): string | null {
  const item = (result as { item?: { id?: unknown } } | null)?.item;
  return item && typeof item.id === 'string' ? item.id : null;
}

type Handler = (env: ToolEnv, input: unknown) => Promise<ToolOutcome>;

/** Validates with `schema`, then runs. A failed validation is a `bad_request` tool result, never a write. */
function tool<S extends z.ZodType>(schema: S, run: (env: ToolEnv, args: z.infer<S>) => Promise<ToolOutcome>): Handler {
  return async (env, input) => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: 'bad_request',
        message: 'The arguments do not match the tool.',
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      };
    }
    return run(env, parsed.data);
  };
}

/** One handler per tool in `TOOLS`. A name with no handler gets an `unknown_tool` error result. */
const HANDLERS: Record<string, Handler> = {
  add_item: tool(ARGS.add_item, async (env, a) => {
    const out = await runOp(env, 'add_item', a);
    const id = out.ok ? filedId(out.result) : null;
    if (id !== null) (env.mailTurn ??= newMailTurn()).filed.push(id);
    return out;
  }),
  update_item: tool(ARGS.update_item, (env, a) => runOp(env, 'update_item', a)),
  schedule_item: tool(ARGS.schedule_item, (env, a) => runOp(env, 'schedule', a)),
  close_item: tool(ARGS.close_item, (env, a) => {
    if (a.outcome === 'done') return runOp(env, 'complete', { item_id: a.item_id });
    if (a.outcome === 'dropped') return runOp(env, 'drop', { item_id: a.item_id });
    return runOp(env, 'decide', { item_id: a.item_id, decision: a.outcome });
  }),
  hand_off: tool(ARGS.hand_off, (env, a) => runOp(env, 'hand_off', a)),
  day_changed: tool(ARGS.day_changed, (env, a) => runOp(env, 'day_changed', a)),
  set_person_phone: tool(ARGS.set_person_phone, async (env, a) => {
    const out = await runOp(env, 'set_person_phone', a);
    return out.ok ? { ok: true, result: withoutPhone(out.result) } : out;
  }),
  find_items: tool(ARGS.find_items, findItems),
  desk_overview: tool(ARGS.desk_overview, (env) => deskTool(env, (desk) => desk.overview(env.userId, env.now))),
  desk_project: tool(ARGS.desk_project, (env, a) => deskTool(env, (desk) => desk.project(env.userId, a.query, env.now))),
  // The turn's limits come before the arguments: no card after desk data came back (O4), none past the second.
  device_action: async (env, input) => {
    if ((env.deskTurn?.source ?? null) !== null) return refuse('desk_turn', 'No device action in a turn that read the desk.');
    if ((env.device ?? []).length >= MAX_DEVICE_CARDS) return refuse('too_many', 'At most two device actions in one turn.');
    return tool(ARGS.device_action, deviceAction)(env, input);
  },
  mail_inbox: tool(ARGS.mail_inbox, (env, a) => mailReadTool(env, (mail, token) => mail.inbox(token, a.query, env.now))),
  mail_read: tool(ARGS.mail_read, (env, a) => mailReadTool(env, (mail, token) => mail.read(token, a.thread_id, env.now))),
  mail_reply: tool(ARGS.mail_reply, mailReply),
};

const DECLARED = new Set(TOOLS.map((t) => t.name));

/** Runs one tool call, behind the fence of 4.22. Exported for tests. */
export async function runTool(env: ToolEnv, name: string, input: unknown): Promise<ToolOutcome> {
  const handler = Object.hasOwn(HANDLERS, name) && DECLARED.has(name) ? HANDLERS[name] : undefined;
  if (!handler) return { ok: false, error: 'unknown_tool', message: `There is no tool named "${name}".` };
  const fenced = fence(env, name);
  if (fenced) return fenced;
  try {
    return await handler(env, input);
  } catch (e) {
    logToolFailure('assistant', name, e);
    return { ok: false, error: 'server_error', message: 'Something went wrong.' };
  }
}

/** Where a call runs in its answer (4.22 rule 5): desk reads, then mail reads, then the rest, then the cards. */
function runRank(name: string): number {
  if (name === 'desk_overview' || name === 'desk_project') return 0;
  if (name === 'mail_inbox' || name === 'mail_read') return 1;
  if (name === 'mail_reply' || name === 'device_action') return 3;
  return 2;
}

/**
 * The order the calls of one answer run in (4.22 rule 5): desk tools, then `mail_inbox` and `mail_read`, then the
 * rest in the model's order, with `mail_reply` and `device_action` last. A desk read in the same answer then always
 * comes first (a mail or device call after it is refused as `desk_turn`), and a mail read always comes before a
 * change in the same answer (which is then refused as `outside_turn`). Results still go back in the answer's order.
 */
export function runOrder(names: readonly string[]): number[] {
  return names
    .map((name, i) => ({ i, r: runRank(name) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.i);
}

/** A tool outcome as the text the model reads (a Claude `tool_result` content, an OpenAI `function_call_output`). */
export function toolResultText(out: ToolOutcome): string {
  return out.ok
    ? JSON.stringify(out.result)
    : JSON.stringify({ error: out.error, message: out.message, ...(out.details ? { details: out.details } : {}) });
}

/* ---- The turn ---- */

/** What both providers send before his words: the replayed history and the `<state>` block. */
export interface PreparedTurn {
  history: StoredMessage[];
  stateText: string;
}

/**
 * The preparation of one turn, shared by the Claude path and the relay: the last `HISTORY` stored messages before
 * `now` (never the message being answered), the day's rollover, then the open items, people and state as the
 * `<state>` block. The block holds no desk data and no phone numbers; `shortcuts` are the names the phone sent;
 * `mailConnected` says whether the request carried a Google token (never the token itself).
 */
export async function prepareTurn(
  store: Store,
  domain: Domain,
  userId: string,
  now: Date,
  shortcuts: readonly string[] = [],
  mailConnected = false,
): Promise<PreparedTurn> {
  const { messages: history } = await store.listMessages(userId, { before: now.toISOString(), limit: HISTORY });
  await domain.ensureRollover(userId, now);
  const [items, people, state] = await Promise.all([
    store.listItems(userId, { status: 'open' }),
    store.listPeople(userId),
    getState(store, userId, now, { forApp: false }),
  ]);
  const stateText = stateBlock({
    now,
    items,
    people,
    freeMinutes: state.brief.day.free_minutes,
    neededMinutes: state.brief.day.needed_minutes,
    calendarKnown: state.brief.day.calendar_known,
    shortcuts,
    name: state.profile.display_name,
    mailConnected,
  });
  return { history, stateText };
}

export interface LiveAssistantOptions {
  /** Builds the SDK client for one turn. Default: a real client keyed from `ANTHROPIC_API_KEY` at call time. */
  client?: () => MessagesClient;
  store?: () => Store;
  domain?: () => Domain;
  /** The desk reader for one turn. Default: the desk service's reader over the turn's store (`getDeskReader()` in production). */
  desk?: (store: Store) => DeskReader;
  /** His Gmail. Default: `gmailAccess` (T63's reader and resolver). */
  mail?: MailAccess;
  /** Default: `ACE_MODEL`, else `claude-opus-5-5`. */
  model?: string;
  /** Default: `TURN_BUDGET_MS`. Tests pass a short one. */
  turnBudgetMs?: number;
}

/** Thrown inside a turn when its time is up; stored as `usage.error`. */
class TurnTimeout extends Error {
  constructor() {
    super('The turn ran out of time.');
    this.name = 'TurnTimeout';
  }
}

/** Settles as `work` does, or rejects the moment the turn's time is up, also when `work` ignores the signal. */
function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new TurnTimeout());
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    // a late answer or a late failure of `work` lands here and is dropped
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

function defaultClient(): MessagesClient {
  // Read at call time and passed straight into the client; never logged or stored.
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 30_000 });
}

/** The fixed request fields; only `messages` changes between calls. */
export function requestFor(model: string, messages: MessageParam[]): MessageCreateParamsNonStreaming {
  return {
    model,
    max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    tools: TOOLS,
    output_config: { effort: 'low', format: REPLY_FORMAT },
    messages,
  };
}

/** Error description safe to store: the class and status only (never headers, bodies or the key). */
function errorTag(e: unknown): string {
  if (e instanceof Anthropic.APIError) return `${e.constructor.name}${e.status ? ` ${e.status}` : ''}`;
  return e instanceof Error ? e.name : 'Error';
}

export function createLiveAssistant(opts: LiveAssistantOptions = {}): Assistant {
  const makeClient = opts.client ?? defaultClient;
  const storeOf = opts.store ?? getStore;
  const domainOf = opts.domain ?? getDomain;
  const deskOf = opts.desk ?? ((store: Store) => deskReader(store));

  return {
    async reply(userId, text, now, turn = {}) {
      const started = Date.now();
      const store = storeOf();
      const domain = domainOf();
      const model = opts.model ?? process.env.ACE_MODEL ?? DEFAULT_MODEL;
      const usage: TurnUsage = { input: 0, output: 0, cache_read: 0, cache_write: 0, model, ms: 0, calls: 0, stop: null, tools: [] };
      // Shared text (4.24): the turn is outside from its start (4.22), the model reads the masked block after his
      // words, and only the note is stored with them; the shared text itself goes nowhere else.
      const shared = turn.shared === undefined ? null : sharedBlock(turn.shared);
      const mailTurn = newMailTurn(shared !== null);
      const stored = shared === null ? text : sharedStored(text, shared.note);
      const modelText = shared === null ? text : sharedInput(text, shared.block);

      // History is read strictly before `now`, so it never contains the message being answered.
      const userMessage = await store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text: stored }], created_at: now.toISOString() });

      // One clock for the whole turn: when it runs out the pending model call is dropped and nothing further runs.
      const clock = new AbortController();
      const timer = setTimeout(() => clock.abort(), opts.turnBudgetMs ?? TURN_BUDGET_MS);
      const signal = clock.signal;

      const runTurn = async (): Promise<Block[]> => {
        const shortcuts = turn.shortcuts ?? [];
        const mailToken = turn.mailToken ?? null;
        const { history, stateText } = await prepareTurn(store, domain, userId, now, shortcuts, mailToken !== null);
        const messages = turnMessages(history, stateText, modelText);
        const client = makeClient();
        // The desk is reached only through the reader, only inside a tool call; the state block holds no desk data.
        // Gmail likewise, only inside a mail tool, with the token of this request.
        const env: ToolEnv = {
          store,
          domain,
          userId,
          now,
          desk: deskOf(store),
          deskTurn: { calls: 0, source: null },
          device: [],
          shortcuts,
          mailToken,
          mail: opts.mail ?? gmailAccess,
          mailTurn,
        };

        for (let call = 0; call < MAX_CALLS; call++) {
          if (signal.aborted) throw new TurnTimeout();
          // The signal makes the SDK drop the request without its retry.
          const res = await within(client.messages.create(requestFor(model, messages), { signal }), signal);
          usage.calls += 1;
          usage.model = res.model ?? model;
          usage.stop = res.stop_reason;
          usage.input += res.usage?.input_tokens ?? 0;
          usage.output += res.usage?.output_tokens ?? 0;
          usage.cache_read += res.usage?.cache_read_input_tokens ?? 0;
          usage.cache_write += res.usage?.cache_creation_input_tokens ?? 0;

          // Before reading any content: a refusal or a cut-off reply is never acted on.
          if (res.stop_reason === 'refusal') return [{ type: 'text', text: REFUSAL_TEXT }];
          if (res.stop_reason === 'max_tokens') return failureBlocks();

          const content: ContentBlock[] = res.content ?? [];
          if (res.stop_reason === 'tool_use') {
            const calls = content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
            if (calls.length === 0) return failureBlocks();
            // The assistant content goes back unchanged (thinking blocks included) inside this turn.
            messages.push({ role: 'assistant', content });
            const outs: ToolOutcome[] = [];
            for (const i of runOrder(calls.map((c) => c.name))) {
              // out of time: no further tool writes for a turn that will answer with the failure reply
              if (signal.aborted) throw new TurnTimeout();
              const c = calls[i] as ToolUseBlock;
              outs[i] = await within(runTool(env, c.name, c.input), signal);
            }
            const results: ToolResultBlockParam[] = calls.map((c, i) => {
              const out = outs[i] as ToolOutcome;
              usage.tools.push({ name: c.name, ok: out.ok && !out.isError });
              const content = toolResultText(out);
              return out.ok
                ? { type: 'tool_result', tool_use_id: c.id, content, ...(out.isError ? { is_error: true } : {}) }
                : { type: 'tool_result', tool_use_id: c.id, is_error: true, content };
            });
            messages.push({ role: 'user', content: results });
            continue;
          }

          if (res.stop_reason !== 'end_turn' && res.stop_reason !== 'stop_sequence') return failureBlocks();
          const finalText = content
            .filter((b) => b.type === 'text')
            .map((b) => (b as { text: string }).text)
            .join('');
          const reply = parseReply(finalText);
          if (!reply) return failureBlocks();
          const deskSource = env.deskTurn?.source ?? null;
          return buildBlocks(reply, {
            store,
            userId,
            now,
            deskSource: deskSource === null ? null : `Sthyra Desk · ${deskSource}`,
            device: env.device,
            ...mailContext(mailTurn),
          });
        }
        return failureBlocks();
      };

      let blocks: Block[];
      try {
        blocks = await runTurn();
      } catch (e) {
        // the SDK reports its dropped request as an abort; the cause is the clock
        usage.error = signal.aborted ? 'TurnTimeout' : errorTag(e);
        console.error(`assistant: model call failed (${usage.error})`);
        blocks = failureBlocks();
      } finally {
        clearTimeout(timer);
      }

      usage.ms = Date.now() - started;
      // Always after his message, and roughly when the answer really arrived.
      const at = new Date(now.getTime() + Math.max(1, usage.ms)).toISOString();
      const assistantMessage = await store.insertMessage(userId, { role: 'assistant', origin: 'chat', blocks, usage, created_at: at });
      return { userMessage: toMessage(userMessage), assistantMessage: toMessage(assistantMessage), mailError: mailTurn.auth ? 'auth' : null };
    },
  };
}

/** What `buildBlocks` needs of a turn's mail use: the fence's button rule, the card, the source block. */
export function mailContext(m: MailTurn): Pick<ReplyContext, 'outside' | 'filed' | 'mailCard' | 'mailSource'> {
  return { outside: m.outside, filed: m.filed, mailCard: m.card, mailSource: m.source ? MAIL_SOURCE : null };
}

/** The live assistant used by `getAssistant()` when `ACE_ASSISTANT=live`. */
export const liveAssistant: Assistant = createLiveAssistant();
