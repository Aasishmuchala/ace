import type { z } from 'zod';
import { ERROR_STATUS, type ErrorCode } from './contract';
import type { Message } from './contract';
import type { StoredMessage } from './store/types';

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

/** Wraps a route handler: every ApiError, and anything unexpected, becomes the error body of 4.3. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return errorResponse(e.code, e.message, e.details);
      return errorResponse('server_error', 'Something went wrong.');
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
    throw new ApiError('bad_request', 'The request is not valid.', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return parsed.data;
}

/** The wire shape of a stored message (no day, no usage). */
export function toMessage(m: StoredMessage): Message {
  return { id: m.id, role: m.role, origin: m.origin, created_at: m.created_at, blocks: m.blocks };
}
