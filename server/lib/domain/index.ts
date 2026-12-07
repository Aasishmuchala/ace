import { OpCall, plainIssueMessage, type ErrorCode } from '../contract';
import type { Store } from '../store/types';
import { applyOp, OpError, type Actor, type OpContext, type OpResult } from './ops';
import { ensureRollover as rollover } from './rollover';

export type { Actor, OpContext, OpResult };
export { normalisePhone } from './ops';
export { istDay, addDays } from './rollover';

export type RunOpOutcome =
  | { ok: true; result: OpResult }
  | {
      ok: false;
      code: ErrorCode;
      message: string;
      details: Record<string, unknown>;
      /** Set only for `server_error`: what failed, for the route to log. Never sent to the app, the connector or the model. */
      cause?: unknown;
    };

export interface Domain {
  runOp(userId: string, op: string, args: unknown, ctx: OpContext): Promise<RunOpOutcome>;
  ensureRollover(userId: string, now: Date): Promise<void>;
}

const fail = (code: ErrorCode, message: string, details: Record<string, unknown> = {}): RunOpOutcome & { ok: false } => ({
  ok: false,
  code,
  message,
  details,
});

export function createDomain(store: Store): Domain {
  // One operation at a time per user, so two requests cannot interleave their reads and writes.
  const tails = new Map<string, Promise<unknown>>();
  const serial = <T>(userId: string, fn: () => Promise<T>): Promise<T> => {
    const run = (tails.get(userId) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => undefined);
    tails.set(userId, tail);
    void tail.then(() => {
      if (tails.get(userId) === tail) tails.delete(userId);
    });
    return run;
  };

  return {
    ensureRollover: (userId, now) => serial(userId, () => rollover(store, userId, now)),

    runOp: (userId, op, args, ctx) =>
      serial(userId, async (): Promise<RunOpOutcome> => {
        const parsed = OpCall.safeParse({ op, args: args ?? {} });
        if (!parsed.success) {
          const issues = parsed.error.issues;
          const unknownOp = issues.some((i) => i.path[0] === 'op');
          const given = (args ?? {}) as Record<string, unknown>;
          const missing = !unknownOp && issues.some((i) => i.path[0] === 'args' && i.path.length === 2 && given[String(i.path[1])] === undefined);
          return fail(
            unknownOp ? 'bad_request' : missing ? 'missing_field' : 'bad_request',
            unknownOp ? `Unknown operation "${op}".` : missing ? 'The request is not valid.' : plainIssueMessage(issues, 'The request is not valid.'),
            { issues: issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
          );
        }
        try {
          await rollover(store, userId, ctx.now);
          return { ok: true, result: await applyOp(store, userId, parsed.data, ctx) };
        } catch (e) {
          if (e instanceof OpError) return fail(e.code, e.message, e.details);
          // a store failure: the fixed sentence for every caller; its text stays on the server
          return { ...fail('server_error', 'Something went wrong.'), cause: e };
        }
      }),
  };
}
