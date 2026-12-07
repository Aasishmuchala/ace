import type { z } from 'zod';
import { ERROR_STATUS, plainIssueMessage, type ErrorCode } from './contract';
import type { Message } from './contract';
import { StoreError, type StoredMessage } from './store/types';

/** A failure that becomes the error body of 4.3. */
export class ApiError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const storeMode = (): 'memory' | 'supabase' => (process.env.ACE_STORE === 'supabase' ? 'supabase' : 'memory');
export const assistantMode = (): 'stub' | 'live' => (process.env.ACE_ASSISTANT === 'live' ? 'live' : 'stub');

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export function errorResponse(code: ErrorCode, message: string, details: Record<string, unknown> = {}): Response {
  return json({ error: { code, message, details } }, ERROR_STATUS[code]);
}

/** True when the server must not serve: production, and a store other than Supabase (memory mode). */
export const memoryInProduction = (): boolean => process.env.VERCEL_ENV === 'production' && storeMode() !== 'supabase';

/** A name, method or code fit for the log: word characters only, cut short. */
const safe = (v: unknown): string => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) : '') || '-';

/**
 * The server's one log line for a request that went wrong: `[ace] <METHOD> <path> <what>`. Only the path (no
 * query), the error's name and, for a store failure, the store method and the database's error code. Never an
 * error message (a database message can quote a row), the body, a header or a token.
 */
function logFailure(req: Request | undefined, what: string): void {
  const method = safe(req?.method);
  let path = '-';
  try {
    if (req) path = new URL(req.url).pathname.replace(/[^A-Za-z0-9_\-\/.]/g, '').slice(0, 120) || '-';
  } catch {
    path = '-';
  }
  emit(`${method} ${path}`, what);
}

/** The server's only error log: `[ace] <where> <what>`. */
function emit(where: string, what: string): void {
  console.error(`[ace] ${where} ${what}`);
}

/**
 * The same line for a failure that never reaches `handle()`: a connector tool or an assistant tool, which answer
 * their caller with a fixed sentence. `where` is `connector <tool>` or `assistant <tool>`.
 */
export function logToolFailure(caller: 'connector' | 'assistant', tool: string, e: unknown): void {
  emit(`${caller} ${safe(tool)}`, failureTag(e));
}

function failureTag(e: unknown): string {
  const name = safe(e instanceof Error ? e.name : 'NonError');
  if (e instanceof StoreError) return `${name} ${safe(e.method)} ${safe(e.code)}`;
  return name;
}

const SERVER_ERROR = 'Something went wrong.';

/**
 * Wraps a route handler: every ApiError, and anything unexpected, becomes the error body of 4.3. An unexpected
 * failure answers the fixed `server_error` and logs one line. In production a server not on Supabase serves
 * nothing: every route answers `server_error` (the dev routes `not_found`).
 */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const req = args[0] instanceof Request ? args[0] : undefined;
    if (memoryInProduction()) {
      if (req && new URL(req.url).pathname.startsWith('/api/dev/')) return errorResponse('not_found', 'Not found.');
      logFailure(req, 'memory mode is refused in production');
      return errorResponse('server_error', SERVER_ERROR);
    }
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return errorResponse(e.code, e.message, e.details);
      logFailure(req, failureTag(e));
      return errorResponse('server_error', SERVER_ERROR);
    }
  };
}

/** The clock of 4.1: real time, except in memory mode where `x-ace-now` overrides it. */
export function nowFor(req: Request): Date {
  if (storeMode() === 'memory') {
    const h = req.headers.get('x-ace-now');
    if (h !== null && h !== '') {
      const d = new Date(h);
      if (Number.isNaN(d.getTime())) throw new ApiError('bad_request', 'x-ace-now is not a valid time.');
      return d;
    }
  }
  return new Date();
}

/** Reads and validates a JSON body. */
export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError('bad_request', 'The body is not valid JSON.');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError('bad_request', plainIssueMessage(parsed.error.issues, 'The request is not valid.'), {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return parsed.data;
}

/** The wire shape of a stored message (no day, no usage). */
export function toMessage(m: StoredMessage): Message {
  return { id: m.id, role: m.role, origin: m.origin, created_at: m.created_at, blocks: m.blocks };
}
