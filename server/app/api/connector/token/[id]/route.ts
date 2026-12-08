import { requireAppSession } from '../../../../../lib/auth/connector';
import { ApiError, handle, json, nowFor } from '../../../../../lib/http';
import { getStore, requireServiceAccess } from '../../../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Revoking sets `revoked_at`; the key stops working on its next request.
export const DELETE = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { userId } = await requireAppSession(req);
  requireServiceAccess(); // connector keys are a server-only table
  const now = nowFor(req);
  const { id } = await ctx.params;
  const found = await getStore().revokeConnectorToken(userId, id, now.toISOString());
  if (!found) throw new ApiError('not_found', 'No such key.');
  return json({ ok: true });
});
