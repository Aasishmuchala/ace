import pkg from '../../../package.json';
import { assistantMode, handle, json, storeMode } from '../../../lib/http';
import { requireOpsSecret } from '../../../lib/ops/auth';
import { getStore } from '../../../lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public and database-free; with `?deep=1` it needs the ops secret and does one cheap read through the store. */
export const GET = handle(async (req?: Request) => {
  const base = { ok: true, store: storeMode(), assistant: assistantMode(), version: pkg.version };
  if (req === undefined || new URL(req.url).searchParams.get('deep') !== '1') return json(base);
  requireOpsSecret(req);
  const t = Date.now();
  await getStore().getSettings('00000000-0000-4000-8000-000000000000');
  const ms = Date.now() - t;
  // `db_ms` is the field of 4.4; `read_ms` is the same number under the name the deploy notes use
  return json({ ...base, deep: true, db_ms: ms, read_ms: ms });
});
