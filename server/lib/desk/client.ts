import { checkAddress, DESK_KEY_PATTERN } from './connect';
import { DeskError } from './errors';

// The one module that talks to the desk (4.12). GET only, to an allow-listed address, no redirect followed,
// a time limit and a size cap. Errors carry only a code: never the key, the address or the desk's answer.

export interface DeskClient {
  get(path: string): Promise<unknown>;
}

const PROJECT_PATH = /^\/projects\/[A-Za-z0-9][A-Za-z0-9-]{0,23}$/;
const PATHS = new Set(['', '/overview', '/deliverables', '/projects', '/clients']);

/** The paths ACE may ask for: the root, four lists, and one project by code. No query strings. */
export function isDeskPath(path: string): boolean {
  return typeof path === 'string' && (PATHS.has(path) || PROJECT_PATH.test(path));
}

export const DESK_TIMEOUT_MS = 4_000;
/** The shorter limit used when the call is made during a state read. */
export const DESK_STATE_TIMEOUT_MS = 3_000;
export const DESK_MAX_BYTES = 4 * 1024 * 1024;

/** `Retry-After` in seconds: missing or not a number gives 300; clamped to 30..900. */
export function retryAfterSeconds(header: string | null): number {
  const t = header?.trim() ?? '';
  const n = t === '' ? NaN : Number(t);
  const s = Number.isFinite(n) ? Math.ceil(n) : 300;
  return Math.min(900, Math.max(30, s));
}

async function readCapped(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new DeskError('desk_unreachable');
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new DeskError('desk_unreachable');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export interface LiveDeskOptions {
  address: string;
  key: string;
  allowedHosts: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** The real desk. Built only when `ACE_STORE=supabase` (the service decides). */
export function liveDesk(opts: LiveDeskOptions): DeskClient {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DESK_TIMEOUT_MS;
  return {
    async get(path: string): Promise<unknown> {
      if (!isDeskPath(path)) throw new DeskError('bad_request');
      // A stored row is trusted less than the code: the address is checked again before every call.
      const address = checkAddress(opts.address, opts.allowedHosts);
      if (address === null || address !== opts.address) throw new DeskError('bad_address');
      if (typeof opts.key !== 'string' || !DESK_KEY_PATTERN.test(opts.key)) throw new DeskError('desk_key_off');

      let res: Response;
      try {
        res = await doFetch(address + path, {
          method: 'GET',
          headers: { Authorization: `Bearer ${opts.key}` },
          redirect: 'manual',
          cache: 'no-store',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new DeskError('desk_unreachable');
      }

      const drop = () => res.body?.cancel().catch(() => undefined);
      if (res.status === 200 && res.type !== 'opaqueredirect') {
        let text: string;
        try {
          text = await readCapped(res, DESK_MAX_BYTES);
        } catch {
          throw new DeskError('desk_unreachable');
        }
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new DeskError('desk_unreachable');
        }
      }
      await drop();
      if (res.status === 401) throw new DeskError('desk_key_off');
      if (res.status === 429) throw new DeskError('desk_busy', retryAfterSeconds(res.headers.get('retry-after')));
      if (res.status === 404) throw new DeskError('not_found');
      // any other status, a redirect (never followed) or an opaque answer
      throw new DeskError('desk_unreachable');
    },
  };
}
