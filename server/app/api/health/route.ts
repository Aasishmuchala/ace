import pkg from '../../../package.json';
import { assistantMode, handle, json, storeMode } from '../../../lib/http';
import { mailHealth } from '../../../lib/mail/ticket';
import { requireOpsSecret } from '../../../lib/ops/auth';
import { getStore, requireServiceAccess, storeAccess } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `none` when the live assistant is chosen but has no key (4.13); the reply for that case is the assistant route's. */
const assistantHealth = (): 'stub' | 'live' | 'none' => {
  const mode = assistantMode();
  return mode === 'live' && (process.env.ANTHROPIC_API_KEY ?? '').trim() === '' ? 'none' : mode;
};

/**
 * Public and database-free; with `?deep=1` it needs the ops secret and does one cheap read through the store.
 * The deep read needs the secret key: in session access it answers 503 `not_ready`.
 */
export const GET = handle(async (req?: Request) => {
  const base = { ok: true, store: storeMode(), assistant: assistantHealth(), access: storeAccess(), mail: mailHealth(), version: pkg.version };
  if (req === undefined || new URL(req.url).searchParams.get('deep') !== '1') return json(base);
  requireOpsSecret(req);
  requireServiceAccess();
  const t = Date.now();
  await getStore().getSettings('00000000-0000-4000-8000-000000000000');
  const ms = Date.now() - t;
  // `db_ms` is the field of 4.4; `read_ms` is the same number under the name the deploy notes use
  return json({ ...base, deep: true, db_ms: ms, read_ms: ms });
});
