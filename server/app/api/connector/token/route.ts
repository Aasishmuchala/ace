import { mintConnectorToken, requireAppSession } from '../../../../lib/auth/connector';
import { ConnectorTokenRequest } from '../../../../lib/contract';
import { handle, json, nowFor, readBody } from '../../../../lib/http';
import { getStore, requireServiceAccess } from '../../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The key is in this one answer and nowhere else; only its SHA-256 hash is stored.
export const POST = handle(async (req: Request) => {
  const { userId } = await requireAppSession(req);
  requireServiceAccess(); // connector keys are a server-only table
  const now = nowFor(req);
  const { label } = await readBody(req, ConnectorTokenRequest);
  return json(await mintConnectorToken(getStore(), userId, label, now));
});
