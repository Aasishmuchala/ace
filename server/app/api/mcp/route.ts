import { handle } from '../../../lib/http';
import { serveMcp } from '../../../lib/mcp/handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The connector (4.9): `Authorization: Bearer ace_...` is checked before any MCP code runs.
// `handle` adds only the production refusal of memory mode; serveMcp answers everything else itself.
export const GET = handle((req: Request) => serveMcp(req));
export const POST = handle((req: Request) => serveMcp(req));
