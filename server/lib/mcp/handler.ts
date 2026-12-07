import { createMcpHandler } from 'mcp-handler';
import pkg from '../../package.json';
import { verifyConnector } from '../auth/connector';
import { ApiError, nowFor } from '../http';
import { runWithConnector } from './context';
import { registerTools } from './tools';

const INSTRUCTIONS =
  "ACE holds his day: at most three things to do today, decisions waiting on his yes, and things people owe him (chases). Start with ace_get_day. Item ids come from the read tools. Every change you make shows in his ACE thread as 'Connector added' or 'Connector changed'.";

const mcp = createMcpHandler(registerTools, {
  serverInfo: { name: 'ace', version: pkg.version },
  instructions: INSTRUCTIONS,
  verboseLogs: false,
});

/** The refusal for every failed check: no hint which one failed, no `resource_metadata`, so no OAuth flow starts. */
function unauthorized(): Response {
  return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' } });
}

const wantsStream = (req: Request) => (req.headers.get('accept') ?? '').includes('text/event-stream');

/** A client that accepts only JSON gets the JSON-RPC message itself instead of a one-event SSE stream. */
async function sseToJson(res: Response): Promise<Response> {
  const text = await res.text();
  const messages: unknown[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    if (data !== '') messages.push(JSON.parse(data));
  }
  const headers = new Headers(res.headers);
  headers.set('content-type', 'application/json');
  headers.delete('content-length');
  const last = messages[messages.length - 1];
  return new Response(JSON.stringify(last ?? null), { status: res.status, headers });
}

/**
 * The connector endpoint: the bearer is checked before any MCP code runs, then the request is served with the
 * caller in a request-scoped context. Stateless Streamable HTTP (POST; GET answers 405 once authenticated).
 */
export async function serveMcp(req: Request): Promise<Response> {
  let caller: { userId: string; tokenId: string };
  try {
    caller = await verifyConnector(req);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'unauthorized') return unauthorized();
    return new Response(null, { status: 500, headers: { 'cache-control': 'no-store' } });
  }

  let now: Date;
  try {
    now = nowFor(req);
  } catch {
    now = new Date();
  }

  // Streamable HTTP needs a client to accept both JSON and SSE; plain JSON callers are served too.
  const streaming = wantsStream(req);
  let forward = req;
  if (!streaming && req.method === 'POST') {
    const headers = new Headers(req.headers);
    headers.set('accept', 'application/json, text/event-stream');
    forward = new Request(req.url, { method: 'POST', headers, body: await req.text() });
  }

  const res = await runWithConnector({ ...caller, now }, () => mcp(forward));
  const out = !streaming && (res.headers.get('content-type') ?? '').includes('text/event-stream') ? await runWithConnector({ ...caller, now }, () => sseToJson(res)) : res;
  try {
    out.headers.set('cache-control', 'no-store');
  } catch {
    // immutable headers: leave them as the SDK set them
  }
  return out;
}
