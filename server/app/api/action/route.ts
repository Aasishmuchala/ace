import { z } from 'zod';
import { requireUser } from '../../../lib/auth';
import { getDomain } from '../../../lib/domain/instance';
import { getState } from '../../../lib/domain/state';
import { ApiError, handle, json, nowFor, readBody } from '../../../lib/http';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The op name and args are validated by the domain, which answers with the codes of 4.3.
const Body = z.object({ op: z.string().min(1), args: z.record(z.string(), z.unknown()).optional() });

export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  const now = nowFor(req);
  const body = await readBody(req, Body);
  const out = await getDomain().runOp(userId, body.op, body.args ?? {}, { now, actor: 'app' });
  if (!out.ok) {
    // a store failure goes to handle(), which logs it and answers the fixed server_error
    if (out.cause !== undefined) throw out.cause;
    throw new ApiError(out.code, out.message, out.details);
  }
  return json({ ok: true, result: out.result, state: await getState(getStore(), userId, now) });
});
