import { bearerOf, CONNECTOR_TOKEN_PATTERN } from '../../../lib/auth/connector';
import { handle, NotReadyError } from '../../../lib/http';
import { serveMcp } from '../../../lib/mcp/handler';
import { storeAccess } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The connector key is looked up in a server-only table, so without the secret key (session access) a well-formed
 * key gets 503 `not_ready`. Anything that is not a connector key is still serveMcp's 401.
 */
function serve(req: Request): Promise<Response> {
  if (storeAccess() === 'session' && CONNECTOR_TOKEN_PATTERN.test(bearerOf(req) ?? '')) throw new NotReadyError();
  return serveMcp(req);
}

// The connector (4.9): `Authorization: Bearer ace_...` is checked before any MCP code runs.
// `handle` adds the production refusal of memory mode and the `not_ready` answer; serveMcp answers everything else itself.
export const GET = handle(async (req: Request) => serve(req));
export const POST = handle(async (req: Request) => serve(req));
