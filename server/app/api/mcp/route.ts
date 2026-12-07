import { serveMcp } from '../../../lib/mcp/handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The connector (4.9): `Authorization: Bearer ace_...` is checked before any MCP code runs.
export const GET = (req: Request) => serveMcp(req);
export const POST = (req: Request) => serveMcp(req);
