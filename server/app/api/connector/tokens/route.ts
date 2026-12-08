import { requireAppSession } from '../../../../lib/auth/connector';
import { handle, json } from '../../../../lib/http';
import { getStore, requireServiceAccess } from '../../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Names each field it returns: never the key, never its hash. Newest first.
export const GET = handle(async (req: Request) => {
  const { userId } = await requireAppSession(req);
  requireServiceAccess(); // connector keys are a server-only table
  const rows = await getStore().listConnectorTokens(userId);
  rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return json(rows.map((t) => ({ id: t.id, label: t.label, created_at: t.created_at, last_used_at: t.last_used_at, revoked_at: t.revoked_at })));
});
