import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import {
  REPLY_FAILURE_TEXT,
  RelayModel,
  type Block,
  type Message,
  type RelayContinueRequest,
  type RelayError,
  type RelayStartRequest,
  type RelayStep,
} from '../contract';
import type { Domain } from '../domain';
import { getDomain } from '../domain/instance';
import { getState } from '../domain/state';
import { deskReader, type DeskReader } from '../desk';
import { ApiError, storeMode, toMessage } from '../http';
import { getStore } from '../store';
import type { Store } from '../store/types';
import { dailyCapReached, dailyTurns, DAILY_CAP_TEXT, storeFixedReply } from './index';
import { SHARED_BLANK_TEXT, sharedBlank, sharedBlock, sharedInput, sharedStored } from '../mail/shared';
import type { DeviceInput } from '../rules';
import {
  gmailAccess,
  mailContext,
  MAX_CALLS,
  newMailTurn,
  prepareTurn,
  REFUSAL_TEXT,
  runOrder,
  runTool,
  toolResultText,
  type DeskTurn,
  type MailAccess,
  type MailTurn,
  type ToolEnv,
  type ToolOutcome,
  type TurnUsage,
} from './live';
import { dropNulls, functionCallOutput, inputFromMessages, OPENAI_DEFAULT_MODEL, readResponse, requestBodyFor } from './openai';
import { turnMessages } from './prompt';
import { buildBlocks, failureBlocks, parseReply } from './reply';

/**
 * The relay of 4.14: the ChatGPT plan path. The server builds every model request and runs every tool; the phone
 * sends each `request_body` to OpenAI with its own token and posts back what the stream ended with. The server
 * never sees a token and makes no outbound call. Nothing of a turn is kept on the server between steps: the
 * phone holds it in the signed `turn` token. Messages are stored only when the turn ends.
 */

/** A turn may run this long, from its start, on the server's real clock (4.14 rule 3). */
export const TURN_LIFETIME_MS = 120_000;
/** The largest `turn` and `request_body` the continue route accepts (4.14); a turn that would outgrow them ends. */
const MAX_TURN_CHARS = 20_000;
const MAX_BODY_CHARS = 400_000;
/** Tool log entries kept in a turn's notes (and so in its stored usage). */
const MAX_TOOL_LOG = 60;
/** The longest note of shared text (4.24) the notes accept: a title of 80 characters, masked, and its frame. */
const SHARED_NOTE_MAX = 300;

export const TURN_INVALID_TEXT = 'That turn is not valid.';
export const TURN_EXPIRED_TEXT = 'That turn ran out of time.';
export const NOT_READY_TEXT = 'The assistant is not set up yet.';

/** The reply stored for each failure of 4.14 rule 9. */
export const RELAY_FAILURE_TEXT: Record<RelayError, string> = {
  usage_limit: 'Usage limit reached.',
  not_eligible: 'Your ChatGPT plan cannot be used here.',
  auth: 'ChatGPT is disconnected. Connect it again in Settings.',
  failed: REPLY_FAILURE_TEXT,
};

/** Usage stored on a relay reply: the Claude path's fields, plus the provider. */
export interface RelayUsage extends TurnUsage {
  provider: 'chatgpt';
}

/* ---- The signed turn ---- */

/** What the server needs between steps. Everything here is signed; nothing the phone says replaces it. */
const TurnNotes = z.object({
  /** Tool log: [name, 1 when it went through]. */
  tools: z.array(z.tuple([z.string(), z.union([z.literal(0), z.literal(1)])])),
  /** Token counts and answers summed over the steps so far. */
  input: z.number().int().min(0),
  output: z.number().int().min(0),
  cache_read: z.number().int().min(0),
  calls: z.number().int().min(0),
  /** The model the answers named, once one did. */
  seen_model: z.string().nullable(),
  /** Desk use in this turn (4.8): calls so far, and the source age once desk data came back. */
  desk: z.object({ calls: z.number().int().min(0), source: z.string().nullable() }),
  /**
   * Device cards made in this turn, as the resolved inputs `deviceCard` draws (4.15), and the Shortcut names the phone
   * sent. Signed like the rest, so the count of cards survives between steps; they reach no request body.
   */
  device: z.array(z.unknown()),
  shortcuts: z.array(z.string()),
  /** True once OpenAI refused `text.format`: every later request states the schema in `instructions`. */
  fallback: z.boolean(),
  /**
   * Mail use in this turn (4.22 rule 7): the outside flag, the mail call count, the mail source flag, the ids of
   * items filed in the turn, `add_item` calls while outside, the reply card's inputs (a masked name and subject, his
   * text, a count; no address), and whether Gmail refused the token. Never the token: each continue request brings it again.
   */
  mail: z
    .object({
      outside: z.boolean(),
      calls: z.number().int().min(0),
      source: z.boolean(),
      filed: z.array(z.string()),
      adds: z.number().int().min(0),
      card: z
        .object({
          threadId: z.string(),
          toName: z.string(),
          subject: z.string(),
          text: z.string(),
          others: z.number().int().min(0),
          send: z.boolean(),
        })
        .strict()
        .nullable(),
      auth: z.boolean(),
    })
    .strict(),
  /**
   * Shared text (4.24): the note stored as the second line of his message (`[Shared: {masked title}, {n} lines]`),
   * or null. Never the shared text: that travels only inside `request_body`, masked. The outside flag is `mail.outside`.
   */
  shared: z.string().max(SHARED_NOTE_MAX).nullable(),
});
type TurnNotes = z.infer<typeof TurnNotes>;

const TurnPayload = z.object({
  v: z.literal(1),
  /** The user the turn belongs to. */
  user: z.string().min(1),
  /** The turn's clock (4.1): when his message is stored and what the tools see as now. */
  clock: z.iso.datetime(),
  /** Real time, in ms, when the turn began and when this step was issued. */
  began: z.number().int(),
  issued: z.number().int(),
  /** Model requests issued so far in this turn, this one included (1 to `MAX_CALLS`). */
  step: z.number().int().min(1).max(MAX_CALLS),
  /** SHA-256 (base64url) of the exact `request_body` issued with this step. */
  body: z.string().length(43),
  text: z.string().min(1).max(4000),
  model: RelayModel,
  notes: TurnNotes,
});
export type TurnPayload = z.infer<typeof TurnPayload>;

const TOKEN = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;

const sha256 = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();
const mac = (secret: Buffer, payload: string): Buffer => createHmac('sha256', secret).update(`v1.${payload}`).digest();

/** `v1.<payload>.<mac>`: the payload is the deflated JSON, the MAC an HMAC-SHA-256 over `v1.<payload>`; both base64url. */
export function signTurn(payload: TurnPayload, secret: Buffer): string {
  const body = deflateRawSync(Buffer.from(JSON.stringify(payload), 'utf8')).toString('base64url');
  return `v1.${body}.${mac(secret, body).toString('base64url')}`;
}

/** The payload of a token this server signed with `secret`, or null. The MAC is checked (in constant time) before anything is read. */
export function openTurn(token: string, secret: Buffer): TurnPayload | null {
  const m = TOKEN.exec(token);
  if (!m) return null;
  const given = Buffer.from(m[2] as string, 'base64url');
  const expected = mac(secret, m[1] as string);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const raw = JSON.parse(inflateRawSync(Buffer.from(m[1] as string, 'base64url'), { maxOutputLength: 1 << 20 }).toString('utf8'));
    const parsed = TurnPayload.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The secret of memory mode: the SHA-256 of `ace-dev-turn`. Never used on Supabase. */
const DEV_SECRET = createHash('sha256').update('ace-dev-turn').digest();

/**
 * The turn signing key: `ACE_TURN_SECRET` decoded from base64, at least 32 bytes. Without a usable one, memory mode
 * uses the dev secret and Supabase mode has none (the routes then answer 503 `not_ready`). Read at call time; never
 * logged or returned.
 */
export function turnSecret(): Buffer | null {
  const raw = (process.env.ACE_TURN_SECRET ?? '').trim();
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    const key = Buffer.from(raw, 'base64');
    if (key.length >= 32) return key;
  }
  return storeMode() === 'memory' ? DEV_SECRET : null;
}

/* ---- Dependencies ---- */

export interface RelayDeps {
  store?: () => Store;
  domain?: () => Domain;
  /** The desk reader for one step. Default: the desk service's reader over the turn's store. */
  desk?: (store: Store) => DeskReader;
  /** The server's real clock in ms (the 120-second limit). Tests inject one. */
  realNow?: () => number;
  secret?: () => Buffer | null;
  /** The daily cap (4.4). Default: `ACE_DAILY_TURNS`. */
  cap?: () => number;
  /** His Gmail. Default: T63's reader and resolver. */
  mail?: MailAccess;
}

function resolve(deps: RelayDeps) {
  const secret = (deps.secret ?? turnSecret)();
  if (!secret) throw new ApiError('not_ready', NOT_READY_TEXT);
  return {
    secret,
    store: (deps.store ?? getStore)(),
    domain: (deps.domain ?? getDomain)(),
    deskOf: deps.desk ?? ((store: Store) => deskReader(store)),
    realNow: deps.realNow ?? Date.now,
    cap: deps.cap ?? dailyTurns,
    mail: deps.mail ?? gmailAccess,
  };
}
type Ctx = ReturnType<typeof resolve>;

/** `ACE_OPENAI_MODEL` when it is a valid model name, else `gpt-6.2-sol`. */
function defaultModel(): string {
  const env = (process.env.ACE_OPENAI_MODEL ?? '').trim();
  return RelayModel.safeParse(env).success ? env : OPENAI_DEFAULT_MODEL;
}

/* ---- Steps ---- */

/** Issues the next request, or ends the turn with the failure reply when it would outgrow what the phone may send back. */
async function issue(ctx: Ctx, p: TurnPayload, body: Record<string, unknown>, userId: string, now: Date): Promise<RelayStep> {
  const requestBody = JSON.stringify(body);
  if (requestBody.length > MAX_BODY_CHARS) return finish(ctx, p, userId, now, failureBlocks(), 'failed', 'TooLarge', null);
  const turn = signTurn({ ...p, issued: ctx.realNow(), body: sha256(requestBody).toString('base64url') }, ctx.secret);
  if (turn.length > MAX_TURN_CHARS) return finish(ctx, p, userId, now, failureBlocks(), 'failed', 'TooLarge', null);
  return { done: false, turn, request_body: requestBody };
}

/** Ends the turn: stores his message at the turn's clock and the reply after it, with the summed usage. */
async function finish(
  ctx: Ctx,
  p: TurnPayload,
  userId: string,
  now: Date,
  blocks: Block[],
  relayError: RelayError | null,
  error: string | null,
  stop: string | null,
): Promise<RelayStep> {
  const clock = new Date(p.clock);
  const ms = Math.max(0, ctx.realNow() - p.began);
  const usage: RelayUsage = {
    input: p.notes.input,
    output: p.notes.output,
    cache_read: p.notes.cache_read,
    cache_write: 0,
    model: p.notes.seen_model ?? p.model,
    ms,
    calls: p.notes.calls,
    stop,
    tools: p.notes.tools.map(([name, ok]) => ({ name, ok: ok === 1 })),
    provider: 'chatgpt',
    ...(error ? { error } : {}),
  };
  // with shared text, his words and the note (4.24); the shared text itself is never stored
  const text = p.notes.shared === null ? p.text : sharedStored(p.text, p.notes.shared);
  const userMessage = await ctx.store.insertMessage(userId, { role: 'user', origin: 'chat', blocks: [{ type: 'text', text }], created_at: clock.toISOString() });
  // Always after his message.
  const at = new Date(clock.getTime() + Math.max(1, ms)).toISOString();
  const assistantMessage = await ctx.store.insertMessage(userId, { role: 'assistant', origin: 'chat', blocks, usage, created_at: at });
  return done(ctx, userId, now, toMessage(userMessage), toMessage(assistantMessage), relayError, p.notes.mail.auth ? 'auth' : null);
}

async function done(
  ctx: Ctx,
  userId: string,
  now: Date,
  user: Message,
  assistant: Message,
  relayError: RelayError | null,
  mailError: 'auth' | null,
): Promise<RelayStep> {
  return {
    done: true,
    user_message: user,
    assistant_message: assistant,
    state: await getState(ctx.store, userId, now),
    relay_error: relayError,
    mail_error: mailError,
  };
}

/** The failure of 4.14 rule 9 for a code the phone or the stream reported. */
export function relayErrorFor(code: string | null, httpStatus: number | null): RelayError {
  if (code === 'subscription_sharing_usage_limit_exceeded') return 'usage_limit';
  if (code === 'subscription_sharing_user_not_eligible') return 'not_eligible';
  if (code === 'auth' || code === 'subscription_sharing_invalid_user' || httpStatus === 401) return 'auth';
  return 'failed';
}

/** Codes that mean OpenAI refused the reply format: the step is issued once more with the schema in `instructions`. */
const FORMAT_REFUSALS = new Set(['subscription_sharing_unsupported_capability', 'invalid_json_schema']);

/** A code fit to store: what the phone sent, when it looks like a code; nothing else of its text is kept. */
const safeCode = (c: unknown): string | null => (typeof c === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(c) ? c : null);

/**
 * Starts a turn (4.14): the secret, the daily cap (rule 6), the prepared turn of the Claude path, then the first
 * request. At the cap the answer is already `done:true` with the cap's fixed reply.
 */
export async function startTurn(userId: string, req: RelayStartRequest, now: Date, deps: RelayDeps = {}, mailToken: string | null = null): Promise<RelayStep> {
  const ctx = resolve(deps);
  if (req.text.trim() === '') throw new ApiError('bad_request', 'Say something first.');
  if (req.shared !== undefined && sharedBlank(req.shared)) throw new ApiError('bad_request', SHARED_BLANK_TEXT);
  // Shared text (4.24): the masked block goes into the first request body only; the notes keep the note and the
  // turn starts outside (4.22), so every later step is fenced as a turn that read mail.
  const shared = req.shared === undefined ? null : sharedBlock(req.shared);
  await ctx.domain.ensureRollover(userId, now);
  if (await dailyCapReached(ctx.store, userId, now, ctx.cap)) {
    const stored = shared === null ? req.text : sharedStored(req.text, shared.note);
    const { userMessage, assistantMessage } = await storeFixedReply(ctx.store, userId, stored, now, DAILY_CAP_TEXT, 'DailyCap');
    return done(ctx, userId, now, userMessage, assistantMessage, null, null);
  }

  const shortcuts = req.shortcuts ?? [];
  // the state says whether a token came with this request; the token itself goes nowhere from here
  const { history, stateText } = await prepareTurn(ctx.store, ctx.domain, userId, now, shortcuts, mailToken !== null);
  const input = inputFromMessages(turnMessages(history, stateText, shared === null ? req.text : sharedInput(req.text, shared.block)));
  const model = req.model ?? defaultModel();
  const began = ctx.realNow();
  const p: TurnPayload = {
    v: 1,
    user: userId,
    clock: now.toISOString(),
    began,
    issued: began,
    step: 1,
    body: '',
    text: req.text,
    model,
    notes: {
      tools: [],
      input: 0,
      output: 0,
      cache_read: 0,
      calls: 0,
      seen_model: null,
      desk: { calls: 0, source: null },
      device: [],
      shortcuts,
      fallback: false,
      mail: newMailTurn(shared !== null),
      shared: shared === null ? null : shared.note,
    },
  };
  return issue(ctx, p, requestBodyFor(model, input), userId, now);
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Token counts of one answer, added to the turn's notes. */
function addUsage(notes: TurnNotes, response: Record<string, unknown>): void {
  const u = isObject(response.usage) ? response.usage : {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
  notes.input += n(u.input_tokens);
  notes.output += n(u.output_tokens);
  notes.cache_read += n(isObject(u.input_tokens_details) ? u.input_tokens_details.cached_tokens : 0);
  if (typeof response.model === 'string' && RelayModel.safeParse(response.model).success) notes.seen_model = response.model;
}

/**
 * Continues a turn (4.14): checks the token (signature, user, the hash of the exact body, the 120 seconds), reads
 * what the stream ended with, runs the tools of the answer, and issues the next request or ends the turn.
 */
export async function continueTurn(
  userId: string,
  req: RelayContinueRequest,
  now: Date,
  deps: RelayDeps = {},
  mailToken: string | null = null,
): Promise<RelayStep> {
  const ctx = resolve(deps);
  const p = openTurn(req.turn, ctx.secret);
  if (!p || p.user !== userId) throw new ApiError('bad_request', TURN_INVALID_TEXT);
  const want = Buffer.from(p.body, 'base64url');
  const got = sha256(req.request_body);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ApiError('bad_request', TURN_INVALID_TEXT);
  if (ctx.realNow() - p.began > TURN_LIFETIME_MS) throw new ApiError('bad_request', TURN_EXPIRED_TEXT);

  // From here the body is the server's own (its hash is signed), so it is read as such.
  let sent: Record<string, unknown>;
  try {
    sent = JSON.parse(req.request_body) as Record<string, unknown>;
    if (!isObject(sent) || !Array.isArray(sent.input)) throw new Error('shape');
  } catch {
    throw new ApiError('bad_request', TURN_INVALID_TEXT);
  }
  const sentInput = sent.input as unknown[];
  const next: TurnPayload = { ...p, step: p.step + 1, notes: structuredClone(p.notes) };
  const fail = (relayError: RelayError, error: string, stop: string | null = null) =>
    finish(ctx, next, userId, now, [{ type: 'text', text: RELAY_FAILURE_TEXT[relayError] }], relayError, error, stop);

  /** A reported failure: the reply-format fallback once (inside the limit), else the sentence of rule 9. */
  const failed = (code: string | null, httpStatus: number | null, stop: string | null) => {
    if (code !== null && FORMAT_REFUSALS.has(code) && !p.notes.fallback && p.step < MAX_CALLS) {
      next.notes.fallback = true;
      return issue(ctx, next, requestBodyFor(p.model, sentInput, { schemaInInstructions: true }), userId, now);
    }
    const stored = safeCode(code) ?? (httpStatus !== null ? `http_${httpStatus}` : 'transport');
    return fail(relayErrorFor(code, httpStatus), stored, stop);
  };

  const result = req.result;
  if (result.status === 'transport') return failed(result.code, result.http_status, null);

  let event: unknown;
  try {
    event = JSON.parse(result.event);
  } catch {
    return fail('failed', 'BadEvent');
  }
  if (!isObject(event)) return fail('failed', 'BadEvent');
  const response = isObject(event.response) ? event.response : null;
  if (event.type === 'error') {
    const err = isObject(event.error) ? event.error : event;
    return failed(typeof err.code === 'string' ? err.code : null, null, 'error');
  }
  if (!response) return fail('failed', 'BadEvent');
  next.notes.calls += 1;
  addUsage(next.notes, response);
  const status = typeof response.status === 'string' ? safeCode(response.status) : null;
  if (event.type === 'response.failed') {
    const err = isObject(response.error) ? response.error : {};
    return failed(typeof err.code === 'string' ? err.code : null, null, status);
  }
  if (event.type === 'response.incomplete') return fail('failed', 'Incomplete', status);
  if (event.type !== 'response.completed') return fail('failed', 'BadEvent', status);

  const read = readResponse(response);
  if (read.kind === 'bad') return fail('failed', 'BadResponse', status);
  // Before any tool of the answer runs: a refusal is never acted on.
  if (read.kind === 'refusal') return finish(ctx, next, userId, now, [{ type: 'text', text: REFUSAL_TEXT }], null, null, status);

  const clock = new Date(p.clock);
  if (read.kind === 'final') {
    const reply = parseReply(read.text);
    if (!reply) return fail('failed', 'BadReply', status);
    const deskSource = next.notes.desk.source;
    const blocks = await buildBlocks(reply, {
      store: ctx.store,
      userId,
      now: clock,
      deskSource: deskSource === null ? null : `Sthyra Desk · ${deskSource}`,
      device: next.notes.device as DeviceInput[],
      ...mailContext(next.notes.mail),
    });
    const unread = JSON.stringify(blocks) === JSON.stringify(failureBlocks());
    return finish(ctx, next, userId, now, blocks, unread ? 'failed' : null, unread ? 'BadReply' : null, status);
  }

  // Tools: the same handlers and validation as the Claude path; `null` arguments count as absent.
  const deskTurn: DeskTurn = next.notes.desk;
  const env: ToolEnv = {
    store: ctx.store,
    domain: ctx.domain,
    userId,
    now: clock,
    desk: ctx.deskOf(ctx.store),
    deskTurn,
    device: next.notes.device as DeviceInput[],
    shortcuts: next.notes.shortcuts,
    // the token of this continue request, for this step's mail tools only; the notes never hold it
    mailToken,
    mail: ctx.mail,
    mailTurn: next.notes.mail as MailTurn,
  };
  // the run order of 4.22 rule 5, as on the Claude path; results go back in order
  const outs: ToolOutcome[] = [];
  for (const i of runOrder(read.calls.map((c) => c.name))) {
    if (ctx.realNow() - p.began > TURN_LIFETIME_MS) return fail('failed', 'TurnTimeout', status);
    const c = read.calls[i] as (typeof read.calls)[number];
    outs[i] = c.invalid
      ? { ok: false, error: 'bad_request', message: 'The arguments are not valid JSON.' }
      : await runTool(env, c.name, dropNulls(c.args));
  }
  const outputs: ReturnType<typeof functionCallOutput>[] = read.calls.map((c, i) => {
    const out = outs[i] as ToolOutcome;
    if (next.notes.tools.length < MAX_TOOL_LOG) next.notes.tools.push([c.name.slice(0, 64), out.ok && !out.isError ? 1 : 0]);
    return functionCallOutput(c.call_id, toolResultText(out));
  });
  next.notes.desk = { calls: deskTurn.calls, source: deskTurn.source };
  next.notes.device = env.device ?? [];
  next.notes.mail = env.mailTurn ?? next.notes.mail;
  // Rule 4: a sixth request is never issued.
  if (p.step >= MAX_CALLS) return fail('failed', 'TooManyCalls', status);
  // Between steps: everything sent before, the whole answer unchanged and in order, then one result per call.
  const input = [...sentInput, ...read.echo, ...outputs];
  return issue(ctx, next, requestBodyFor(p.model, input, { schemaInInstructions: next.notes.fallback }), userId, now);
}
