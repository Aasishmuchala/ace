import { DevDeskRequest } from '../../../../lib/contract';
import { requireUser } from '../../../../lib/auth';
import { fakeDeskStatus, setFakeDeskMode } from '../../../../lib/desk';
import { ApiError, handle, json } from '../../../../lib/http';
import { getMemoryStore } from '../../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Memory mode only: sets the fake desk's mode (optional) and reports it with the calls served since the last reset. */
export const POST = handle(async (req: Request) => {
  if (!getMemoryStore()) throw new ApiError('not_found', 'Not found.');
  await requireUser(req);
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim() !== '') {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new ApiError('bad_request', 'The body is not valid JSON.');
    }
  }
  const parsed = DevDeskRequest.safeParse(raw);
  if (!parsed.success) throw new ApiError('bad_request', 'The request is not valid.');
  if (parsed.data.mode !== undefined) setFakeDeskMode(parsed.data.mode);
  const { mode, calls } = fakeDeskStatus();
  return json({ ok: true, mode, calls });
});
