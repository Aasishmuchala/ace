import { requireUser } from '../../../../lib/auth';
import { connectDesk, DeskError } from '../../../../lib/desk';
import { getDomain } from '../../../../lib/domain/instance';
import { getState } from '../../../../lib/domain/state';
import { handle, json, nowFor } from '../../../../lib/http';
import { getStore } from '../../../../lib/store';
import { deskApiError, requireDeskAccess } from '../errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 2_000;

/** Reads at most MAX_BODY bytes of the body; anything longer is not a desk code. The body is never logged. */
async function readCode(req: Request): Promise<string> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY) throw new DeskError('bad_code');
  if (!req.body) throw new DeskError('bad_code');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => undefined);
      throw new DeskError('bad_code');
    }
    chunks.push(value);
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new DeskError('bad_code');
  }
  const code = (body as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || code.length === 0) throw new DeskError('bad_code');
  return code;
}

/** Checks the scanned code (or a pasted key), checks the key with the desk, then seals and stores it. */
export const POST = handle(async (req: Request) => {
  const { userId } = await requireUser(req);
  requireDeskAccess();
  const now = nowFor(req);
  const store = getStore();
  await deskApiError(async () => connectDesk(store, userId, await readCode(req), now));
  await getDomain().ensureRollover(userId, now);
  return json({ ok: true, state: await getState(store, userId, now) });
});
