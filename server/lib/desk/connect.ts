import { DeskError } from './errors';

// The connect code of 4.12, checked on the server exactly as on the phone. String comparison only:
// no URL parsing, no case folding. The server's check is the authority.

/** A desk key: `desk_` and 40 letters, digits, `-` or `_`. */
export const DESK_KEY_PATTERN = /^desk_[A-Za-z0-9_-]{40}$/;
/** A host name allowed in `DESK_ALLOWED_HOSTS`. */
export const DESK_HOST_PATTERN = /^[a-z0-9.-]+$/;
export const DEFAULT_DESK_HOSTS: readonly string[] = ['sthyra-desk.vercel.app'];

const MAX_CODE = 600;

/** The allowed hosts from `DESK_ALLOWED_HOSTS` (comma-separated); the default when it is unset or empty. Bad entries are left out. */
export function deskAllowedHosts(raw: string | undefined = process.env.DESK_ALLOWED_HOSTS): string[] {
  if (raw === undefined || raw.trim() === '') return [...DEFAULT_DESK_HOSTS];
  return raw
    .split(',')
    .map((h) => h.trim())
    .filter((h) => DESK_HOST_PATTERN.test(h));
}

/** Rule 4: the address, less one trailing `/`, must be `https://{host}/api/v1` for an allowed host. Returns it in that form, or null. */
export function checkAddress(address: string, allowedHosts: readonly string[]): string | null {
  const a = address.endsWith('/') ? address.slice(0, -1) : address;
  for (const h of allowedHosts) {
    if (!DESK_HOST_PATTERN.test(h)) continue;
    if (a === `https://${h}/api/v1`) return a;
  }
  return null;
}

/** The five rules of 4.12. Throws `DeskError('bad_code')` or `DeskError('bad_address')`; neither carries the input. */
export function parseConnectCode(text: string, allowedHosts: string[]): { address: string; key: string } {
  if (typeof text !== 'string') throw new DeskError('bad_code');
  const t = text.trim();
  if (t.length > MAX_CODE) throw new DeskError('bad_code');

  if (DESK_KEY_PATTERN.test(t)) {
    const host = allowedHosts.find((h) => DESK_HOST_PATTERN.test(h));
    if (host === undefined) throw new DeskError('bad_address');
    return { address: `https://${host}/api/v1`, key: t };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(t);
  } catch {
    throw new DeskError('bad_code');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new DeskError('bad_code');
  const o = raw as Record<string, unknown>;
  if (o.app !== 'sthyra-desk') throw new DeskError('bad_code');
  if (typeof o.v !== 'number' || o.v !== 1) throw new DeskError('bad_code');
  if (typeof o.key !== 'string' || !DESK_KEY_PATTERN.test(o.key)) throw new DeskError('bad_code');
  if (typeof o.address !== 'string') throw new DeskError('bad_code');

  const address = checkAddress(o.address, allowedHosts);
  if (address === null) throw new DeskError('bad_address');
  return { address, key: o.key };
}
